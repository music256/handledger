export interface CloudHand {
  hand_id: string
  raw_text: string
  played_at: number
}
export type CloudOperation = 'sync' | 'restore'
export type CloudErrorKind = 'unauthorized' | 'network' | 'request' | 'invalid' | 'storage'
export interface CloudProgress {
  operation: CloudOperation
  busy: boolean
  processed: number
  total: number | null
  transferred: number
  duplicates: number
  skipped: number
  phase: 'transfer' | 'finalize' | 'done'
  error?: CloudErrorKind
}

export class CloudError extends Error {
  constructor(public readonly kind: CloudErrorKind) {
    super(kind)
    this.name='CloudError'
  }
}

export const MAX_SYNC_HANDS=500
export const MAX_RESTORE_HANDS=250
export const MAX_RAW_BYTES=64*1024
export const MAX_SYNC_BYTES=3_500_000
const encoder=new TextEncoder()
const OPEN='{"hands":['
const CLOSE=']}'
const bytes=(text:string)=>encoder.encode(text).length
const overhead=bytes(OPEN+CLOSE)

export function isCloudKey(value: string): boolean {
  // Canonical hand IDs contain one known site prefix and a non-whitespace ID.
  return /^(?:GG|ACR):[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value)
}

export function isCloudTimestamp(value:number):boolean {
  return Number.isSafeInteger(value) && value>=0 && value<=8_640_000_000_000_000
}

export function isCloudHand(value:unknown):value is CloudHand {
  if(!value||typeof value!=='object')return false
  const h=value as Partial<CloudHand>
  return typeof h.hand_id==='string'&&isCloudKey(h.hand_id)
    &&typeof h.raw_text==='string'&&h.raw_text.length>0
    &&typeof h.played_at==='number'&&isCloudTimestamp(h.played_at)
}

export type UploadBatch={kind:'upload';body:string;count:number}|{kind:'skip'}
export async function* batchCloudHands(hands:AsyncIterable<CloudHand>|Iterable<CloudHand>):AsyncGenerator<UploadBatch> {
  let pieces:string[]=[]
  let length=overhead
  for await(const h of hands) {
    if(!isCloudHand(h)||h.raw_text.length>MAX_RAW_BYTES||bytes(h.raw_text)>MAX_RAW_BYTES){yield {kind:'skip'};continue}
    const row=JSON.stringify({hand_id:h.hand_id,raw_text:h.raw_text,played_at:h.played_at})
    const rowBytes=bytes(row)
    if(overhead+rowBytes>=MAX_SYNC_BYTES){yield {kind:'skip'};continue}
    if(pieces.length>=MAX_SYNC_HANDS || length+rowBytes+(pieces.length?1:0)>=MAX_SYNC_BYTES) {
      yield {kind:'upload',body:OPEN+pieces.join(',')+CLOSE,count:pieces.length}
      pieces=[]
      length=overhead
    }
    length+=rowBytes+(pieces.length?1:0)
    pieces.push(row)
  }
  if(pieces.length)yield {kind:'upload',body:OPEN+pieces.join(',')+CLOSE,count:pieces.length}
}

async function authorizedJson(url:string,key:string,body?:string):Promise<unknown> {
  const token=key.trim()
  if(!token || /[\r\n\x00-\x1f\x7f]/.test(token))throw new CloudError('unauthorized')
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),45_000)
  try {
    const response=await fetch(url,{
      method:body===undefined?'GET':'POST',
      headers:{Authorization:'Bearer '+token,...(body!==undefined?{'Content-Type':'application/json'}:{})},
      ...(body===undefined?{}:{body}),
      credentials:'omit',cache:'no-store',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer',
      signal:controller.signal
    })
    if(response.status===401||response.status===403)throw new CloudError('unauthorized')
    if(!response.ok)throw new CloudError('request')
    try{return await response.json()}
    catch {throw new CloudError('invalid')}
  }catch(error) {
    if(error instanceof CloudError)throw error
    throw new CloudError('network')
  }finally {
    clearTimeout(timer)
  }
}

export async function pushCloudBatch(key:string,body:string,count:number):Promise<number> {
  const data=await authorizedJson('/api/sync',key,body)
  const n=data&&typeof data==='object'?(data as {upserted?:unknown}).upserted:undefined
  if(typeof n!=='number'||!Number.isInteger(n)||n<0||n>count)throw new CloudError('invalid')
  return n
}

export async function finalizeCloudSync(key:string):Promise<void> {
  await authorizedJson('/api/sync',key,'{"finalize":true}')
}

export async function* pullCloudPages(key:string):AsyncGenerator<unknown[]> {
  let cursor:string|null=null
  const seen=new Set<string>()
  for(;;) {
    const url='/api/restore'+(cursor===null?'':'?'+new URLSearchParams({cursor}).toString())
    const data=await authorizedJson(url,key)
    if(!data||typeof data!=='object')throw new CloudError('invalid')
    const {hands,next_cursor:next}=data as {hands?:unknown;next_cursor?:unknown}
    if(!Array.isArray(hands)||hands.length>MAX_RESTORE_HANDS ||
      (next!==null&&(typeof next!=='string'||!isCloudKey(next)||seen.has(next)||!hands.length)))throw new CloudError('invalid')
    yield hands
    if(next===null)return
    cursor=next
    seen.add(next)
  }
}
