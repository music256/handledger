import { createHash, randomUUID } from 'node:crypto'
import pg, { type Pool } from 'pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import {
  CODE_TTL_SECONDS, createOAuthStore, REFRESH_FAMILY_TTL_SECONDS, type OAuthGrant,
} from './oauth-store'

const tokenPattern=/^[A-Za-z0-9_-]{43}$/
const digest=(s:string)=>createHash('sha256').update(s,'ascii').digest()
const recordPrefix='oauth-test-'+randomUUID()
const mkGrant=(end:string):OAuthGrant=>({
  clientId:recordPrefix+end,clientBinding:'synthetic-bound-owner-and-client-credentials',
  redirectUri:'https://client.example/callback',resource:'https://tracker.example/api/mcp',
  scope:'mcp:read',challenge:digest('test code verifier that has sufficient entropy in production').toString('base64url'),
})
const codeRequest=(grant:OAuthGrant,code:string)=>({
  code,clientId:grant.clientId,clientBinding:grant.clientBinding,redirectUri:grant.redirectUri,
  resource:grant.resource,challenge:grant.challenge,
})
const refreshRequest=(grant:OAuthGrant,refreshToken:string)=>({
  refreshToken,clientId:grant.clientId,clientBinding:grant.clientBinding,resource:grant.resource,
})

describe('OAuth grant storage boundary',()=>{
  it('rejects malformed tokens before opening the database',async()=>{
    const connect=vi.fn()
    const store=createOAuthStore({connect} as unknown as Pool)
    const grant=mkGrant('invalid')
    expect(await store.exchangeCode(codeRequest(grant,'not-a-code'))).toBeNull()
    expect(await store.rotateRefresh(refreshRequest(grant,'bad-token'))).toBeNull()
    expect(connect).not.toHaveBeenCalled()
  })

  it('suppresses PostgreSQL credential and query detail',async()=>{
    const connect=vi.fn().mockRejectedValue(new Error('postgresql://user:secret@example.test/db'))
    const store=createOAuthStore({connect} as unknown as Pool)
    await expect(store.issueCode(mkGrant('failure'))).rejects.toThrow(/^OAuth storage unavailable$/)
    await expect(store.issueCode(mkGrant('retry'))).rejects.toThrow(/^OAuth storage unavailable$/)
    expect(connect).toHaveBeenCalledTimes(2)
  })
})

const dbUrl=process.env.HANDLEDGER_TEST_DATABASE_URL
describe.skipIf(!dbUrl)('OAuth grant transitions on real PostgreSQL',()=>{
  const pool=new pg.Pool({connectionString:dbUrl,max:6,connectionTimeoutMillis:5_000,allowExitOnIdle:true})
  const store=createOAuthStore(pool)
  const anotherInstance=createOAuthStore(pool)
  afterAll(async()=>{
    // This suite only writes synthetic IDs to an explicitly disposable database;
    // isolate cleanup by this run's prefix so concurrent suites are unaffected.
    try {
      await pool.query("DELETE FROM hl_oauth_codes_v1 WHERE strpos(client_id, $1) = 1",[recordPrefix])
      await pool.query("DELETE FROM hl_oauth_families_v1 WHERE strpos(client_id, $1) = 1",[recordPrefix])
    } finally { await pool.end() }
  })

  it('bootstraps across instances and atomically consumes a fully bound code only once',async()=>{
    const grant=mkGrant('parallel')
    const codes=await Promise.all([store.issueCode(grant),anotherInstance.issueCode(grant),store.issueCode(grant)])
    expect(new Set(codes).size).toBe(3)
    expect(codes.every(code=>tokenPattern.test(code)&&Buffer.from(code,'base64url').length===32)).toBe(true)
    const code=codes[0]
    const stored=await pool.query<{digest:Buffer;seconds:number}>(
      'SELECT digest,extract(epoch from expires_at-clock_timestamp())::double precision AS seconds FROM hl_oauth_codes_v1 WHERE digest=$1',[digest(code)])
    expect(stored.rows[0].digest).toEqual(digest(code))
    expect(stored.rows[0].seconds).toBeGreaterThan(CODE_TTL_SECONDS-10)
    expect(stored.rows[0].seconds).toBeLessThanOrEqual(CODE_TTL_SECONDS)
    const base=codeRequest(grant,code)
    expect(await store.exchangeCode({...base,challenge:digest('wrong').toString('base64url')})).toBeNull()
    expect(await store.exchangeCode({...base,redirectUri:'https://differ.example/path'})).toBeNull()
    expect(await store.exchangeCode({...base,clientBinding:'wrong-owner-or-client'})).toBeNull()
    expect(await store.exchangeCode({...base,clientId:'wrong-client'})).toBeNull()
    expect(await store.exchangeCode({...base,resource:'https://api.example/other'})).toBeNull()
    const pair=await Promise.all([
      store.exchangeCode({...base,resource:undefined}),anotherInstance.exchangeCode(base),
    ])
    const winners=pair.filter(x=>x!==null)
    expect(winners).toHaveLength(1)
    expect(winners[0]?.grant).toEqual(grant)
    expect(winners[0]?.refreshToken).toMatch(tokenPattern)
    const refresh=await pool.query<{digest:Buffer;seconds:number}>(`SELECT r.digest,
      extract(epoch from f.expires_at-clock_timestamp())::double precision AS seconds FROM hl_oauth_refresh_v1 r
      JOIN hl_oauth_families_v1 f ON f.family_id=r.family_id WHERE r.digest=$1`,[digest(winners[0]!.refreshToken)])
    expect(refresh.rows[0].digest).toEqual(digest(winners[0]!.refreshToken))
    expect(refresh.rows[0].seconds).toBeGreaterThan(REFRESH_FAMILY_TTL_SECONDS-10)
    expect(refresh.rows[0].seconds).toBeLessThanOrEqual(REFRESH_FAMILY_TTL_SECONDS)
    expect((await pool.query('SELECT digest FROM hl_oauth_codes_v1 WHERE digest=$1',[digest(code)])).rowCount).toBe(0)
  })

  it('rotates refresh tokens and revokes their descendants only for authentic replay',async()=>{
    const grant=mkGrant('refresh')
    const code=await store.issueCode(grant)
    const original=(await store.exchangeCode(codeRequest(grant,code)))!
    expect(original).toBeTruthy()
    expect(await store.rotateRefresh({...refreshRequest(grant,original.refreshToken),clientId:'wrong-client'})).toBeNull()
    expect(await store.rotateRefresh({...refreshRequest(grant,original.refreshToken),clientBinding:'wrong-binding'})).toBeNull()
    expect(await store.rotateRefresh({...refreshRequest(grant,original.refreshToken),resource:'https://other.example/mcp'})).toBeNull()
    const next=(await store.rotateRefresh({...refreshRequest(grant,original.refreshToken),resource:undefined}))!
    expect(next).toBeTruthy()
    expect(next.refreshToken).not.toBe(original.refreshToken)
    expect(next.grant).toEqual(grant)
    expect(await store.rotateRefresh({...refreshRequest(grant,original.refreshToken),clientBinding:'invalid-replay'})).toBeNull()
    const descendant=(await anotherInstance.rotateRefresh(refreshRequest(grant,next.refreshToken)))!
    expect(descendant).toBeTruthy()
    expect(await store.rotateRefresh(refreshRequest(grant,original.refreshToken))).toBeNull()
    expect(await anotherInstance.rotateRefresh(refreshRequest(grant,descendant.refreshToken))).toBeNull()
    expect((await pool.query('SELECT revoked_at FROM hl_oauth_families_v1 WHERE client_id=$1',[grant.clientId])).rows[0].revoked_at).toBeInstanceOf(Date)
  })

  it('serializes simultaneous refresh redemption and revokes that family on authentic reuse',async()=>{
    const grant=mkGrant('racing')
    const code=await store.issueCode(grant)
    const initial=(await store.exchangeCode(codeRequest(grant,code)))!
    const request=refreshRequest(grant,initial.refreshToken)
    const siblings=(await Promise.all([store.rotateRefresh(request),anotherInstance.rotateRefresh(request)])).filter(x=>x!==null)
    expect(siblings).toHaveLength(1)
    expect(await store.rotateRefresh(refreshRequest(grant,siblings[0]!.refreshToken))).toBeNull()
  })

  it('rejects expired grants and prunes expired token metadata',async()=>{
    const grant=mkGrant('expired')
    const expiredCode=await store.issueCode(grant)
    const liveCode=await store.issueCode(grant)
    const family=(await store.exchangeCode(codeRequest(grant,liveCode)))!
    await pool.query("UPDATE hl_oauth_codes_v1 SET expires_at=clock_timestamp() - interval '1 second' WHERE digest=$1",[digest(expiredCode)])
    await pool.query("UPDATE hl_oauth_families_v1 SET expires_at=clock_timestamp() - interval '1 second' WHERE client_id=$1",[grant.clientId])
    expect(await store.exchangeCode(codeRequest(grant,expiredCode))).toBeNull()
    expect(await store.rotateRefresh(refreshRequest(grant,family.refreshToken))).toBeNull()
    await anotherInstance.issueCode(mkGrant('cleanup'))
    expect((await pool.query('SELECT digest FROM hl_oauth_codes_v1 WHERE digest=$1',[digest(expiredCode)])).rowCount).toBe(0)
    expect((await pool.query('SELECT digest FROM hl_oauth_refresh_v1 WHERE digest=$1',[digest(family.refreshToken)])).rowCount).toBe(0)
  })
})
