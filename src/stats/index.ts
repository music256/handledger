import type { Action, HandFlags, HandMeta, ParsedHand, Position, ReviewFilter } from '../types.js'

export const statKeys = [
  'vpip', 'pfr', 'threeBet', 'foldTo3Bet', 'coldCall', 'rfi', 'cBetFlop',
  'foldToCBetFlop', 'wwsf', 'wtsd', 'wsd', 'aggression',
] as const
export type StatKey = typeof statKeys[number]
export const poolKeys = ['stealFold', 'foldToHero3Bet', 'foldToHeroCBet'] as const
export type PoolKey = typeof poolKeys[number]
export interface Rate { hits: number; n: number; pct: number | null }
export type RateGrid = Record<StatKey, Rate>
export type PoolGrid = Record<PoolKey, Rate>
export type LeakStatus = 'lowSample' | 'ok' | 'watch' | 'leak' | 'profitableExploit'
export type LeakMetric = 'rfi' | 'threeBet' | 'foldTo3Bet' | 'coldCall' | 'cBetFlop' | 'bbWinrate'
export interface LeakRow {
  id: string
  metric: LeakMetric
  position?: Position
  filter: ReviewFilter
  actual: number | null
  reference: number
  delta: number | null
  n: number
  status: LeakStatus
  interpretation: { th: string; en: string }
  benchmark: 'published' | 'illustrative'
  source?: string
}
export interface GraphPoint {
  id: string
  index: number
  timestamp: number
  net: number
  netBB: number
  sd: number
  sdBB: number
  nsd: number
  nsdBB: number
}
export interface PositionSummary {
  position: Position
  hands: number
  net: number
  netBB: number
  bb100: number | null
  stats: RateGrid
}
export interface DashboardStats {
  hands: number
  net: number
  netBB: number
  bb100: number | null
  fees: number
  feesBB: number
  feesBB100: number | null
  rake: number
  rakeBB: number
  jackpot: number
  jackpotBB: number
  cashDrop: number
  cashDropBB: number
  cashDropEstimated: number
  cashDropUnknown: number
  cashDropHands: number
  tableNet: number
  tableNetBB: number
  showdown: number
  showdownBB: number
  nonShowdown: number
  nonShowdownBB: number
  stats: RateGrid
  positions: PositionSummary[]
  pool: PoolGrid
  graph: GraphPoint[]
  leaks: LeakRow[]
}

const isRaise = (action: Action) => action.kind === 'raise' || action.kind === 'bet'
const isDecision = (action: Action) => isRaise(action) || ['fold', 'check', 'call'].includes(action.kind)
const isVoluntary = (action: Action) => isRaise(action) || action.kind === 'call'
const isPostflop = (action: Action) => action.street === 'FLOP' || action.street === 'TURN' || action.street === 'RIVER'
const stealPositions: readonly Position[] = ['CO', 'BTN', 'SB']

export function updateWinFlags(flags: HandFlags, heroNet: number) {
  flags.wwsf = flags.sawFlop && heroNet > 0
  flags.wsd = flags.reachedShowdown && heroNet > 0
}

export function analyze(hand: ParsedHand): HandFlags {
  const { hero, actions } = hand
  const flags: HandFlags = {
    vpip: false, pfr: false, sawFlop: false, threeBetPot: false, faced3Bet: false,
    reachedShowdown: hand.reachedShowdown,
    special: hand.cashDropAmount > 0 || hand.runItTwice || !!hand.board2.length || !!hand.board3?.length || hand.hasEvCashout,
    rfiOpp: false, rfi: false, threeBetOpp: false, threeBet: false,
    foldTo3BetOpp: false, foldTo3Bet: false, coldCallOpp: false, coldCall: false,
    cBetFlopOpp: false, cBetFlop: false, foldToCBetFlopOpp: false, foldToCBetFlop: false,
    aggressionHits: 0, aggressionN: 0, held6max: hand.seats.length === 6,
  }
  const went = new Set<string>()
  const liveBlind = new Set<string>()
  const emptySet = () => new Set<string>()
  const stealResponders = emptySet()
  const threeBetResponders = emptySet()
  const flopResponders = emptySet()
  const seenFlopDecision = emptySet()
  const allInPlayers = emptySet()
  const folded = emptySet()
  let raises = 0
  let firstAggressor: string | undefined
  let lastAggressor: string | undefined
  let heroDecision = false
  let anyVoluntary = false
  let heroSteal = false
  let heroThreeBet = false
  let preFlopEnded = false
  let heroOutBeforeFlop = false
  let flopAggressions = 0
  let firstFlopBetWasCBet = false
  let firstFlopBettor = ''
  let aggressionHits = 0
  let aggressionN = 0

  function addPool(key: PoolKey, action: Action) {
    if (action.kind === 'check') return
    flags[key + 'N'] = Number(flags[key + 'N'] ?? 0) + 1
    if (action.kind === 'fold') flags[key + 'Hits'] = Number(flags[key + 'Hits'] ?? 0) + 1
  }

  for (const action of actions) {
    const isHero = action.player === hero
    if (action.street === 'PREFLOP') {
      if (action.kind === 'post') {
        if (/\b(?:blind|straddle)\b/i.test(action.raw)) liveBlind.add(action.player)
        if (action.allIn) allInPlayers.add(action.player)
        continue
      }
      if (!isDecision(action) || !action.player) continue
      if (!isHero) {
        if (raises === 1 && heroSteal && !stealResponders.has(action.player)) {
          stealResponders.add(action.player)
          addPool('stealFold', action)
        }
        if (raises === 2 && heroThreeBet && went.has(action.player) && !threeBetResponders.has(action.player)) {
          threeBetResponders.add(action.player)
          addPool('foldToHero3Bet', action)
        }
      } else {
        if (!heroDecision && !anyVoluntary && hand.position !== 'BB') {
          flags.rfiOpp = true
          flags.rfi = isRaise(action)
        }
        // Count a 3-bet against an initial raise, including a squeeze over callers.
        // Skip a response where the only remaining opponent is already all-in
        // and Hero cannot put more chips in play (unless the log records a raise).
        const liveVillain = hand.seats.some(seat => seat.name !== hero && !folded.has(seat.name) && !allInPlayers.has(seat.name))
        if (raises === 1 && !flags.threeBetOpp && firstAggressor !== hero &&
            (liveVillain || isRaise(action))) {
          flags.threeBetOpp = true
          flags.threeBet = isRaise(action)
          heroThreeBet = !!flags.threeBet
        }
        if (raises === 2 && went.has(hero)) {
          flags.faced3Bet = true
          if (firstAggressor === hero && !flags.foldTo3BetOpp) {
            flags.foldTo3BetOpp = true
            flags.foldTo3Bet = action.kind === 'fold'
          }
        }
        // Cold calls have no previously committed live blind/straddle or voluntary money.
        if (raises >= 1 && !flags.coldCallOpp && !went.has(hero) && !liveBlind.has(hero) &&
            !['SB', 'BB'].includes(hand.position) && !heroDecision) {
          flags.coldCallOpp = true
          flags.coldCall = action.kind === 'call'
        }
        if (isVoluntary(action)) flags.vpip = true
        if (isRaise(action)) flags.pfr = true
        if (action.kind === 'fold') heroOutBeforeFlop = true
        heroDecision = true
      }
      if (action.kind === 'fold') folded.add(action.player)
      if (isVoluntary(action)) {
        went.add(action.player)
        anyVoluntary = true
      }
      if (isRaise(action)) {
        if (raises === 0) {
          firstAggressor = action.player
          heroSteal = isHero && !!flags.rfi && stealPositions.includes(hand.position)
        }
        lastAggressor = action.player
        raises++
      }
      if (action.allIn) allInPlayers.add(action.player)
      continue
    }

    if (!preFlopEnded) {
      preFlopEnded = true
      // A board can run after Hero folds. It is not a Hero flop in that case.
      flags.sawFlop = !heroOutBeforeFlop && (hand.board.length >= 3 || hand.streets.some(phase => phase.street === 'FLOP'))
    }
    if (!isDecision(action) || !action.player) continue
    if (isHero && isPostflop(action) && action.kind !== 'check') {
      aggressionN++
      if (isRaise(action)) aggressionHits++
    }
    if (action.street !== 'FLOP') continue

    if (action.player === lastAggressor && !seenFlopDecision.has(action.player) &&
        flopAggressions === 0 && !allInPlayers.has(action.player)) {
      if (isHero && flags.sawFlop) {
        flags.cBetFlopOpp = true
        flags.cBetFlop = action.kind === 'bet'
      }
      firstFlopBetWasCBet = action.kind === 'bet'
    }
    if (flopAggressions === 1 && firstFlopBetWasCBet && action.player !== firstFlopBettor &&
        !flopResponders.has(action.player) && action.kind !== 'check') {
      flopResponders.add(action.player)
      if (isHero) {
        flags.foldToCBetFlopOpp = true
        flags.foldToCBetFlop = action.kind === 'fold'
      } else if (firstFlopBettor === hero) {
        addPool('foldToHeroCBet', action)
      }
    }
    if (isRaise(action)) {
      if (flopAggressions === 0) firstFlopBettor = action.player
      flopAggressions++
    }
    seenFlopDecision.add(action.player)
  }
  if (!preFlopEnded) {
    flags.sawFlop = !heroOutBeforeFlop && (hand.board.length >= 3 || hand.streets.some(phase => phase.street === 'FLOP'))
  }
  flags.threeBetPot = raises >= 2
  updateWinFlags(flags, hand.heroNet)
  flags.wtsd = flags.sawFlop && hand.reachedShowdown
  flags.aggressionHits = aggressionHits
  flags.aggressionN = aggressionN
  return flags
}

const basis: Record<Exclude<StatKey, 'aggression'>, keyof HandFlags | null> = {
  vpip: null, pfr: null, threeBet: 'threeBetOpp', foldTo3Bet: 'foldTo3BetOpp', coldCall: 'coldCallOpp',
  rfi: 'rfiOpp', cBetFlop: 'cBetFlopOpp', foldToCBetFlop: 'foldToCBetFlopOpp',
  wwsf: 'sawFlop', wtsd: 'sawFlop', wsd: 'reachedShowdown',
}
const makeRate = (): Rate => ({ hits: 0, n: 0, pct: null })
const makeRates = <T extends string>(keys: readonly T[]) => Object.fromEntries(keys.map(k => [k, makeRate()])) as Record<T, Rate>
const mm = (amount: number | null | undefined) => typeof amount === 'number' && Number.isFinite(amount) ? amount : 0
function aggregate(grid: RateGrid, f: HandFlags) {
  for (const key of statKeys) {
    if (key === 'aggression') {
      grid[key].hits += mm(f.aggressionHits)
      grid[key].n += mm(f.aggressionN)
      continue
    }
    const prior = basis[key]
    if (prior !== null && !f[prior]) continue
    grid[key].n++
    if (f[key]) grid[key].hits++
  }
}
function finish(grid: Record<string, Rate>) {
  Object.values(grid).forEach(r => { r.pct = r.n ? r.hits * 100 / r.n : null })
}
export const positionOrder: readonly Position[] = ['UTG', 'UTG+1', 'UTG+2', 'MP', 'HJ', 'CO', 'BTN', 'SB', 'BB', '-']
export function displayPosition(position: Position): Position {
  return position === 'LJ' ? 'UTG' : position
}
const newPosition = (position: Position): PositionSummary => ({
  position, hands: 0, net: 0, netBB: 0, bb100: null, stats: makeRates(statKeys),
})
const bumpPosition = (position: PositionSummary, hand: HandMeta, bbNet: number) => {
  position.hands++
  position.net += hand.heroNet
  position.netBB += bbNet
  aggregate(position.stats, hand.flags)
}
const orderByKey = new Intl.Collator(undefined, { numeric: true })
const roundMoney = (n: number) => Math.round(n * 1e10) / 1e10
const rateBB100 = (bb: number, n: number) => n ? bb * 100 / n : null

export function summarize(hands: readonly HandMeta[]): DashboardStats {
  const stats = makeRates(statKeys)
  const pool = makeRates(poolKeys)
  const positionMap = new Map<Position, PositionSummary>()
  const ordered = [...hands].sort((a,b) => a.timestamp - b.timestamp || orderByKey.compare(a.key,b.key))
  const graph: GraphPoint[] = []
  let net = 0, netBB = 0, fees = 0, feesBB = 0, rake = 0, rakeBB = 0, jackpot = 0, jackpotBB = 0
  let cashDrop = 0, cashDropBB = 0, cashDropEstimated = 0, cashDropUnknown = 0, cashDropHands = 0
  let showdown = 0, showdownBB = 0, nonShowdown = 0, nonShowdownBB = 0
  const sixMax = [] as HandMeta[]
  for (const h of ordered) {
    const bb = (value: number) => h.bb > 0 ? value / h.bb : 0
    const bbNet = bb(h.heroNet)
    const normalizedPosition = displayPosition(h.position)
    if (!positionMap.has(normalizedPosition)) positionMap.set(normalizedPosition, newPosition(normalizedPosition))
    bumpPosition(positionMap.get(normalizedPosition)!, h, bbNet)
    aggregate(stats, h.flags)
    if (h.flags.held6max ?? (h.maxSeats === 6)) sixMax.push(h)
    for (const k of poolKeys) {
      pool[k].hits += Number(h.flags[k + 'Hits'] ?? 0)
      pool[k].n += Number(h.flags[k + 'N'] ?? 0)
    }
    net += h.heroNet
    netBB += bbNet
    fees += h.heroFeePaid
    feesBB += bb(h.heroFeePaid)
    rake += h.heroRakePaid
    rakeBB += bb(h.heroRakePaid)
    jackpot += h.heroJackpotPaid
    jackpotBB += bb(h.heroJackpotPaid)
    if (h.cashDropAmount > 0) {
      cashDropHands++
      if (h.cashDropAttributionUnknown || h.heroCashDropBonus == null || !Number.isFinite(h.heroCashDropBonus)) cashDropUnknown++
      else {
        cashDrop += h.heroCashDropBonus
        cashDropBB += bb(h.heroCashDropBonus)
        if (h.cashDropEstimated) cashDropEstimated++
      }
    }
    if (h.reachedShowdown) {
      showdown += h.heroNet
      showdownBB += bbNet
    } else {
      nonShowdown += h.heroNet
      nonShowdownBB += bbNet
    }
    graph.push({ id: h.handId, index: graph.length + 1, timestamp: h.timestamp, net: roundMoney(net), netBB: roundMoney(netBB),
      sd: roundMoney(showdown), sdBB: roundMoney(showdownBB), nsd: roundMoney(nonShowdown), nsdBB: roundMoney(nonShowdownBB) })
  }
  finish(stats)
  finish(pool)
  // Keep all six standard rows even if no hands matched for a particular seat.
  for (const pos of ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'] as const) {
    if (!positionMap.has(pos)) positionMap.set(pos, newPosition(pos))
  }
  const positions = Array.from(positionMap.values()).sort((a,b) => positionOrder.indexOf(a.position) - positionOrder.indexOf(b.position))
  for (const pos of positions) {
    finish(pos.stats)
    pos.net = roundMoney(pos.net)
    pos.netBB = roundMoney(pos.netBB)
    pos.bb100 = rateBB100(pos.netBB, pos.hands)
  }
  return {
    hands: hands.length, net: roundMoney(net), netBB: roundMoney(netBB), bb100: rateBB100(netBB, hands.length),
    fees, feesBB, feesBB100: rateBB100(feesBB, hands.length), rake, rakeBB, jackpot, jackpotBB, cashDrop, cashDropBB,
    cashDropEstimated, cashDropUnknown, cashDropHands, tableNet: roundMoney(net - cashDrop), tableNetBB: roundMoney(netBB - cashDropBB),
    showdown: roundMoney(showdown), showdownBB: roundMoney(showdownBB), nonShowdown: roundMoney(nonShowdown), nonShowdownBB: roundMoney(nonShowdownBB),
    stats, positions, pool, graph, leaks: buildLeaks(sixMax),
  }
}

const rfiBench = { UTG: 16, HJ: 20.4, CO: 24.9, BTN: 40.9, SB: 47.8 } as const
const rfiSource = 'https://upswingpoker.com/preflop-open-strategy-rfi-explained/'
const heuristic: Record<Exclude<LeakMetric,'rfi'>, number> = {
  threeBet: 8, foldTo3Bet: 58, coldCall: 5, cBetFlop: 60, bbWinrate: -35,
}

function buildLeaks(hands: readonly HandMeta[]): LeakRow[] {
  const out: LeakRow[] = []
  const counts = makeRates(statKeys)
  const byPos = new Map<Position, RateGrid>()
  const stealByPos = new Map<Position, { hits:number; n:number; netBB:number }>()
  let bbWinrate = 0
  let bbHands = 0
  for (const h of hands) {
    aggregate(counts, h.flags)
    const p = displayPosition(h.position)
    if (!byPos.has(p)) byPos.set(p, makeRates(statKeys))
    aggregate(byPos.get(p)!, h.flags)
    if (h.flags.rfi && stealPositions.includes(p)) {
      const s = stealByPos.get(p) ?? { hits:0, n:0, netBB:0 }
      s.hits += Number(h.flags.stealFoldHits ?? 0)
      s.n += Number(h.flags.stealFoldN ?? 0)
      s.netBB += h.bb > 0 ? h.heroNet / h.bb : 0
      stealByPos.set(p,s)
    }
    if (p === 'BB') {
      bbHands++
      if (h.bb > 0) bbWinrate += h.heroNet / h.bb
    }
  }
  finish(counts)
  byPos.forEach(finish)
  function row(metric: LeakMetric, position: Position | undefined, ref: number, source: string | undefined, data: Rate, key: string) {
    const delta = data.pct === null ? null : data.pct - ref
    const enough = data.n >= (metric === 'bbWinrate' ? 500 : 100)
    const tolerance = metric === 'bbWinrate' ? 20 : metric === 'cBetFlop' || metric === 'foldTo3Bet' ? 10 : 5
    let status: LeakStatus = 'lowSample'
    const steal = position ? stealByPos.get(position) : undefined
    if (enough && delta !== null) {
      if (metric === 'bbWinrate' ? delta >= -tolerance : Math.abs(delta) <= tolerance) status = 'ok'
      // A high fold rate plus realized profits in those exact pots justifies a
      // review flag, not a claim that the wider strategy causally increased EV.
      else if (metric === 'rfi' && position && stealPositions.includes(position) && delta > tolerance &&
        steal && steal.n >= 100 && steal.hits / steal.n >= .65 && steal.netBB > 0) status = 'profitableExploit'
      else if (Math.abs(delta) > 2 * tolerance && data.n >= (metric === 'bbWinrate' ? 1000 : 200)) status = 'leak'
      else status = 'watch'
    }
    const interpretation = insight(metric, status, data.n, delta, !!source)
    out.push({ id: position && metric === 'rfi' ? metric + ':' + position : metric, metric, position,
      filter: { key, position }, actual: data.pct, reference: ref, delta, n: data.n, status, interpretation,
      benchmark: source ? 'published' : 'illustrative', source })
  }
  for (const p of Object.keys(rfiBench) as (keyof typeof rfiBench)[]) {
    row('rfi', p, rfiBench[p], rfiSource, byPos.get(p)?.rfi ?? makeRate(), 'rfiOpp')
  }
  row('threeBet', undefined, heuristic.threeBet, undefined, counts.threeBet, 'threeBetOpp')
  row('foldTo3Bet', undefined, heuristic.foldTo3Bet, undefined, counts.foldTo3Bet, 'foldTo3BetOpp')
  row('coldCall', undefined, heuristic.coldCall, undefined, counts.coldCall, 'coldCallOpp')
  row('cBetFlop', undefined, heuristic.cBetFlop, undefined, counts.cBetFlop, 'cBetFlopOpp')
  const bbRate = rateBB100(bbWinrate, bbHands)
  row('bbWinrate', 'BB', heuristic.bbWinrate, undefined, { pct: bbRate === null ? null : roundMoney(bbRate), n:bbHands, hits:0 }, 'all')
  return out
}

function insight(metric: LeakMetric, status: LeakStatus, n: number, delta: number | null, published: boolean) {
  if (!n) return { th:'ยังไม่มีจังหวะชนิดนี้จากโต๊ะที่เล่นครบ 6 คน', en:'No matching opportunities from six-handed hands yet.' }
  if (status === 'lowSample') return { th:'ตัวอย่างยังน้อย ใช้เลือกแฮนมาทบทวนก่อนปรับกลยุทธ์', en:'Small sample. Review hands before changing strategy.' }
  if (status === 'profitableExploit') return { th:'พอตที่เปิดทำกำไรในตัวอย่างนี้และคู่แข่งหมอบบ่อย ยังไม่พิสูจน์ว่าเปิดกว้างขึ้นคุ้มกว่า', en:'Opens made money in this sample and opponents folded often. That does not prove opening wider improved EV.' }
  if (status === 'ok' && metric === 'bbWinrate') return { th:'วินเรต BB อยู่ที่หรือสูงกว่าเกณฑ์ทบทวน', en:'BB winrate is at or above the review threshold.' }
  if (status === 'ok') return { th:'ใกล้ค่าอ้างอิง แต่ยังควรเทียบตำแหน่ง สแต็ก และไซซ์ที่เล่นจริง', en:'Near the reference. Position, stacks and sizes still matter.' }
  if (metric === 'bbWinrate') return { th:'ตรวจพอตป้องกัน BB แยกตามตำแหน่งคู่แข่ง ค่าติดลบใน BB ไม่ใช่ความผิดพลาดเสมอไป', en:'Review BB defense by opener position. A negative BB winrate is not necessarily a leak.' }
  if (!published) {
    switch (metric) {
      case 'threeBet': return { th:'แยกตามตำแหน่งคนเปิดกับไซซ์เรสก่อน ดูว่า 3-Bet ส่วนใหญ่เกิดกับเรนจ์เปิดแบบไหน', en:'Break down 3-bets by opener position and size. Check which opening ranges drive the gap.' }
      case 'foldTo3Bet': return { th:'ย้อนดูจังหวะเปิดแล้วเจอ 3-Bet เทียบไซซ์และตำแหน่งคู่แข่งก่อนตัดสินว่าหมอบมากหรือน้อยไป', en:'Review openers facing 3-bets by size and position before deciding if you fold too much or too little.' }
      case 'coldCall': return { th:'แยกพอตที่เดิมมีคนคอลอยู่แล้วกับพอตที่ยังไม่มีคนคอล และดูตำแหน่งหลังฟลอป', en:'Separate single-caller spots from overcalls, and check whether you have postflop position.' }
      case 'cBetFlop': return { th:'แยกพอตสองคนกับหลายคน และดูบอร์ดก่อนปรับความถี่ C-Bet', en:'Separate heads-up and multiway pots, and check board textures before changing C-bet frequencies.' }
    }
  }
  return delta !== null && delta > 0
    ? { th:'เปิดบ่อยกว่าชาร์ตอ้างอิง ลองไล่มือขอบเรนจ์และอัตราหมอบของคนข้างหลัง', en:'Opens more often than the reference. Review fringe opens and folds from players behind you.' }
    : { th:'เปิดน้อยกว่าชาร์ตอ้างอิง ลองย้อนดูมือที่หมอบเมื่อทุกคนหมอบมาถึง', en:'Opens less often than the reference. Review hands folded to you that you passed on.' }
}

export function matchesLeak(hand: HandMeta, filter: ReviewFilter | string): boolean {
  if (typeof filter === 'string') {
    const [metric, position] = filter.split(':')
    filter = { key: ({ rfi:'rfiOpp', threeBet:'threeBetOpp', foldTo3Bet:'foldTo3BetOpp', coldCall:'coldCallOpp',
      cBetFlop:'cBetFlopOpp', bbWinrate:'all' } as Record<string,string>)[metric] ?? metric,
      position: (position as Position | undefined) ?? (metric === 'bbWinrate' ? 'BB' : undefined) }
  }
  const p = filter.position
  return !!(hand.flags.held6max ?? hand.maxSeats === 6) && (!p || displayPosition(hand.position) === displayPosition(p)) &&
    (filter.key === 'all' || !!hand.flags[filter.key])
}

export const SESSION_GAP_MS = 30 * 60 * 1000
/** Exact inclusive beginning of the last session; same-timestamp hands stay together. */
export function lastSessionStart(hands: ReadonlyArray<Pick<HandMeta, 'timestamp'>>): number | null {
  const sorted = hands.map(h => h.timestamp).filter(x => x > 0).sort((a,b) => b - a)
  if (sorted.length === 0) return null
  let start = sorted[0]
  for (let i = 1; i < sorted.length && start - sorted[i] <= SESSION_GAP_MS; i++) start = sorted[i]
  return start
}
