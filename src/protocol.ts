import type { HandMeta, ImportProgress, ParsedHand } from './types'
import type { FileImportEntry } from './importHistory'
import type { CloudOperation, CloudProgress } from './cloud/transfer'
export type Order={type:'cloud';operation:CloudOperation;ownerKey:string;total:number}|{type:'boot'}|{type:'import';files?:File[];text?:string}|{type:'get';key:string;id:number}|{type:'clear'}
export type Answer={type:'cloud-progress';progress:CloudProgress}|{type:'meta';rows:HandMeta[]}|{type:'ready'}|{type:'progress';progress:ImportProgress}|{type:'file-imported';entry:FileImportEntry}|{type:'detail';id:number;hand?:ParsedHand;error?:string}|{type:'cleared'}|{type:'error';message:string}
