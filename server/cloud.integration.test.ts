// Uses only an explicitly opted-in disposable Postgres database (CI provides one).
import { afterAll, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import { POST as sync } from '../api/sync'
import { GET as restore } from '../api/restore'
import mcpHandler from '../api/mcp'
const mcp = mcpHandler.fetch
import { parseHand } from '../src/parser'

const dbUrl = process.env.HANDLEDGER_TEST_DATABASE_URL
const fakeKey = 'disposable-integration-test-key-not-a-production-secret'
const origin = 'https://handledger.example'
function history(id: string, when: string, big = '0.02', small = '0.01') {
  const raw = `Poker Hand #${id}: Hold'em No Limit ($${small}/$${big}) - ${when}
Table 'Synthetic' 6-max Seat #4 is the button
Seat 1: Small ($5 in chips)
Seat 2: Big ($5 in chips)
Seat 4: Hero ($5 in chips)
Small: posts small blind $${small}
Big: posts big blind $${big}
*** HOLE CARDS ***
Dealt to Small
Dealt to Big
Dealt to Hero [Ac Kd]
Hero: folds
Small: folds
Big collected $${big} from pot
*** SUMMARY ***
Total pot $${big} | Rake $0

`.replaceAll('\n','\r\n')
  const parsed = parseHand(raw)!
  return { hand_id: parsed.key, played_at: parsed.timestamp, raw_text: raw }
}
function req(path: string, body?: unknown, key: string | null = fakeKey, alternate = false) {
  const headers = new Headers({accept:'application/json, text/event-stream'})
  if (key) headers.set(alternate ? 'x-api-key' : 'authorization', alternate ? key : 'Bearer '+key)
  if (body !== undefined) headers.set('content-type','application/json')
  return new Request(origin+path,{headers,method:body === undefined ? 'GET' : 'POST',body:body === undefined ? undefined : JSON.stringify(body)})
}
function call(name: string, args: Record<string, unknown> = {}) {
  return {jsonrpc:'2.0',id:7,method:'tools/call',params:{name,arguments:args}}
}

describe.skipIf(!dbUrl)('owner routes on real disposable PostgreSQL', () => {
  afterAll(() => vi.unstubAllEnvs())
  it('authenticates before DB access; bootstraps, deduplicates, restores raw, and serves read-only MCP tools',async () => {
    vi.stubEnv('DATABASE_URL', dbUrl!)
    vi.stubEnv('OWNER_SECRET_KEY', fakeKey)
    const client = new pg.Client({connectionString:dbUrl})
    await client.connect()
    try {
      expect((await sync(req('/api/sync',{finalize:true},null))).status).toBe(401)
      expect((await restore(req('/api/restore',undefined,'wrong'))).status).toBe(401)
      expect((await mcp(req('/api/mcp',call('get_overall_stats'),null))).status).toBe(401)
      const a = history('RC870001','2025/01/02 00:30:00')
      const b = history('RC870002','2025/01/03 12:00:00','0.10','0.05')
      const uploaded = await sync(req('/api/sync',{hands:[a,b,a]}))
      expect(uploaded.status,await uploaded.clone().text()).toBe(200)
      expect(await uploaded.json()).toMatchObject({upserted:2})
      expect((await sync(req('/api/sync',{hands:[a]}))).status).toBe(200)
      expect((await sync(req('/api/sync',{finalize:true}))).status).toBe(200)
      const result = await client.query('select hand_id, ev_bb from hands order by hand_id')
      expect(result.rows).toEqual([{hand_id:a.hand_id,ev_bb:null},{hand_id:b.hand_id,ev_bb:null}])
      expect(Number((await client.query('select count(*) from stats_snapshots')).rows[0].count)).toBeGreaterThan(0)
      const restored = await restore(req('/api/restore'))
      expect(restored.headers.get('cache-control')).toContain('no-store')
      expect(await restored.json()).toMatchObject({hands:[a,b],next_cursor:null})
      const page2 = await restore(req('/api/restore?cursor='+encodeURIComponent(a.hand_id)))
      expect(await page2.json()).toMatchObject({hands:[b],next_cursor:null})
      const rpc = async (name:string, args:Record<string,unknown> = {}) => {
        const response = await mcp(req('/api/mcp',call(name,args),fakeKey,true))
        expect(response.status).toBe(200)
        const packet = await response.json()
        expect(packet.result?.isError, JSON.stringify(packet)).not.toBe(true)
        return JSON.stringify(packet.result)
      }
      expect(await rpc('get_overall_stats')).toMatch(/"hands"\s*:\s*2/)
      expect(await rpc('get_overall_stats',{stake:'$0.05/$0.10'})).toMatch(/"hands"\s*:\s*1/)
      const searched = await rpc('search_hands',{stake:'$0.01/$0.02',limit:1})
      expect(searched).toContain(a.hand_id)
      expect(searched).not.toContain('raw_text')
      expect(await rpc('get_hand_detail',{hand_ids:[b.hand_id]})).toContain('RC870002')
      expect(await rpc('get_biggest_leaks')).toBeTruthy()
    } finally { await client.end() }
  },30_000)
})
