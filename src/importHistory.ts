import type { Site } from './types'

export type ImportStake={site:Site;sb:number;bb:number}
export type FileImportEntry={
 name:string
 uploadedAt:number
 stakes:ImportStake[]
 imported:number
 duplicates:number
}

export const IMPORT_HISTORY_KEY='handledger-import-history-v1'

export function readImportHistory(storage?:Pick<Storage,'getItem'>):FileImportEntry[]{
 try{
  const rows:unknown=JSON.parse((storage??globalThis.localStorage).getItem(IMPORT_HISTORY_KEY)??'[]')
  if(!Array.isArray(rows))return []
  return rows.filter((row):row is FileImportEntry=>row!=null&&typeof row.name==='string'
   &&Number.isFinite(new Date(row.uploadedAt).getTime()) && typeof row.uploadedAt==='number'&&Number.isFinite(row.imported)&&Number.isFinite(row.duplicates)
   &&Array.isArray(row.stakes)&&row.stakes.every((s:ImportStake)=>s!=null
    &&(s.site==='GG'||s.site==='ACR')&&Number.isFinite(s.sb)&&Number.isFinite(s.bb)))
 }catch{return []}
}
