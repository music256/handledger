export type Site = 'GG' | 'ACR'
export type Street = 'PREFLOP' | 'FLOP' | 'TURN' | 'RIVER' | 'SHOWDOWN' | 'SUMMARY'
export type Position = 'BTN' | 'SB' | 'BB' | 'LJ' | 'HJ' | 'CO' | 'UTG' | 'UTG+1' | 'UTG+2' | 'MP' | '-'
export type Lang = 'th' | 'en'
export type Unit = 'usd' | 'bb'
export type ActionKind = 'post' | 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'return' | 'show' | 'collect' | 'ev' | 'other'
export interface Action { player: string; kind: ActionKind; street: Street; raw: string; amount?: number; to?: number; allIn?: boolean; cards?: string[] }
export interface StreetBlock { street: Street; run: number; cards: string[]; openingPot: number | null; actions: Action[] }
export interface Seat { number: number; name: string; stack: number; position: Position; cards?: string[]; result?: string }
export interface ParsedHand {
  key: string; site: Site; handId: string; timestamp: number; dateText: string; table: string; maxSeats: number; buttonSeat: number; sb: number; bb: number;
  hero: string; position: Position; heroCards: string[]; seats: Seat[]; actions: Action[]; streets: StreetBlock[];
  board: string[]; board2: string[]; board3?: string[]; board2Diff: number[]; raw: string;
  grossPot: number; rake: number; jackpotFee: number; totalFee: number; heroContrib: number; heroCollected: number; heroNet: number; heroFeePaid: number; heroRakePaid: number; heroJackpotPaid: number; cashDropAmount: number; heroCashDropBonus: number; cashDropEstimated: boolean; cashDropAttributionUnknown?: boolean;
  hasEvCashout: boolean; heroEvCashoutReceived: number; heroEvCashoutRiskPaid: number; runItTwice: boolean; reachedShowdown: boolean
}
export type HandMeta = Omit<ParsedHand,'raw'|'actions'|'streets'|'seats'> & { villains: {name:string;position:Position;cards:string[]}[]; flags: HandFlags }
export interface HandFlags { [key: string]: boolean | number | undefined; aggressionHits?:number; aggressionN?:number; vpip:boolean; pfr:boolean; sawFlop:boolean; threeBetPot:boolean; faced3Bet:boolean; reachedShowdown:boolean; special:boolean }
export interface ReviewFilter { key: string; position?: Position; label?: string }
export interface ImportProgress { busy:boolean; done:number; total:number; imported:number; duplicates:number; skipped:number; message?:string; failures?:number; fraction?:number }
