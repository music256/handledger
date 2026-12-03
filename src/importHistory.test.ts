import { expect, it } from 'vitest'
import { IMPORT_HISTORY_KEY, readImportHistory } from './importHistory'

it('loads valid local file receipts, including duplicate-only batches and multiple sites',()=>{
 const entry={name:'mixed.zip',uploadedAt:1700000000000,imported:0,duplicates:12,
  stakes:[{site:'GG',sb:.01,bb:.02},{site:'ACR',sb:.02,bb:.05}]}
 expect(readImportHistory({getItem:key=>key===IMPORT_HISTORY_KEY?JSON.stringify([null,entry]):null})).toEqual([entry])
})

it('loads an empty history when browser storage is unavailable or corrupt',()=>{
 expect(readImportHistory({getItem:()=>{throw new Error('Storage unavailable')}})).toEqual([])
 expect(readImportHistory({getItem:()=>'{'})).toEqual([])
 expect(readImportHistory({getItem:()=>null})).toEqual([])
})
