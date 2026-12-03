import { createHash, timingSafeEqual } from 'node:crypto'

export class HttpError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

export const SYNC_MAX_JSON_BYTES = 3_500_000
export const SYNC_MAX_RAW_BYTES = 65_536
export const SYNC_MAX_HANDS = 500
export const HAND_KEY = /^(?:GG|ACR):[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
const DENIED = {'WWW-Authenticate':'Bearer realm="HandLedger"'}

export function json(data:unknown, status=200, extra?: HeadersInit): Response {
  const headers = new Headers(extra)
  headers.set('Content-Type','application/json; charset=utf-8')
  headers.set('Cache-Control','private, no-store, max-age=0')
  headers.set('Vary','Authorization, X-API-Key')
  headers.set('X-Content-Type-Options','nosniff')
  return new Response(JSON.stringify(data), {status, headers})
}
const digest = (value:string) => createHash('sha256').update(value).digest()

export function authorizeOwner(request:Request, {allowApiKey=false}: {allowApiKey?:boolean} = {}): Response|null {
  const configured = process.env.OWNER_SECRET_KEY
  if (!configured || !configured.trim()) return json({error:'UNAUTHORIZED'},401,DENIED)
  const auth = request.headers.get('authorization')
  const bearer = auth === null ? null : /^Bearer ([^\s,]+)$/i.exec(auth)?.[1]
  const apiKey = allowApiKey ? request.headers.get('x-api-key') : null
  if (auth === null && apiKey === null) return json({error:'UNAUTHORIZED'},401,DENIED)
  const expected = digest(configured)
  const valid = (v:string|null|undefined) => Boolean(v && v.length <= 2048 && timingSafeEqual(digest(v),expected))
  // A request presenting conflicting credentials must not be authenticated.
  if ((auth !== null && !valid(bearer)) || (apiKey !== null && !valid(apiKey))) {
    return json({error:'UNAUTHORIZED'},401,DENIED)
  }
  return null
}

export async function readJson(request:Request,maxBytes=SYNC_MAX_JSON_BYTES):Promise<unknown> {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new HttpError(415,'UNSUPPORTED_CONTENT_TYPE')
  }
  const declared=request.headers.get('content-length')
  if (declared !== null && /^\d+$/.test(declared) && Number(declared)>maxBytes) {
    throw new HttpError(413,'PAYLOAD_TOO_LARGE')
  }
  if (!request.body) throw new HttpError(400,'INVALID_JSON')
  const reader=request.body.getReader()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  const decoded:string[]=[]
  let bytes=0
  try {
    for (;;) {
      const {done,value}=await reader.read()
      if (done) break
      bytes+=value.byteLength
      if (bytes > maxBytes) {
        void reader.cancel().catch(()=>{})
        throw new HttpError(413,'PAYLOAD_TOO_LARGE')
      }
      decoded.push(decoder.decode(value,{stream:true}))
    }
    decoded.push(decoder.decode())
    return JSON.parse(decoded.join('')) as unknown
  } catch (err) {
    if (err instanceof HttpError) throw err
    throw new HttpError(400,'INVALID_JSON')
  } finally {
    reader.releaseLock()
  }
}

export function respondError(error:unknown):Response {
  if (error instanceof HttpError) return json({error:error.code},error.status)
  // PostgreSQL failures may contain parameters, identifiers, or endpoint details.
  return json({error:'CLOUD_UNAVAILABLE'},503)
}

export function isRecord(value:unknown):value is Record<string,unknown> {
  return typeof value==='object'&&value!==null&&!Array.isArray(value)
}
