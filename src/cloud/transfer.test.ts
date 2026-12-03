import {afterEach,describe,expect,it,vi} from 'vitest'
import {batchCloudHands, CloudError, finalizeCloudSync, MAX_RAW_BYTES, MAX_SYNC_BYTES, MAX_SYNC_HANDS, pullCloudPages, pushCloudBatch, type CloudHand, type UploadBatch} from './transfer'

function hand(n:number,raw='raw\r\noriginal  \r\n'):CloudHand {
 return {hand_id:'GG:RC'+n,raw_text:raw,played_at:1785001200000+n}
}
async function consume(hands:CloudHand[]) {
 const out:UploadBatch[]=[]
 for await(const b of batchCloudHands(hands))out.push(b)
 return out
}
async function restore(key:string){
 const pages:unknown[][]=[]
 for await(const page of pullCloudPages(key))pages.push(page)
 return pages
}
afterEach(()=>vi.unstubAllGlobals())

describe('private owner transfer',()=>{
 it('does not start a request when opening the module, preparing batches, or constructing the restore generator',async()=>{
  const fetch=vi.fn()
  vi.stubGlobal('fetch',fetch)
  void pullCloudPages('not-sent')
  await consume([hand(1)])
  expect(fetch).not.toHaveBeenCalled()
 })
 it('preserves original raw text, timestamp, and canonical keys while limiting rows',async()=>{
  const hands=Array.from({length:MAX_SYNC_HANDS+1},(_,i)=>hand(i))
  const batches=await consume(hands)
  expect(batches.map(b=>b.kind==='upload'?b.count:0)).toEqual([MAX_SYNC_HANDS,1])
  expect(batches.flatMap(b=>b.kind==='upload'?JSON.parse(b.body).hands:[])).toEqual(hands)
 })
 it('checks bytes including UTF-8 and JSON escape expansion, skipping malformed or oversized raws',async()=>{
  const bad=hand(42,'ก'.repeat(MAX_RAW_BYTES/3+1))
  const normal=Array.from({length:100},(_,i)=>hand(i,'ก\"\r\n'.repeat(7500)))
  const input=[{...hand(900),played_at:NaN},bad,...normal]
  const batches=await consume(input)
  expect(batches.filter(b=>b.kind==='skip')).toHaveLength(2)
  const uploads=batches.filter(b=>b.kind==='upload')
  expect(uploads.length).toBeGreaterThan(1)
  for(const b of uploads)expect(new TextEncoder().encode(b.body).length).toBeLessThan(MAX_SYNC_BYTES)
  expect(uploads.flatMap(b=>JSON.parse(b.body).hands)).toEqual(normal)
 })
 it('uses bearer only for explicitly called same-origin requests and avoids cookies and redirects',async()=>{
  const own='mock-owner-secret'
  const raw=hand(1)
  const fetch=vi.fn()
   .mockResolvedValueOnce(Response.json({upserted:1}))
   .mockResolvedValueOnce(Response.json({upserted:0}))
   .mockResolvedValueOnce(Response.json({hands:[raw],next_cursor:raw.hand_id}))
   .mockResolvedValueOnce(Response.json({hands:[hand(2)],next_cursor:null}))
  vi.stubGlobal('fetch',fetch)
  const body=JSON.stringify({hands:[raw]})
  expect(await pushCloudBatch(own,body,1)).toBe(1)
  await finalizeCloudSync(own)
  expect(await restore(own)).toEqual([[raw],[hand(2)]])
  expect(fetch.mock.calls.map(([url])=>url)).toEqual(['/api/sync','/api/sync','/api/restore','/api/restore?cursor=GG%3ARC1'])
  for(const [path,opts] of fetch.mock.calls){
   expect(path).not.toContain(own)
   expect(opts.headers.Authorization).toBe('Bearer '+own)
   expect(opts).toMatchObject({mode:'same-origin',redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'})
   expect(opts.body??'').not.toContain(own)
  }
  expect(fetch.mock.calls[1][1].body).toBe('{"finalize":true}')
 })
 it('stops on malformed or repeated cursors rather than retrying or leaking response data',async()=>{
  const bad=Response.json({hands:[hand(1)],next_cursor:'GG:RC1'})
  const fetch=vi.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(bad.clone())
  vi.stubGlobal('fetch',fetch)
  await expect(restore('mock')).rejects.toMatchObject({kind:'invalid'} satisfies Partial<CloudError>)
  expect(fetch).toHaveBeenCalledTimes(2)
 })
 it('never follows redirects, never echoes error response contents, and treats authorization failure distinctly',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({error:'not-for-UI'}, {status:401}))
  vi.stubGlobal('fetch',fetch)
  await expect(restore('mock')).rejects.toMatchObject({message:'unauthorized',kind:'unauthorized'})
  await expect(restore('invalid\r\nheader')).rejects.toMatchObject({message:'unauthorized',kind:'unauthorized'})
  expect(fetch).toHaveBeenCalledTimes(1)
 })
})
