import { createHash, randomBytes, randomUUID } from 'node:crypto'
import pg, { type Pool, type PoolClient } from 'pg'

export interface OAuthGrant {
  clientId:string
  clientBinding:string
  redirectUri:string
  resource:string
  scope:string
  challenge:string
}
export interface OAuthCodeExchange {
  code:string
  clientId:string
  clientBinding:string
  redirectUri:string
  resource?:string
  challenge:string
}
export interface OAuthRefreshExchange {
  refreshToken:string
  clientId:string
  clientBinding:string
  resource?:string
}
export interface OAuthExchangeResult {
  grant:OAuthGrant
  refreshToken:string
}
export interface OAuthStore {
  issueCode(grant:OAuthGrant):Promise<string>
  exchangeCode(input:OAuthCodeExchange):Promise<OAuthExchangeResult|null>
  rotateRefresh(input:OAuthRefreshExchange):Promise<OAuthExchangeResult|null>
}

export const CODE_TTL_SECONDS=5*60
export const REFRESH_FAMILY_TTL_SECONDS=30*24*60*60
const TOKEN=/^[A-Za-z0-9_-]{43}$/
const makeOpaque=()=>randomBytes(32).toString('base64url')
const digest=(token:string)=>createHash('sha256').update(token,'ascii').digest()
const grantColumns='client_id,client_binding,redirect_uri,resource,scope,challenge'
type GrantRow=Record<'client_id'|'client_binding'|'redirect_uri'|'resource'|'scope'|'challenge',string>
const asGrant=(row:GrantRow):OAuthGrant=>({
  clientId:row.client_id,clientBinding:row.client_binding,redirectUri:row.redirect_uri,
  resource:row.resource,scope:row.scope,challenge:row.challenge,
})
const grantValues=(grant:OAuthGrant)=>[
  grant.clientId,grant.clientBinding,grant.redirectUri,grant.resource,grant.scope,grant.challenge,
]
const storageError=()=>new Error('OAuth storage unavailable')

// Versioned names avoid collisions with unrelated apps using this database.
// Each token table holds a 32-byte digest only. Refresh siblings share one
// family row, which is the serialization and revocation point.
const SCHEMA=`
CREATE TABLE IF NOT EXISTS hl_oauth_codes_v1 (
  digest bytea PRIMARY KEY CHECK (octet_length(digest)=32),
  client_id text NOT NULL,
  client_binding text NOT NULL,
  redirect_uri text NOT NULL,
  resource text NOT NULL,
  scope text NOT NULL,
  challenge text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS hl_oauth_codes_v1_expiry ON hl_oauth_codes_v1 (expires_at);
CREATE TABLE IF NOT EXISTS hl_oauth_families_v1 (
  family_id uuid PRIMARY KEY,
  client_id text NOT NULL,
  client_binding text NOT NULL,
  redirect_uri text NOT NULL,
  resource text NOT NULL,
  scope text NOT NULL,
  challenge text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS hl_oauth_families_v1_expiry ON hl_oauth_families_v1 (expires_at);
CREATE TABLE IF NOT EXISTS hl_oauth_refresh_v1 (
  digest bytea PRIMARY KEY CHECK (octet_length(digest)=32),
  family_id uuid NOT NULL REFERENCES hl_oauth_families_v1(family_id) ON DELETE CASCADE,
  spent_at timestamptz
);
CREATE INDEX IF NOT EXISTS hl_oauth_refresh_v1_family ON hl_oauth_refresh_v1 (family_id);`
const SCHEMA_LOCK='SELECT pg_advisory_xact_lock(151485443, 197402824)'
const PRUNE_CODES=`DELETE FROM hl_oauth_codes_v1 WHERE digest IN (
  SELECT digest FROM hl_oauth_codes_v1 WHERE expires_at<=clock_timestamp()
  ORDER BY expires_at LIMIT 64 FOR UPDATE SKIP LOCKED
)`
const PRUNE_FAMILIES=`DELETE FROM hl_oauth_families_v1 WHERE family_id IN (
  SELECT family_id FROM hl_oauth_families_v1 WHERE expires_at<=clock_timestamp()
  ORDER BY expires_at LIMIT 32 FOR UPDATE SKIP LOCKED
)`

export function createOAuthStore(pool:Pool):OAuthStore {
  let ready:Promise<void>|undefined

  async function transaction<T>(operation:(client:PoolClient)=>Promise<T>):Promise<T> {
    const client=await pool.connect().catch(()=>{throw storageError()})
    let healthy=true
    try {
      // READ COMMITTED ensures the refresh token state reread after locking
      // the family sees any rotation committed by a competing request.
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      const result=await operation(client)
      await client.query('COMMIT')
      return result
    } catch {
      try { await client.query('ROLLBACK') }
      catch { healthy=false }
      throw storageError()
    } finally { client.release(!healthy) }
  }

  function initialize() {
    if (!ready) {
      ready=transaction(async client=>{
        // Multiple function instances may bootstrap simultaneously.
        await client.query(SCHEMA_LOCK)
        await client.query(SCHEMA)
      }).catch(err=>{ready=undefined;throw err})
    }
    return ready
  }

  async function addRefresh(client:PoolClient,familyId:string):Promise<string> {
    const token=makeOpaque()
    await client.query('INSERT INTO hl_oauth_refresh_v1 (digest,family_id) VALUES ($1,$2)',[digest(token),familyId])
    return token
  }

  return {
    async issueCode(grant) {
      await initialize()
      const code=makeOpaque()
      await transaction(async client=>{
        // Bound cleanup to a small batch and skip entries in use across instances.
        await client.query(PRUNE_CODES)
        await client.query(PRUNE_FAMILIES)
        await client.query(`INSERT INTO hl_oauth_codes_v1 (digest,${grantColumns},expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+$8::integer * interval '1 second')`,
          [digest(code),...grantValues(grant),CODE_TTL_SECONDS])
      })
      return code
    },

    async exchangeCode({code,clientId,clientBinding,redirectUri,resource,challenge}) {
      if (!TOKEN.test(code)) return null
      await initialize()
      return transaction(async client=>{
        // Every requirement is checked in the same atomic consume statement.
        // Wrong PKCE/client/redirect/resource attempts leave a valid code intact.
        const consumed=await client.query<GrantRow>(`DELETE FROM hl_oauth_codes_v1
          WHERE digest=$1 AND client_id=$2 AND client_binding=$3 AND redirect_uri=$4 AND challenge=$5
          AND expires_at>clock_timestamp() AND ($6::text IS NULL OR resource=$6)
          RETURNING ${grantColumns}`,
          [digest(code),clientId,clientBinding,redirectUri,challenge,resource??null])
        const row=consumed.rows[0]
        if (!row) return null
        const grant=asGrant(row)
        const familyId=randomUUID()
        await client.query(`INSERT INTO hl_oauth_families_v1 (family_id,${grantColumns},expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+$8::integer * interval '1 second')`,
          [familyId,...grantValues(grant),REFRESH_FAMILY_TTL_SECONDS])
        const refreshToken=await addRefresh(client,familyId)
        return {grant,refreshToken}
      })
    },

    async rotateRefresh({refreshToken,clientId,clientBinding,resource}) {
      if (!TOKEN.test(refreshToken)) return null
      await initialize()
      const tokenDigest=digest(refreshToken)
      return transaction(async client=>{
        // First find its family; then lock the family before reading spend
        // state. This serializes old-token replay against descendant rotations.
        const found=await client.query<{family_id:string}>(
          'SELECT family_id FROM hl_oauth_refresh_v1 WHERE digest=$1',[tokenDigest])
        const familyId=found.rows[0]?.family_id
        if (!familyId) return null
        const locked=await client.query<GrantRow>(`SELECT ${grantColumns} FROM hl_oauth_families_v1
          WHERE family_id=$1 AND client_id=$2 AND client_binding=$3 AND ($4::text IS NULL OR resource=$4)
          AND revoked_at IS NULL AND expires_at>clock_timestamp()
          FOR UPDATE`,[familyId,clientId,clientBinding,resource??null])
        const row=locked.rows[0]
        if (!row) return null
        // Recheck the clock after any lock wait as the SELECT FOR UPDATE
        // predicate may have been evaluated before a competing rotation.
        const token=await client.query<{spent:boolean}>(`SELECT t.spent_at IS NOT NULL AS spent
          FROM hl_oauth_refresh_v1 t JOIN hl_oauth_families_v1 f ON t.family_id=f.family_id
          WHERE t.digest=$1 AND t.family_id=$2 AND f.expires_at>clock_timestamp()`,
          [tokenDigest,familyId])
        if (!token.rows[0]) return null
        if (token.rows[0].spent) {
          // An already-spent token reused with the correct client binding
          // indicates a replay. Fail this request and revoke all descendants.
          await client.query('UPDATE hl_oauth_families_v1 SET revoked_at=clock_timestamp() WHERE family_id=$1',[familyId])
          return null
        }
        await client.query(
          'UPDATE hl_oauth_refresh_v1 SET spent_at=clock_timestamp() WHERE digest=$1 AND family_id=$2',
          [tokenDigest,familyId])
        return {grant:asGrant(row),refreshToken:await addRefresh(client,familyId)}
      })
    },
  }
}

let liveStore:OAuthStore|undefined
function getOAuthStore() {
  const connectionString=process.env.DATABASE_URL
  if (!connectionString) throw storageError()
  if (!liveStore) {
    const pool=new pg.Pool({connectionString,max:2,connectionTimeoutMillis:5_000,idleTimeoutMillis:10_000,allowExitOnIdle:true})
    // PostgreSQL error objects can include host/statement details; no auth logs.
    pool.on('error',()=>{})
    liveStore=createOAuthStore(pool)
  }
  return liveStore
}
export async function issueCode(grant:OAuthGrant) { return getOAuthStore().issueCode(grant) }
export async function exchangeCode(input:OAuthCodeExchange) { return getOAuthStore().exchangeCode(input) }
export async function rotateRefresh(input:OAuthRefreshExchange) { return getOAuthStore().rotateRefresh(input) }
