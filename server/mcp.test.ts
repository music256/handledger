import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpHandler } from '../api/mcp.js'
import { authorizeOwner } from './http.js'
import { getOAuthConfig, PROTECTED_RESOURCE_METADATA_URL } from './oauth-config.js'
import { issueAccessToken } from './oauth-crypto.js'
import { parseHand } from '../src/parser'
import { toMeta } from '../src/db'
import { createCloudTools, makeSnapshot } from './cloud-stats'
import type { HandQuery, MetaFilter } from './store'
import type { ParsedHand } from '../src/types'

const endpoint='https://tracker.example/mcp'
const secret='synthetic-test-owner-secret-32-char-fixture'
const auth={ Authorization:'Bearer '+secret }
const GG=`Poker Hand #TEST9: Hold'em No Limit ($0.01/$0.02) - 2025/01/02 03:04:05
Table 'Synthetic' 6-max Seat #1 is the button
Seat 1: Hero ($2.00 in chips)
Seat 2: ExampleSB ($2.00 in chips)
Seat 3: ExampleBB ($2.00 in chips)
ExampleSB: posts small blind $0.01
ExampleBB: posts big blind $0.02
*** HOLE CARDS ***
Dealt to Hero [Ah Kh]
Hero: raises $0.04 to $0.06
ExampleSB: folds
ExampleBB: folds
Uncalled bet ($0.04) returned to Hero
Hero collected $0.05 from pot
*** SUMMARY ***
Total pot $0.05 | Rake $0 | Jackpot $0
Seat 1: Hero won ($0.05)
Seat 2: ExampleSB folded before Flop
Seat 3: ExampleBB folded before Flop
`.replace(/\n/g,'\r\n')
const synthetic=parseHand(GG)!
const h2:ParsedHand={...synthetic,heroNet:-.40,position:'SB',timestamp:Date.UTC(2025,0,5),handId:'TEST10',key:'GG:TEST10'}
const forceUtc = {...synthetic,timestamp:Date.UTC(2025,0,2,3,4,5)}
const store=() => {
  const rows=[forceUtc,h2]
  const constrain=(filter:MetaFilter={})=>rows.filter(x=>
    (filter.stakes===undefined||filter.stakes==='$0.01/$0.02') &&
    (filter.from===undefined||x.timestamp>=filter.from) &&
    (filter.to===undefined||x.timestamp<filter.to) &&
    (filter.position===undefined||x.position===filter.position) &&
    (filter.minNetBb===undefined||x.heroNet/x.bb>=filter.minNetBb) &&
    (filter.maxNetBb===undefined||x.heroNet/x.bb<=filter.maxNetBb)
  )
  return {
    readSnapshot:vi.fn(async()=>null as unknown),
    listMetas:vi.fn(async (f?:MetaFilter)=>constrain(f).map(toMeta)),
    searchHands:vi.fn(async (f:HandQuery)=>constrain(f).slice(0,f.limit)),
    getHandsByIds:vi.fn(async (ids:readonly string[])=>rows.filter(r=>ids.includes(r.key))),
  }
}
const handler=()=> {
  const db=store(), getData=vi.fn(()=>createCloudTools(db))
  return { db,getData,fetch:createMcpHandler(getData) }
}
function req(method:string,params?:unknown, headers:HeadersInit=auth,id:number|string|null|undefined=6) {
  const final=new Headers(headers)
  final.set('content-type','application/json')
  const body={jsonrpc:'2.0',method,...(id!==undefined?{id}:{}),...(params===undefined?{}:{params})}
  return new Request(endpoint,{method:'POST',headers:final,body:JSON.stringify(body)})
}
const tool=(name:string,args:unknown,headers?:HeadersInit)=>req('tools/call',{name,arguments:args},headers)
const content=async (response:Response)=>{
  const data=await response.json()
  return data.result.structuredContent
}

beforeEach(()=>{
  vi.stubEnv('OWNER_SECRET_KEY',secret)
  vi.stubEnv('MCP_ALLOWED_ORIGINS','https://tracker.example')
})
afterEach(()=>vi.unstubAllEnvs())

describe('MCP owner security and transport',()=>{
  it('denies missing, malformed, wrong and conflicting credentials before touching the database',async()=>{
    const {fetch,getData}=handler()
    const rejected:HeadersInit[]=[{},{ Authorization:'Bearer wrong'}, {'x-api-key':'wrong'}, {...auth,'x-api-key':'wrong'}]
    for(const headers of rejected){
      const r=await fetch(tool('get_overall_stats',{},headers))
      expect(r.status).toBe(401)
      expect(r.headers.get('WWW-Authenticate')).toContain('Bearer')
      expect(r.headers.get('Cache-Control')).toContain('no-store')
    }
    const r=await fetch(new Request(endpoint+'?x-api-key='+secret,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}))
    expect(r.status).toBe(401)
    expect(getData).not.toHaveBeenCalled()
  })
  it('fails closed when owner configuration is absent',async()=>{
    vi.stubEnv('OWNER_SECRET_KEY','')
    const {fetch,getData}=handler()
    expect((await fetch(req('tools/list'))).status).toBe(401)
    expect(getData).not.toHaveBeenCalled()
  })
  it('accepts a correct x-api-key, only configured origins, and no Origin on server-to-server requests',async()=>{
    const {fetch}=handler()
    expect((await fetch(req('tools/list',undefined,{'x-api-key':secret}))).status).toBe(200)
    expect((await fetch(req('tools/list',undefined,{...auth,Origin:'https://tracker.example'}))).status).toBe(200)
    expect((await fetch(req('tools/list',undefined,{...auth,Origin:'https://tracker.example.evil.invalid'}))).status).toBe(403)
    expect((await fetch(req('tools/list',undefined,{...auth,Origin:'null'}))).status).toBe(403)
  })
  it('includes scoped OAuth discovery on every 401, accepts OAuth Bearer only on MCP, and rejects conflicts',async()=>{
    vi.stubEnv('OAUTH_CLIENT_ID','synthetic-oauth-client')
    vi.stubEnv('OAUTH_CLIENT_SECRET','synthetic-distinct-client-secret-32-char-fixture')
    const {fetch,getData}=handler()
    const token=issueAccessToken(getOAuthConfig()!).access_token
    const oAuthHeaders={Authorization:'Bearer '+token}
    const missing=await fetch(req('tools/list',undefined,{}))
    expect(missing.status).toBe(401)
    expect(missing.headers.get('WWW-Authenticate')).toContain('resource_metadata="'+PROTECTED_RESOURCE_METADATA_URL+'"')
    expect(missing.headers.get('WWW-Authenticate')).toContain('scope="mcp:read"')
    expect(missing.headers.get('WWW-Authenticate')).not.toContain('error="invalid_token"')
    const rejects:HeadersInit[]=[
      {Authorization:'Bearer '+token+'.invalid'},
      {'x-api-key':token},
      {...oAuthHeaders,'x-api-key':secret},
      {...auth,'x-api-key':token},
    ]
    for (const headers of rejects) {
      const rejected=await fetch(req('tools/list',undefined,headers))
      expect(rejected.status).toBe(401)
      expect(rejected.headers.get('WWW-Authenticate')).toContain('error="invalid_token"')
      expect(rejected.headers.get('WWW-Authenticate')).toContain(PROTECTED_RESOURCE_METADATA_URL)
    }
    // The same valid OAuth access token cannot authorize sync/restore.
    expect(authorizeOwner(req('tools/list',undefined,oAuthHeaders))?.status).toBe(401)
    expect(getData).not.toHaveBeenCalled()
    expect((await fetch(req('tools/list',undefined,oAuthHeaders))).status).toBe(200)
    expect((await content(await fetch(tool('get_overall_stats',{},oAuthHeaders)))).overall.hands).toBe(2)
    vi.stubEnv('OAUTH_CLIENT_SECRET','synthetic-rotated-client-secret-32-char-fixture')
    expect((await fetch(req('tools/list',undefined,oAuthHeaders))).status).toBe(401)
    expect((await fetch(req('tools/list',undefined,auth))).status).toBe(200)
    vi.stubEnv('OWNER_SECRET_KEY','legacy-short-owner-key')
    expect(getOAuthConfig()).toBeNull()
    expect((await fetch(req('tools/list',undefined,{'x-api-key':'legacy-short-owner-key'}))).status).toBe(200)
  })
  it('handshakes with legacy clients and does not invent sessions',async()=>{
    const {fetch,getData}=handler()
    const init=await fetch(req('initialize',{protocolVersion:'2025-06-18',clientInfo:{name:'MCP Test',version:'1'},capabilities:{}}))
    expect(init.headers.has('MCP-Session-Id')).toBe(false)
    expect((await init.json()).result.protocolVersion).toBe('2025-06-18')
    const n=await fetch(new Request(endpoint,{method:'POST',headers:{...auth,'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})}))
    expect(n.status).toBe(202)
    expect(await n.text()).toBe('')
    expect((await (await fetch(req('ping'))).json()).result).toEqual({})
    const l=await (await fetch(req('tools/list'))).json()
    expect(l.result.tools.map((x:{name:string})=>x.name)).toEqual(['get_overall_stats','search_hands','get_hand_detail','get_biggest_leaks'])
    expect(l.result.tools.every((t:{annotations:{readOnlyHint:boolean}})=>t.annotations.readOnlyHint)).toBe(true)
    expect(getData).not.toHaveBeenCalled()
    for (const method of ['GET','DELETE']) expect((await fetch(new Request(endpoint,{method,headers:auth}))).status).toBe(405)
  })
  it('supports modern discovery and validates mirrored metadata',async()=>{
    const {fetch}=handler(), version='2026-07-28'
    const _meta={'io.modelcontextprotocol/protocolVersion':version}
    const modern={...auth,'MCP-Protocol-Version':version,'Mcp-Method':'server/discover'}
    const r=await fetch(req('server/discover',{_meta},modern))
    expect(r.status).toBe(200)
    expect((await r.json()).result).toMatchObject({resultType:'complete',supportedVersions:[version,'2025-11-25','2025-06-18','2025-03-26']})
    const bad=await fetch(req('server/discover',{_meta},{...modern,'Mcp-Method':'tools/list'}))
    expect(bad.status).toBe(400)
    expect((await bad.json()).error.code).toBe(-32020)
    const listed=await fetch(req('tools/list',{_meta},{...modern,'Mcp-Method':'tools/list'}))
    expect((await listed.json()).result).toMatchObject({resultType:'complete',ttlMs:0,cacheScope:'private'})
    const pick=await fetch(req('tools/call',{_meta,name:'search_hands',arguments:{}},{...modern,'Mcp-Method':'tools/call','Mcp-Name':'search_hands'}))
    expect((await pick.json()).result.resultType).toBe('complete')
    const wrong=await fetch(req('tools/call',{_meta,name:'search_hands',arguments:{}},{...modern,'Mcp-Method':'tools/call','Mcp-Name':'get_hand_detail'}))
    expect((await wrong.json()).error.code).toBe(-32020)
  })
  it('rejects malformed JSON, invalid IDs, unsupported media, and oversized messages', async()=>{
    const {fetch,getData}=handler()
    expect((await (await fetch(new Request(endpoint,{method:'POST',headers:{...auth,'content-type':'application/json'},body:'{'}))).json()).error.code).toBe(-32700)
    expect((await fetch(req('ping',undefined,auth,null))).status).toBe(400)
    expect((await fetch(new Request(endpoint,{method:'POST',headers:{...auth,'content-type':'text/plain'},body:'{}'}))).status).toBe(415)
    expect((await fetch(req('ping',{data:'x'.repeat(16385)}))).status).toBe(413)
    expect(getData).not.toHaveBeenCalled()
  })
})
describe('MCP data tools',()=>{
  it('uses the authoritative unfiltered snapshot when available and never reuses it for a filtered request',async()=>{
    const {fetch,db}=handler()
    db.readSnapshot.mockResolvedValueOnce(makeSnapshot([toMeta(forceUtc),toMeta(h2)]))
    const cache=await content(await fetch(tool('get_overall_stats',{})))
    expect(cache).toMatchObject({source:'cloud_snapshot',overall:{hands:2,ev_bb_per_100:null},ev_available:false,stakes:[{stake:'$0.01/$0.02',hands:2,ev_bb_per_100:null}]})
    expect(cache.graph).toBeUndefined()
    expect(db.listMetas).not.toHaveBeenCalled()
    const filtered=await content(await fetch(tool('get_overall_stats',{stake:'0.01/0.02',date_from:'2025-01-02',date_to:'2025-01-02'})))
    expect(filtered).toMatchObject({source:'cloud_hands',overall:{hands:1,bb_per_100:150,ev_bb_per_100:null,vpip:100,pfr:100}})
    expect(db.listMetas).toHaveBeenCalledWith({stakes:'$0.01/$0.02',from:Date.UTC(2025,0,2),to:Date.UTC(2025,0,3)})
  })
  it('returns brief searched actions without raw text, with independent validated filters',async()=>{
    const {fetch,db}=handler()
    const result=await content(await fetch(tool('search_hands',{hero_position:'SB',tag:'VPIP',min_loss_bb:10})))
    expect(result.hands).toHaveLength(1)
    expect(result.hands[0]).toMatchObject({hand_id:'TEST10',net_bb:-20,hero_cards:['Ah','Kh']})
    expect(result.hands[0].actions).toContain('PREFLOP Hero raise')
    expect(result.hands[0].actions).not.toContain('ExampleSB')
    expect(result.hands[0].raw_text).toBeUndefined()
    expect(db.searchHands).toHaveBeenCalledWith(expect.objectContaining({position:'SB',tags:['vpip'],maxNetBb:-10,limit:20}))
  })
  it('returns original CRLF exactly and normalized details for a bounded identifier set',async()=>{
    const {fetch,db}=handler()
    const r=await content(await fetch(tool('get_hand_detail',{hand_ids:['GG:TEST9','does-not-exist']})))
    expect(r.hands).toHaveLength(1)
    expect(r.hands[0].raw_text).toBe(GG)
    expect(r.hands[0].parsed.heroNet).toBe(.03)
    expect(r.missing_hand_ids).toEqual(['does-not-exist'])
    expect(db.getHandsByIds).toHaveBeenCalledWith(['GG:TEST9','GG:does-not-exist','ACR:does-not-exist'])
  })
  it('ranks actual losses without treating them as proof of an EV leak',async()=>{
    const {fetch}=handler()
    const r=await content(await fetch(tool('get_biggest_leaks',{limit:1})))
    expect(r.hands).toHaveLength(1)
    expect(r.hands[0]).toMatchObject({hand_key:'GG:TEST10',net_bb:-20})
    expect(r.positions[0].position).toBe('SB')
    expect(r.interpretation).toMatch(/not demonstrated leaks/)
  })
  it('rejects invalid tool arguments before accessing any DB',async()=>{
    const {fetch,getData}=handler()
    for(const [name,args] of [
      ['search_hands',{limit:51}],['search_hands',{min_loss_bb:2,min_win_bb:2}],
      ['search_hands',{tag:'not-a-tag'}],['get_overall_stats',{date_from:'2025-02-30'}],
      ['get_hand_detail',{hand_ids:Array(11).fill('TEST9')}],['get_hand_detail',{hand_ids:["' OR 1=1"]}],
    ] as const){
      const r=await (await fetch(tool(name,args))).json()
      expect(r.result.isError).toBe(true)
    }
    expect(getData).not.toHaveBeenCalled()
  })
})
