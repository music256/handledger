import { toMeta, readCloudHands, storeBatch } from '../db'
import { parseHand } from '../parser'
import { batchCloudHands, CloudError, finalizeCloudSync, isCloudHand, pullCloudPages, pushCloudBatch, type CloudOperation, type CloudProgress } from './transfer'
import type { HandMeta, ParsedHand } from '../types'

type StoreItem={hand:ParsedHand;meta:HandMeta}
export async function runCloud(
  operation:CloudOperation, key:string, total:number,
  report:(progress:CloudProgress)=>void, publish:(meta:HandMeta[])=>void
){
  const p:CloudProgress={operation,busy:true,processed:0,total:operation==='sync'?total:null,
    transferred:0,duplicates:0,skipped:0,phase:'transfer'}
  let last=0
  function update(force=false){
    const now=Date.now()
    if(force||now-last>=120){last=now;report({...p})}
  }
  try{
    update(true)
    if(operation==='sync'){
      for await(const b of batchCloudHands(readCloudHands())){
        if(b.kind==='skip'){p.skipped++;p.processed++;update();continue}
        p.transferred+=await pushCloudBatch(key,b.body,b.count)
        p.processed+=b.count
        update()
      }
      p.phase='finalize'
      update(true)
      await finalizeCloudSync(key)
    }else {
      for await(const page of pullCloudPages(key)){
        let batch:StoreItem[]=[]
        async function flush(){
          const pending=batch;batch=[]
          const inserted=await storeBatch(pending)
          p.transferred+=inserted.length
          p.duplicates+=pending.length-inserted.length
          if(inserted.length)publish(inserted)
        }
        for(const source of page){
          p.processed++
          if(!isCloudHand(source)){p.skipped++;continue}
          let parsed:ParsedHand|null
          try{parsed=parseHand(source.raw_text)}catch{parsed=null}
          if(!parsed||parsed.key!==source.hand_id){p.skipped++;continue}
          const hand={...parsed,raw:source.raw_text,timestamp:source.played_at}
          batch.push({hand,meta:toMeta(hand)})
          if(batch.length>=96)await flush()
        }
        if(batch.length)await flush()
        update()
      }
    }
  }catch(error){
    p.error=error instanceof CloudError?error.kind:'storage'
  }finally{
    p.phase='done';p.busy=false
    update(true)
  }
}
