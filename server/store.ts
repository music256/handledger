import pg, { type Pool, type PoolClient } from 'pg'
import { type HandMeta, type ParsedHand, type Position, type Site } from '../src/types.js'
import { HttpError } from './http.js'

export type HandWire={hand_id:string;raw_text:string;played_at:number}
export type StoredHand={hand:ParsedHand;meta:HandMeta}
export interface MetaFilter {
  site?:Site
  stakes?:string
  from?:number
  to?:number
  position?:Position
  tags?:readonly string[]
  minNetBb?:number
  maxNetBb?:number
}
export interface HandQuery extends MetaFilter {
  limit:number
  sort?:'newest'|'oldest'|'biggestWin'|'biggestLoss'|'biggestPot'
}
export interface CloudStore {
  upsert(rows:readonly StoredHand[]):Promise<number>
  restore(cursor:string|undefined, limit:number):Promise<HandWire[]>
  finalize(build:(metas:readonly HandMeta[])=>unknown):Promise<void>
  readSnapshot():Promise<unknown|null>
  listMetas(filter?:MetaFilter):Promise<HandMeta[]>
  getHand(key:string):Promise<ParsedHand|null>
  getHandsByIds(ids:readonly string[]):Promise<ParsedHand[]>
  searchHands(filter:HandQuery):Promise<Omit<ParsedHand,'raw'>[]>
}

const SCHEMA=`
CREATE TABLE IF NOT EXISTS hands (
  hand_id text COLLATE "C" PRIMARY KEY,
  source_id text NOT NULL,
  played_at timestamptz NOT NULL,
  site text NOT NULL CHECK (site IN ('GG','ACR')),
  stakes text NOT NULL,
  hero_position text NOT NULL,
  hero_cards text[] NOT NULL,
  board text[] NOT NULL,
  net_bb double precision NOT NULL,
  net_usd double precision NOT NULL,
  ev_bb double precision,
  vpip boolean NOT NULL,
  pfr boolean NOT NULL,
  three_bet boolean NOT NULL,
  went_to_sd boolean NOT NULL,
  won_at_sd boolean NOT NULL,
  tags text[] NOT NULL,
  summary_text text NOT NULL,
  raw_text text NOT NULL CHECK (octet_length(raw_text) <= 65536),
  played_at_ms bigint NOT NULL,
  gross_pot double precision NOT NULL,
  parsed jsonb NOT NULL,
  meta jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS hl_hands_played_at ON hands (played_at_ms DESC, hand_id);
CREATE INDEX IF NOT EXISTS hl_hands_sites_stakes ON hands (site, stakes, played_at_ms DESC);
CREATE INDEX IF NOT EXISTS hl_hands_position ON hands (hero_position, played_at_ms DESC);
CREATE INDEX IF NOT EXISTS hl_hands_tags ON hands USING gin (tags);
CREATE INDEX IF NOT EXISTS hl_hands_source_id ON hands (source_id);
CREATE TABLE IF NOT EXISTS stats_snapshots (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  snapshot jsonb NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now()
);`
const QUERY_UPSERT=`
INSERT INTO hands (
 hand_id,source_id,played_at,site,stakes,hero_position,hero_cards,board,net_bb,net_usd,ev_bb,
 vpip,pfr,three_bet,went_to_sd,won_at_sd,tags,summary_text,raw_text,played_at_ms,gross_pot,parsed,meta
)
SELECT
 hand_id,source_id,played_at,site,stakes,hero_position,hero_cards,board,net_bb,net_usd,ev_bb,
 vpip,pfr,three_bet,went_to_sd,won_at_sd,tags,summary_text,raw_text,played_at_ms,gross_pot,parsed,meta
FROM jsonb_to_recordset($1::jsonb) AS x(
  hand_id text,source_id text,played_at timestamptz,site text,stakes text,hero_position text,hero_cards text[],board text[],
  net_bb double precision,net_usd double precision,ev_bb double precision,vpip boolean,pfr boolean,three_bet boolean,
  went_to_sd boolean,won_at_sd boolean,tags text[],summary_text text,raw_text text,played_at_ms bigint,gross_pot double precision,
  parsed jsonb,meta jsonb
)
ON CONFLICT (hand_id) DO UPDATE SET
 source_id=EXCLUDED.source_id,played_at=EXCLUDED.played_at,site=EXCLUDED.site,stakes=EXCLUDED.stakes,
 hero_position=EXCLUDED.hero_position,hero_cards=EXCLUDED.hero_cards,board=EXCLUDED.board,net_bb=EXCLUDED.net_bb,
 net_usd=EXCLUDED.net_usd,ev_bb=EXCLUDED.ev_bb,vpip=EXCLUDED.vpip,pfr=EXCLUDED.pfr,three_bet=EXCLUDED.three_bet,
 went_to_sd=EXCLUDED.went_to_sd,won_at_sd=EXCLUDED.won_at_sd,tags=EXCLUDED.tags,summary_text=EXCLUDED.summary_text,
 raw_text=EXCLUDED.raw_text,played_at_ms=EXCLUDED.played_at_ms,gross_pot=EXCLUDED.gross_pot,parsed=EXCLUDED.parsed,meta=EXCLUDED.meta
WHERE hands.raw_text IS DISTINCT FROM EXCLUDED.raw_text OR hands.played_at_ms IS DISTINCT FROM EXCLUDED.played_at_ms
 OR hands.parsed IS DISTINCT FROM EXCLUDED.parsed OR hands.meta IS DISTINCT FROM EXCLUDED.meta;`
const SCHEMA_LOCK_SQL='SELECT pg_advisory_xact_lock(151485443, 197402822)'
const WRITE_LOCK_SQL='SELECT pg_advisory_xact_lock(151485443, 197402823)'

const tagChecks:(readonly [tag:string,test:(hand:ParsedHand,meta:HandMeta)=>boolean])[]=[
  ['vpip',(_,m)=>m.flags.vpip],
  ['pfr',(_,m)=>m.flags.pfr],
  ['saw_flop',(_,m)=>m.flags.sawFlop],
  ['showdown',(_,m)=>m.flags.reachedShowdown],
  ['three_bet_pot',(_,m)=>m.flags.threeBetPot],
  ['faced_three_bet',(_,m)=>m.flags.faced3Bet],
  ['rfi',(_,m)=>Boolean(m.flags.rfi)],
  ['cold_call',(_,m)=>Boolean(m.flags.coldCall)],
  ['cbet_flop',(_,m)=>Boolean(m.flags.cBetFlop)],
  ['special',(_,m)=>m.flags.special],
  ['cash_drop',h=>h.cashDropAmount>0],
  ['run_it_twice',h=>h.runItTwice||Boolean(h.board2.length||h.board3?.length)],
  ['ev_cashout',h=>h.hasEvCashout],
]
export const cloudTags=Object.freeze(tagChecks.map(([tag])=>tag))

function toDbRow({hand,meta}:StoredHand) {
  const {raw,...parsed}=hand
  const stakes='$'+hand.sb.toFixed(2)+'/$'+hand.bb.toFixed(2)
  const net_bb=hand.heroNet/hand.bb
  const tags=tagChecks.filter(([,test])=>test(hand,meta)).map(([tag])=>tag)
  // Search summaries are readable without copying raw text or opponent identities.
  const cards=hand.heroCards.length?hand.heroCards.join(' '):'unknown'
  const board=hand.board.length?hand.board.join(' '):'preflop/no board'
  const summary_text=`${stakes} | ${hand.position} ${cards} | ${board} | ${net_bb.toFixed(2)} bb`+
    (tags.length?` | ${tags.join(', ')}`:'')
  return {
    hand_id:hand.key,source_id:hand.handId,played_at:new Date(hand.timestamp).toISOString(),played_at_ms:hand.timestamp,
    site:hand.site,stakes,hero_position:hand.position,hero_cards:hand.heroCards,board:hand.board,net_bb,net_usd:hand.heroNet,
    ev_bb:null,vpip:meta.flags.vpip,pfr:meta.flags.pfr,three_bet:Boolean(meta.flags.threeBet),went_to_sd:hand.reachedShowdown,
    won_at_sd:Boolean(meta.flags.wsd),tags,summary_text,raw_text:raw,gross_pot:hand.grossPot,parsed,meta,
  }
}
type DetailRow={parsed:Omit<ParsedHand,'raw'>;raw_text:string}
const asDetail=(row:DetailRow):ParsedHand=>({...row.parsed,raw:row.raw_text})

function where(filter:MetaFilter={}) {
  const clauses:string[]=[]
  const args:unknown[]=[]
  const add=(before:string,value:unknown,after='')=>{
    args.push(value)
    clauses.push(before+'$'+args.length+after)
  }
  if (filter.site!==undefined) add('site=',filter.site)
  if (filter.stakes!==undefined) add('stakes=',filter.stakes)
  if (filter.from!==undefined) add('played_at_ms>=',filter.from)
  if (filter.to!==undefined) add('played_at_ms<',filter.to)
  if (filter.position==='UTG'||filter.position==='LJ') add('hero_position=ANY(',['UTG','LJ'], '::text[])')
  else if (filter.position!==undefined) add('hero_position=',filter.position)
  if (filter.tags?.length) add('tags @> ',[...filter.tags],'::text[]')
  if (filter.minNetBb!==undefined) add('net_bb>=',filter.minNetBb)
  if (filter.maxNetBb!==undefined) add('net_bb<=',filter.maxNetBb)
  return {sql:clauses.length?' WHERE '+clauses.join(' AND '):'',args}
}
function order(sort:HandQuery['sort']) {
  switch (sort) {
    case 'oldest':return 'played_at_ms ASC, hand_id'
    case 'biggestWin':return 'net_bb DESC, played_at_ms DESC, hand_id'
    case 'biggestLoss':return 'net_bb ASC, played_at_ms DESC, hand_id'
    case 'biggestPot':return 'gross_pot DESC, played_at_ms DESC, hand_id'
    default:return 'played_at_ms DESC, hand_id'
  }
}

export function createStore(pool:Pool):CloudStore {
  let initialized:Promise<void>|undefined
  async function txn<T>(run:(client:PoolClient)=>Promise<T>):Promise<T> {
    const client=await pool.connect()
    let healthy=true
    try {
      await client.query('BEGIN')
      const result=await run(client)
      await client.query('COMMIT')
      return result
    } catch (err) {
      try { await client.query('ROLLBACK') }
      catch { healthy=false }
      throw err
    } finally { client.release(!healthy) }
  }
  function ready() {
    if (!initialized) {
      initialized=txn(async client=>{
        await client.query(SCHEMA_LOCK_SQL)
        await client.query(SCHEMA)
      }).catch(err=>{initialized=undefined;throw err})
    }
    return initialized
  }
  return {
    async upsert(rows) {
      if (!rows.length) return 0
      await ready()
      await txn(async client=>{
        await client.query(WRITE_LOCK_SQL)
        const q=await client.query(QUERY_UPSERT,[JSON.stringify(rows.map(toDbRow))])
        // A snapshot remains valid for an idempotent resend, but must be invalidated
        // in the same transaction as changed hands. A finalize uses this same lock.
        if ((q.rowCount??0)>0) await client.query('DELETE FROM stats_snapshots WHERE singleton=true')
      })
      return rows.length
    },
    async restore(cursor,limit) {
      await ready()
      const result=await pool.query<{hand_id:string;raw_text:string;played_at_ms:string|number}>(
        'SELECT hand_id,raw_text,played_at_ms FROM hands WHERE ($1::text IS NULL OR hand_id > $1) ORDER BY hand_id LIMIT $2',
        [cursor??null, Math.min(Math.max(1,Math.trunc(limit)),251)],
      )
      return result.rows.map(r=>({hand_id:r.hand_id,raw_text:r.raw_text,played_at:Number(r.played_at_ms)}))
    },
    async finalize(build) {
      await ready()
      await txn(async client=>{
        await client.query(WRITE_LOCK_SQL)
        const metas=await client.query<{meta:HandMeta}>('SELECT meta FROM hands')
        const snapshot=JSON.stringify(build(metas.rows.map(row=>row.meta)))
        await client.query(`INSERT INTO stats_snapshots (singleton,snapshot,generated_at)
          VALUES (true,$1::jsonb,now()) ON CONFLICT (singleton)
          DO UPDATE SET snapshot=EXCLUDED.snapshot,generated_at=EXCLUDED.generated_at`,[snapshot])
      })
    },
    async readSnapshot() {
      await ready()
      const rows=await pool.query<{snapshot:unknown}>('SELECT snapshot FROM stats_snapshots WHERE singleton=true')
      return rows.rows[0]?.snapshot??null
    },
    async listMetas(filter) {
      await ready()
      const q=where(filter)
      const rows=await pool.query<{meta:HandMeta}>('SELECT meta FROM hands'+q.sql,q.args)
      return rows.rows.map(row=>row.meta)
    },
    async getHand(key) {
      await ready()
      const {rows}=await pool.query<DetailRow>('SELECT parsed,raw_text FROM hands WHERE hand_id=$1',[key])
      return rows[0]?asDetail(rows[0]):null
    },
    async getHandsByIds(ids) {
      if (!ids.length) return []
      await ready()
      const keys=ids.filter(id=>id.includes(':'))
      const sourceIds=ids.filter(id=>!id.includes(':'))
      const {rows}=await pool.query<DetailRow>(
        'SELECT parsed,raw_text FROM hands WHERE hand_id=ANY($1::text[]) OR source_id=ANY($2::text[]) ORDER BY hand_id',
        [keys,sourceIds],
      )
      return rows.map(asDetail)
    },
    async searchHands(filter) {
      await ready()
      const {sql,args}=where(filter)
      const limit=Math.min(Math.max(1,Math.trunc(filter.limit)),100)
      args.push(limit)
      const {rows}=await pool.query<Pick<DetailRow,'parsed'>>(
        'SELECT parsed FROM hands'+sql+' ORDER BY '+order(filter.sort)+' LIMIT $'+args.length,
        args,
      )
      return rows.map(row=>row.parsed)
    },
  }
}

let store:CloudStore|undefined
export function getStore():CloudStore {
  const connectionString=process.env.DATABASE_URL
  if (!connectionString) throw new HttpError(503,'CLOUD_NOT_CONFIGURED')
  if (!store) {
    const pool=new pg.Pool({
      connectionString,
      max:3,
      connectionTimeoutMillis:5_000,
      idleTimeoutMillis:10_000,
      allowExitOnIdle:true,
    })
    // Never dump connection strings, Hand History, or PG error detail to runtime logs.
    pool.on('error',()=>{})
    store=createStore(pool)
  }
  return store
}
