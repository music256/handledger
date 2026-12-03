import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseHand } from '../src/parser'
import { authorizeOwner, readJson } from './http'
const {getStore,upsert,restore,finalize,makeSnapshot}=vi.hoisted(()=>({
  getStore:vi.fn(),upsert:vi.fn(),restore:vi.fn(),finalize:vi.fn(),makeSnapshot:vi.fn(),
}))
vi.mock('./store',()=>({getStore}))
vi.mock('./cloud-stats',()=>({makeSnapshot}))
import { POST as post } from '../api/sync'
import { GET as get } from '../api/restore'

const SECRET='high-entropy-placeholder-for-route-tests-only'
const ORIGIN='https://handledger.example'
const hh=`Poker Hand #RC777: Hold'em No Limit ($0.01/$0.02) - 2025/02/12 12:34:56
Table 'Synthetic' 6-max Seat #4 is the button
Seat 2: Villain ($5 in chips)
Seat 4: Hero ($5 in chips)
Hero: posts small blind $0.01
Villain: posts big blind $0.02
*** HOLE CARDS ***
Dealt to Hero [As Ad]
Hero: folds
Villain collected $0.03 from pot
*** SUMMARY ***
Total pot $0.03 | Rake $0
`.replaceAll('\n','\r\n')
const wire={hand_id:'GG:RC777',raw_text:hh,played_at:parseHand(hh)!.timestamp}
function syncRequest(body:unknown, auth:string|null='Bearer '+SECRET, headers:Record<string,string>={}) {
  return new Request(ORIGIN+'/api/sync',{
    method:'POST',headers:{'content-type':'application/json',...(auth===null?{}:{authorization:auth}),...headers},
    body:JSON.stringify(body),
  })
}
function restoreRequest(query='',auth:string|null='Bearer '+SECRET) {
  return new Request(ORIGIN+'/api/restore'+query,{headers:auth===null?{}:{authorization:auth}})
}
beforeEach(()=>{
  vi.clearAllMocks()
  vi.stubEnv('OWNER_SECRET_KEY',SECRET)
  vi.stubEnv('DATABASE_URL','postgresql://localhost/disposable')
  getStore.mockReturnValue({upsert,restore,finalize})
})
afterEach(()=>vi.unstubAllEnvs())

describe('owner sync and restore API',()=>{
  it('fails closed without owner setup or valid Bearer before parsing or opening a DB',async()=>{
    const now=getStore.mock.calls.length
    for (const auth of [null,'test','Basic '+SECRET,'Bearer bad','Bearer '+SECRET+',reason']) {
      expect((await post(syncRequest({hands:[wire]},auth))).status).toBe(401)
      expect((await get(restoreRequest('',auth))).status).toBe(401)
    }
    expect((await get(restoreRequest('?token='+SECRET,null))).status).toBe(401)
    expect((await post(syncRequest({hands:[wire]},null,{'x-api-key':SECRET}))).status).toBe(401)
    vi.stubEnv('OWNER_SECRET_KEY','')
    expect((await post(syncRequest({hands:[wire]}))).status).toBe(401)
    expect(getStore.mock.calls).toHaveLength(now)
  })

  it('requires all credentials presented to the optional explicit API-key auth to match',()=>{
    const options={allowApiKey:true}
    expect(authorizeOwner(syncRequest({},null,{'x-api-key':SECRET}),options)).toBeNull()
    expect(authorizeOwner(syncRequest({},'Bearer '+SECRET,{'x-api-key':SECRET}),options)).toBeNull()
    expect(authorizeOwner(syncRequest({},'Bearer invalid',{'x-api-key':SECRET}),options)?.status).toBe(401)
    expect(authorizeOwner(syncRequest({},'Bearer '+SECRET,{'x-api-key':'bad'}),options)?.status).toBe(401)
  })

  it('reparses the raw data, deduplicates by canonical key, and preserves a GG local timestamp',async()=>{
    upsert.mockImplementation(async rows=>rows.length)
    const pasted={...wire,played_at:wire.played_at-7*3600000}
    const res=await post(syncRequest({hands:[wire,pasted]}))
    expect(await res.json()).toEqual({upserted:1})
    expect(upsert.mock.calls[0][0]).toHaveLength(1)
    expect(upsert.mock.calls[0][0][0]).toMatchObject({
      hand:{key:wire.hand_id,raw:wire.raw_text,timestamp:pasted.played_at,heroContrib:0.01,heroNet:-0.01},
      meta:{timestamp:pasted.played_at,flags:{vpip:false, pfr:false}},
    })
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect((await post(syncRequest({hands:Array(500).fill(wire)}))).status).toBe(200)
  })

  it('rejects forged metrics, invalid dates, concatenated blocks and an overlong raw hand',async()=>{
    const responses=await Promise.all([
      post(syncRequest({hands:[{...wire, vpip:true}]})),
      post(syncRequest({hands:[{...wire, hand_id:'ACR:RC777'}]})),
      post(syncRequest({hands:[{...wire, played_at:wire.played_at+4*86400000}]})),
      post(syncRequest({hands:[{...wire, raw_text:hh+hh}]})),
      post(syncRequest({hands:[{...wire, raw_text:hh+'ข'.repeat(30_000)}]})),
      post(syncRequest({hands:Array(501).fill(wire)})),
    ])
    expect(responses.map(r=>r.status)).toEqual([400,400,400,400,413,413])
    expect(getStore).not.toHaveBeenCalled()
  })

  it('passes only the real authoritative builder to finalize; never accepts a supplied snapshot',async()=>{
    expect((await post(syncRequest({finalize:true,snapshot:{hands:999}}))).status).toBe(400)
    expect(getStore).not.toHaveBeenCalled()
    const res=await post(syncRequest({finalize:true}))
    expect(await res.json()).toEqual({upserted:0})
    expect(finalize).toHaveBeenCalledWith(makeSnapshot)
  })

  it('preserves exact raw contents, bounds restore JSON, and returns a continuation cursor',async()=>{
    const thick=hh+'a'.repeat(60_000)
    const many=Array.from({length:80},(_,i)=>({...wire,hand_id:'GG:RC'+(100+i),raw_text:thick}))
    restore.mockResolvedValue(many)
    const res=await get(restoreRequest('?cursor=GG%3ARC099'))
    const serialized=await res.text()
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(Buffer.byteLength(serialized)).toBeLessThan(3_900_000)
    const parsed=JSON.parse(serialized)
    expect(parsed.hands[0].raw_text).toBe(thick)
    expect(parsed.hands.length).toBeLessThan(80)
    expect(parsed.next_cursor).toBe(parsed.hands.at(-1).hand_id)
    expect(restore).toHaveBeenCalledWith('GG:RC099',251)
    expect((await get(restoreRequest('?cursor=wrong'))).status).toBe(400)
  })

  it('masks private database errors in responses',async()=>{
    restore.mockRejectedValue(new Error('postgres://private.example; hole cards Kd Ac'))
    const res=await get(restoreRequest())
    expect(res.status).toBe(503)
    expect(await res.text()).toBe('{"error":"CLOUD_UNAVAILABLE"}')
  })

  it('enforces byte caps when the payload is streamed without Content-Length',async()=>{
    const r=new Request(ORIGIN,{method:'POST',headers:{'content-type':'application/json'},body:'{"a":"สวัสดี"}'})
    await expect(readJson(r,10)).rejects.toMatchObject({status:413,code:'PAYLOAD_TOO_LARGE'})
  })
})
