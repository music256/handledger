import type { HandMeta, ParsedHand } from './types.js'
import { parseHand } from './parser/index.js'
import { analyze, updateWinFlags } from './stats/index.js'
const PREFIX='handledger-v1'
const VERSION=2
let connection:Promise<IDBDatabase>|undefined

export function toMeta(hand:ParsedHand):HandMeta{
 const {raw:_,actions:__,streets:___,seats,...f}=hand
 return {...f,villains:seats.filter(p=>p.name!==hand.hero&&p.cards?.length).map(p=>({name:p.name,position:p.position,cards:p.cards!})),flags:analyze(hand)}
}

function refreshStoredHands(tx: IDBTransaction) {
  const metas = tx.objectStore('meta')
  const request = tx.objectStore('hands').openCursor()
  request.onsuccess = () => {
    const cursor = request.result
    if (!cursor) return
    let hand = cursor.value as ParsedHand
    if (hand.cashDropAmount > 0 || hand.position === '-' || hand.heroContrib > hand.grossPot) {
      const parsed = parseHand(hand.raw)
      if (parsed && parsed.key === hand.key) {
        // Preserve the original import time zone for histories without an explicit offset.
        hand = {...parsed, timestamp:hand.timestamp}
        cursor.update(hand)
      }
    }
    metas.put(toMeta(hand))
    cursor.continue()
  }
}

export function db(){
  if (!connection) connection=new Promise<IDBDatabase>((resolve,reject)=>{
    const q=indexedDB.open(PREFIX,VERSION)
    q.onupgradeneeded=event=>{
      for(const store of ['hands','meta']) if(!q.result.objectStoreNames.contains(store))q.result.createObjectStore(store,{keyPath:'key'})
      if(event.oldVersion === 1) refreshStoredHands(q.transaction!)
    }
    q.onerror=()=>reject(q.error)
    q.onblocked=()=>reject(new Error('Storage blocked by another tab'))
    q.onsuccess=()=>{
      q.result.onversionchange=()=>{q.result.close();connection=undefined}
      resolve(q.result)
    }
  }).catch(err=>{connection=undefined;throw err})
  return connection
}
function wait<T>(request:IDBRequest<T>):Promise<T>{
 return new Promise((res,rej)=>{request.onsuccess=()=>res(request.result);request.onerror=()=>rej(request.error)})
}
function end(tx:IDBTransaction):Promise<void>{
 return new Promise((res,rej)=>{tx.oncomplete=()=>res();tx.onabort=()=>rej(tx.error??new Error('Storage transaction aborted'));tx.onerror=()=>rej(tx.error)})
}
export async function storeBatch(items:{hand:ParsedHand;meta:HandMeta}[]):Promise<HandMeta[]>{
 if(!items.length)return []
 const tx=(await db()).transaction(['hands','meta'],'readwrite')
 const finish=end(tx), hands=tx.objectStore('hands'), metas=tx.objectStore('meta'), inserted:HandMeta[]=[]
 const seen=new Set<string>()
 for(const {hand,meta} of items){
  if(seen.has(hand.key))continue
  seen.add(hand.key)
  const lookup=metas.getKey(hand.key)
  lookup.onsuccess=()=>{
   if(lookup.result!==undefined)return
   hands.add(hand)
   metas.add(meta)
   inserted.push(meta)
  }
 }
 await finish
 return inserted
}
export async function scanMeta(consume:(chunk:HandMeta[])=>void){
 const d=await db()
 let lower:string|undefined
 for(;;){
  const q=d.transaction('meta').objectStore('meta').getAll(lower===undefined?undefined:IDBKeyRange.lowerBound(lower,true),512)
  const rows=(await wait(q)) as HandMeta[]
  if(!rows.length) return
  // Older imports counted split-pot payouts as wins. Normalize their flags on read.
  for (const row of rows) updateWinFlags(row.flags, row.heroNet)
  consume(rows)
  lower=rows[rows.length-1].key
  if(rows.length<512)return
 }
}
export async function getHand(key:string):Promise<ParsedHand|undefined>{
 return (await wait((await db()).transaction('hands').objectStore('hands').get(key))) as ParsedHand|undefined
}
export async function clearSaved(){
 const tx=(await db()).transaction(['meta','hands'],'readwrite')
 const finish=end(tx)
 tx.objectStore('meta').clear()
 tx.objectStore('hands').clear()
 await finish
}

/** Local owner export: bounded reads preserve the original raw string and import timestamp. */
export async function* readCloudHands():AsyncGenerator<import('./cloud/transfer.js').CloudHand> {
 const d=await db()
 let after:string|undefined
 const limit=96
 for(;;){
  const search=after===undefined?undefined:IDBKeyRange.lowerBound(after,true)
  const page=await wait(d.transaction('hands').objectStore('hands').getAll(search,limit)) as ParsedHand[]
  for(const hand of page){
   yield {hand_id:hand.key,raw_text:hand.raw,played_at:hand.timestamp}
  }
  if(page.length<limit)return
  after=page[page.length-1].key
 }
}
