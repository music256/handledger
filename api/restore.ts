import { authorizeOwner, HAND_KEY, HttpError, json, respondError } from '../server/http.js'
import { getStore, type HandWire } from '../server/store.js'

const PAGE_SIZE=250
// Keeps room for both JSON framing and platform response body limits.
const MAX_PAGE_BYTES=3_900_000
const FRAMING_BYTES=200

export async function GET(request:Request):Promise<Response> {
  const denied=authorizeOwner(request)
  if (denied) return denied
  if (request.method!=='GET') return json({error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET'})
  try {
    const params=new URL(request.url).searchParams
    for (const key of params.keys()) if (key!=='cursor') throw new HttpError(400,'INVALID_QUERY')
    const cursors=params.getAll('cursor')
    const cursor=cursors[0]
    if (cursors.length>1||(cursor!==undefined&&!HAND_KEY.test(cursor))) throw new HttpError(400,'INVALID_CURSOR')
    const rows=await getStore().restore(cursor,PAGE_SIZE+1)
    const hands:HandWire[]=[]
    let bytes=FRAMING_BYTES
    for (const row of rows) {
      const rowBytes=Buffer.byteLength(JSON.stringify(row),'utf8')+1
      if (hands.length>=PAGE_SIZE||bytes+rowBytes>MAX_PAGE_BYTES) break
      hands.push(row)
      bytes+=rowBytes
    }
    if (!hands.length&&rows.length) throw new HttpError(503,'CLOUD_UNAVAILABLE')
    const next_cursor=hands.length<rows.length?hands.at(-1)!.hand_id:null
    return json({hands,next_cursor})
  } catch (err) { return respondError(err) }
}
