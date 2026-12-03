import { parseHand, splitHands } from '../src/parser/index.js'
import { toMeta } from '../src/db.js'
import { makeSnapshot } from '../server/cloud-stats.js'
import {
  authorizeOwner, HAND_KEY, HttpError, isRecord, json, readJson, respondError,
  SYNC_MAX_HANDS, SYNC_MAX_RAW_BYTES,
} from '../server/http.js'
import { getStore, type StoredHand } from '../server/store.js'

const HOUR=3_600_000
const MAX_JS_DATE=8.64e15

function verifyHand(value:unknown):StoredHand {
  if (!isRecord(value) || Object.keys(value).length!==3) throw new HttpError(400,'INVALID_HAND')
  const {hand_id,raw_text,played_at}=value
  if (typeof hand_id!=='string'||!HAND_KEY.test(hand_id)||typeof raw_text!=='string'||!raw_text.length||
      typeof played_at!=='number'||!Number.isSafeInteger(played_at)||played_at<0||played_at>MAX_JS_DATE) {
    throw new HttpError(400,'INVALID_HAND')
  }
  if (Buffer.byteLength(raw_text,'utf8')>SYNC_MAX_RAW_BYTES) throw new HttpError(413,'HAND_TOO_LARGE')
  if (raw_text.includes('\0')||/[\uD800-\uDFFF]/u.test(raw_text)) throw new HttpError(400,'INVALID_HAND')
  const chunks=splitHands(raw_text)[Symbol.iterator]()
  if (chunks.next().value!==raw_text || !chunks.next().done) throw new HttpError(400,'INVALID_HAND')
  const hand=parseHand(raw_text)
  if (!hand || hand.key!==hand_id || hand.bb<=0 || ![hand.sb,hand.bb,hand.heroNet,hand.grossPot,hand.totalFee,hand.heroNet/hand.bb].every(Number.isFinite)) {
    throw new HttpError(400,'INVALID_HAND')
  }
  // WPN explicitly reports UTC. Older GG histories carry a wall-clock time with no zone.
  // Preserve the valid timestamp created when a GG hand was originally imported on the device.
  if (played_at!==hand.timestamp&&(
    hand.timestamp===0||played_at===0||hand.site==='ACR'||/\s(?:UTC|GMT)\s*$/i.test(hand.dateText)||
    Math.abs(played_at-hand.timestamp)>26*HOUR
  )) throw new HttpError(400,'INVALID_PLAYED_AT')
  hand.timestamp=played_at
  return {hand,meta:toMeta(hand)}
}

export async function POST(request:Request):Promise<Response> {
  const denied=authorizeOwner(request)
  if (denied) return denied
  if (request.method!=='POST') return json({error:'METHOD_NOT_ALLOWED'},405,{Allow:'POST'})
  try {
    const body=await readJson(request)
    if (!isRecord(body)||Object.keys(body).length!==1) throw new HttpError(400,'INVALID_REQUEST')
    if (body.finalize===true) {
      await getStore().finalize(makeSnapshot)
      return json({upserted:0})
    }
    if (!Array.isArray(body.hands)||body.hands.length===0) throw new HttpError(400,'INVALID_REQUEST')
    if (body.hands.length>SYNC_MAX_HANDS) throw new HttpError(413,'TOO_MANY_HANDS')
    const unique=new Map<string,StoredHand>()
    for (const raw of body.hands) {
      const row=verifyHand(raw)
      unique.set(row.hand.key,row)
    }
    return json({upserted:await getStore().upsert([...unique.values()])})
  } catch (err) { return respondError(err) }
}
