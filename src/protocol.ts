import type { HandMeta, ImportProgress, ParsedHand } from './types'
export type Order={type:'boot'}|{type:'import';files?:File[];text?:string}|{type:'get';key:string;id:number}|{type:'clear'}
export type Answer={type:'meta';rows:HandMeta[]}|{type:'ready'}|{type:'progress';progress:ImportProgress}|{type:'detail';id:number;hand?:ParsedHand;error?:string}|{type:'cleared'}|{type:'error';message:string}
