import JSZip from 'jszip'
import { runCloud } from './cloud/operations'
import { decodeText, parseHand, splitHands } from './parser'
import { clearSaved, getHand, scanMeta, storeBatch, toMeta } from './db'
import type { Answer, Order } from './protocol'
import type { HandMeta, ImportProgress, ParsedHand, Site } from './types'

const post=(payload:Answer)=>self.postMessage(payload)
const LIMIT=256*1024*1024
const BATCH=300
const MAX_ARCHIVE_ENTRIES=1000
let importing=false
let cloudWorking=false
async function importAll(files:File[]|undefined,text:string|undefined){
 if(importing||cloudWorking)return
 importing=true
 const p:ImportProgress={busy:true,done:0,total:(files?.length??0)+(text!==undefined?1:0),imported:0,duplicates:0,skipped:0,failures:0}
 let batch:{hand:ParsedHand;meta:HandMeta}[]=[]
 let last=0
 const fileStakes=new Map<string,{site:Site;sb:number;bb:number}>()
 const progress=(force=false)=>{const now=Date.now();if(force||now-last>=100){last=now;post({type:'progress',progress:{...p}})}}
 async function flush(){
  if(batch.length===0)return
  const pending=batch;batch=[]
  const accepted=await storeBatch(pending)
  p.imported+=accepted.length
  p.duplicates+=pending.length-accepted.length
  if(accepted.length)post({type:'meta',rows:accepted})
  progress()
 }
 async function one(text:string, start=0, part=1, trackFile=false){
  let n=0, seen=0
  for(const raw of splitHands(text)){
   n++
   seen+=raw.length
   p.fraction=start+part*Math.min(1,seen/Math.max(1,text.length))
   let hand:ParsedHand|null
   try{hand=parseHand(raw)}catch{hand=null}
   if(!hand){p.skipped++;continue}
   if(trackFile){
    const {site,sb,bb}=hand
    fileStakes.set(JSON.stringify([site,sb,bb]),{site,sb,bb})
   }
   batch.push({hand,meta:toMeta(hand)})
   if(batch.length>=BATCH)await flush()
  }
  if(n===0 && text.trim())p.skipped++
 }
 try{
  progress(true)
  if(text!==undefined){await one(text);p.done++;p.fraction=0;await flush();progress(true)}
  for(const f of files??[]){
   const uploadedAt=Date.now()
   const before={...p}
   fileStakes.clear()
   p.message=f.name;progress(true)
   if(f.size>LIMIT||!(/\.(?:zip|txt)$/i.test(f.name)))p.failures!++
   else if(/\.zip$/i.test(f.name)){
    let zip:JSZip|undefined
    try{zip=await JSZip.loadAsync(await f.arrayBuffer())}catch{p.failures!++}
    if(zip){
     const entries=Object.values(zip.files).filter(e=>!e.dir&&/\.txt$/i.test(e.name)&&!e.name.startsWith('__MACOSX/'))
     const declared=entries.map(e=>(e as typeof e & {_data?:{uncompressedSize?:number}})._data?.uncompressedSize??0)
     if(!entries.length||entries.length>MAX_ARCHIVE_ENTRIES||declared.reduce((a,b)=>a+b,0)>LIMIT)p.failures!++
     else {
      let bytes=0
      for(const [index,e] of entries.entries()){
       let data:Uint8Array
       try{data=await e.async('uint8array')}catch{p.failures!++;continue}
       bytes+=data.length
       if(bytes>LIMIT){p.failures!++;break}
       await one(decodeText(data),index/entries.length,1/entries.length,true)
      }
     }
    }
   }else{
    let source:string|undefined
    try{source=decodeText(await f.arrayBuffer())}catch{p.failures!++}
    if(source!==undefined)await one(source,0,1,true)
   }
   await flush()
   post({type:'file-imported',entry:{name:f.name,uploadedAt,stakes:[...fileStakes.values()],
    imported:p.imported-before.imported,duplicates:p.duplicates-before.duplicates}})
   p.done++;p.fraction=0;progress(true)
  }
  await flush()
 }catch(err){post({type:'error',message:err instanceof Error?err.message:'Import failed'})}
 finally{importing=false;p.busy=false;progress(true)}
}
self.onmessage=async(event:MessageEvent<Order>)=>{
 const m=event.data
 try{
  if(m.type==='boot'){await scanMeta(rows=>post({type:'meta',rows}));post({type:'ready'})}
  else if(m.type==='import')await importAll(m.files,m.text)
  else if(m.type==='cloud'){
   if(importing||cloudWorking){
    post({type:'cloud-progress',progress:{operation:m.operation,busy:false,processed:0,total:null,transferred:0,duplicates:0,skipped:0,phase:'done',error:'storage'}})
    return
   }
   cloudWorking=true
   try{
    await runCloud(m.operation,m.ownerKey,m.total,progress=>post({type:'cloud-progress',progress}),rows=>post({type:'meta',rows}))
   }finally{cloudWorking=false}
  }
  else if(m.type==='clear'&&!importing&&!cloudWorking){await clearSaved();post({type:'cleared'})}
  else if(m.type==='get'){
   try{post({type:'detail',id:m.id,hand:await getHand(m.key)})}
   catch(e){post({type:'detail',id:m.id,error:e instanceof Error?e.message:'Read failed'})}
  }
 }catch(e){if(m.type==='boot')post({type:'ready'});post({type:'error',message:e instanceof Error?e.message:'Storage failed'})}
}
