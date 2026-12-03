import type { Action, HandMeta, ParsedHand, Position } from '../src/types.js'
import { summarize, statKeys, type RateGrid } from '../src/stats/index.js'
import { getStore, type CloudStore, type MetaFilter } from './store.js'

export const EV_UNAVAILABLE = 'All-in EV is unavailable. HandLedger tracks actual net profit only; site EV Cashout is not solver or all-in EV.'
export const positions = ['UTG', 'UTG+1', 'UTG+2', 'MP', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB', '-'] as const

const statNames = {
  vpip: 'vpip', pfr: 'pfr', threeBet: 'three_bet', foldTo3Bet: 'fold_to_three_bet', coldCall: 'cold_call',
  rfi: 'rfi', cBetFlop: 'cbet_flop', foldToCBetFlop: 'fold_to_cbet_flop', wwsf: 'wwsf', wtsd: 'wtsd',
  wsd: 'wsd', aggression: 'aggression',
} as const
const toFinite = (value: number | null) => value === null || !Number.isFinite(value) ? null : value
const asStats = (stats: RateGrid) => ({
  ...Object.fromEntries(statKeys.map(key => [statNames[key], toFinite(stats[key].pct)])),
  samples: Object.fromEntries(statKeys.map(key => [statNames[key], { n: stats[key].n, hits: stats[key].hits }])),
})
const round = (value: number) => Math.round(value * 1e9) / 1e9
const boundedLimit = (value: number) => Number.isInteger(value) ? Math.min(50, Math.max(1,value)) : 20

function toOverall(s: ReturnType<typeof summarize>) {
  return {
    hands: s.hands, net_usd: s.net, net_bb: s.netBB, bb_per_100: toFinite(s.bb100), ev_bb_per_100: null,
    fees_usd: round(s.fees), fees_bb: round(s.feesBB), fee_bb_per_100: toFinite(s.feesBB100),
    rake_usd: round(s.rake), jackpot_and_other_fees_usd: round(s.jackpot),
    cash_drop_bonus_usd: round(s.cashDrop), cash_drop_bonus_bb: round(s.cashDropBB), cash_drop_estimated_hands: s.cashDropEstimated,
    cash_drop_unattributed_hands: s.cashDropUnknown, table_net_excluding_attributable_drop_usd: s.tableNet,
    table_net_excluding_attributable_drop_bb: s.tableNetBB, showdown_net_usd: s.showdown,
    showdown_net_bb: s.showdownBB, non_showdown_net_usd: s.nonShowdown, non_showdown_net_bb: s.nonShowdownBB,
    ...asStats(s.stats),
  }
}
const stakeName = (h:Pick<ParsedHand,'sb'|'bb'>) => '$'+h.sb.toFixed(2)+'/$'+h.bb.toFixed(2)

export function makeSnapshot(hands: readonly HandMeta[]) {
  const s = summarize(hands)
  const stakeGroups=new Map<string,HandMeta[]>()
  for (const h of hands) {
    const key=stakeName(h)
    const group=stakeGroups.get(key)
    if (group) group.push(h)
    else stakeGroups.set(key,[h])
  }
  const stakes=[...stakeGroups.entries()]
    .sort(([,a],[,b])=>a[0].bb-b[0].bb || a[0].sb-b[0].sb)
    .map(([stake,group])=>({stake,...toOverall(stakeGroups.size===1?s:summarize(group))}))
  return {
    snapshot_version: 1 as const,
    ev_available: false as const,
    ev_note: EV_UNAVAILABLE,
    overall: toOverall(s),
    positions: s.positions.map(p => ({
      position: p.position, hands: p.hands, net_usd: p.net, net_bb: p.netBB, bb_per_100: toFinite(p.bb100),
      ev_bb_per_100: null, ...asStats(p.stats),
    })),
    stakes,
  }
}
export type StatsSnapshot = ReturnType<typeof makeSnapshot>
export function isStatsSnapshot(x: unknown): x is StatsSnapshot {
  if (!x || typeof x !== 'object') return false
  const o = x as Partial<StatsSnapshot>
  return o.snapshot_version === 1 && o.ev_available === false && o.overall !== undefined &&
    typeof o.overall.hands === 'number' && Array.isArray(o.positions) && Array.isArray(o.stakes)
}
export type StatsFilter = Pick<MetaFilter, 'stakes' | 'from' | 'to'>
export interface SearchFilter extends StatsFilter {
  position?: Position; minLossBb?: number; minWinBb?: number; tag?: string; limit: number
}

/** Tool aliases describe tracker flags, not a guess from the hand's text. */
export const tags = [
  'vpip', 'pfr', 'saw_flop', 'showdown', 'three_bet_pot', 'faced_three_bet', 'rfi',
  'cold_call', 'cbet_flop', 'special', 'cash_drop', 'run_it_twice', 'ev_cashout',
] as const
type CloudTag = typeof tags[number]
const aliases : Readonly<Record<string, CloudTag>> = Object.freeze({
  '3_bet_pot': 'three_bet_pot', threebetpot: 'three_bet_pot', 'faced_3_bet': 'faced_three_bet',
  faced3bet: 'faced_three_bet', sawflop: 'saw_flop', rit: 'run_it_twice', ev: 'ev_cashout',
  reachedshowdown: 'showdown', cb: 'cbet_flop', coldcall: 'cold_call',
  cashdrop: 'cash_drop', evcashout: 'ev_cashout',
})
export function normalizeTag(value: string): CloudTag | undefined {
  const key = value.toLowerCase().trim().replace(/[^a-z\d]+/g, '_').replace(/^_+|_+$/g, '')
  if (tags.includes(key as CloudTag)) return key as CloudTag
  return Object.hasOwn(aliases,key) ? aliases[key] : undefined
}
const netBb = (h: Pick<HandMeta,'bb'|'heroNet'>) => round(h.bb > 0 ? h.heroNet / h.bb : 0)
function actionSummary(h: Omit<ParsedHand,'raw'>) {
  const decisions = new Set<Action['kind']>(['fold', 'check', 'call', 'bet', 'raise'])
  const rows = h.actions.filter(a => decisions.has(a.kind))
  const compact = rows.slice(0, 18).map(a => {
    const seat = a.player === h.hero ? 'Hero' : h.seats.find(s => s.name === a.player)?.position || 'Villain'
    const amount = a.kind === 'raise' ? a.to ?? a.amount : a.amount
    return [a.street, seat, a.kind, amount === undefined ? '' : '$' + amount].filter(Boolean).join(' ')
  })
  if (rows.length > compact.length) compact.push('… ' + (rows.length - compact.length) + ' more')
  return compact.join('; ')
}
const small = (h: Omit<ParsedHand,'raw'>) => ({
  hand_id: h.handId, hand_key: h.key, site: h.site, date: h.dateText || (h.timestamp > 0 ? new Date(h.timestamp).toISOString() : ''),
  position: h.position, stake: stakeName(h), hero_cards: h.heroCards,
  board: h.board, board2: h.board2, net_bb: netBb(h), actions: actionSummary(h),
})

export function createCloudTools(store: Pick<CloudStore,'readSnapshot'|'listMetas'|'searchHands'|'getHandsByIds'> = getStore()) {
  return {
    async getOverall(filter: StatsFilter) {
      const unfiltered = Object.values(filter).every(x=>x===undefined)
      // The store invalidates the cached snapshot in the same transaction that changes hands.
      if (unfiltered) {
        const snapshot = await store.readSnapshot()
        if (isStatsSnapshot(snapshot)) return { ...snapshot, source: 'cloud_snapshot' }
      }
      const hands = await store.listMetas(filter)
      return { ...makeSnapshot(hands), source: 'cloud_hands' }
    },
    async search(filter: SearchFilter) {
      const { minLossBb, minWinBb, tag: requestedTag, limit: inputLimit, ...common } = filter
      const limit = boundedLimit(inputLimit)
      const tag = requestedTag ? normalizeTag(requestedTag) : undefined
      if (requestedTag && !tag) throw new Error('Invalid tag.')
      const hands = await store.searchHands({
        ...common, limit, sort:'newest', minNetBb:minWinBb,
        maxNetBb:minLossBb === undefined ? undefined : -minLossBb,
        tags:tag === undefined ? undefined : [tag],
      })
      return { hands:hands.slice(0,limit).map(small), limit }
    },
    async detail(ids: string[]) {
      if (ids.length === 0 || ids.length > 10) throw new Error('Hand detail requires 1–10 IDs.')
      const all = await store.getHandsByIds([...new Set(ids.flatMap(id=>id.includes(':') ? [id] : ['GG:'+id,'ACR:'+id]))])
      const byKey = new Map(all.map(h=>[h.key,h]))
      const handKeys = new Set<string>(), missing:string[] = [], ambiguous:string[] = []
      for (const id of ids) {
        const matched = (id.includes(':') ? [id] : ['GG:'+id, 'ACR:'+id]).filter(k=>byKey.has(k))
        if (matched.length === 0) missing.push(id)
        else if (matched.length > 1) ambiguous.push(id)
        else handKeys.add(matched[0])
      }
      return {
        hands:[...handKeys].map(key=>{
          const { raw, ...parsed } = byKey.get(key)!
          return { hand_id: parsed.handId, hand_key: key, site: parsed.site, raw_text: raw, parsed }
        }),
        missing_hand_ids:missing, ambiguous_hand_ids:ambiguous,
      }
    },
    async biggestLeaks(inputLimit: number) {
      const limit = boundedLimit(inputLimit)
      const [stats,worst] = await Promise.all([
        this.getOverall({}),
        store.searchHands({maxNetBb:-Number.EPSILON,limit,sort:'biggestLoss'}),
      ])
      const positions = stats.positions.filter(x=>x.hands>0 && x.net_bb<0)
        .sort((a,b)=>a.net_bb-b.net_bb).slice(0,limit)
      return {
        positions, hands:worst.filter(h=>netBb(h)<0).slice(0,limit).map(small), limit,
        interpretation: 'These are review candidates ranked by realized net BB lost, not demonstrated leaks or EV errors. Position, sample size, rake and variance matter.',
      }
    },
  }
}
