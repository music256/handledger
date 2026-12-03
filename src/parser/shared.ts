import type { Action, ParsedHand, Position, Seat, Site, Street, StreetBlock } from '../types.js'

const AMOUNT = '\\$?([0-9][0-9,]*(?:\\.[0-9]+)?)'
const seatsRe = /^Seat\s+(\d+):\s+(.+?)\s+\(\$?([\d,.]+)(?: in chips)?\)(.*)$/i
const headerTime = /(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\s+(UTC|GMT))?/i
const postsRe = new RegExp('^posts (?:the )?(small blind|big blind|small & big blinds|ante|straddle|dead (?:small )?blind)\\s+' + AMOUNT, 'i')
const raiseRe = new RegExp('^raises\\s+' + AMOUNT + '\\s+to\\s+' + AMOUNT, 'i')
const investRe = new RegExp('^(calls|bets)\\s+' + AMOUNT, 'i')
const collectedRe = new RegExp('^collected\\s+' + AMOUNT + '\\s+from\\b.*\\bpot\\b', 'i')
const summaryWinRe = new RegExp('\\bwon\\s*\\(?\\s*' + AMOUNT, 'ig')
const streetRe = /^\*\*\*\s*(?:(FIRST|SECOND|THIRD)\s+)?(HOLE CARDS|PRE[- ]?FLOP|FLOP|TURN|RIVER|SHOW\s?DOWN|SUMMARY)\s*\*\*\*/i
const returnedRe = new RegExp('^Uncalled bet\\s*\\(\\s*' + AMOUNT + '\\)\\s+returned to\\s+(.+)$', 'i')
const dropRe = new RegExp('^Cash Drop to Pot\\s*:\\s*total\\s+' + AMOUNT, 'i')
const evRe = new RegExp('^(Receives Cashout|Pays Cashout Risk)\\s*\\(\\s*' + AMOUNT, 'i')
const stakeRe = /\$([\d,.]+)\s*\/\s*\$([\d,.]+)/

const positionLabels: Record<number, Position[]> = {
  2: ['BTN','BB'],
  3: ['BTN','SB','BB'],
  4: ['BTN','SB','BB','CO'],
  5: ['BTN','SB','BB','HJ','CO'],
  6: ['BTN','SB','BB','LJ','HJ','CO'],
  7: ['BTN','SB','BB','UTG','LJ','HJ','CO'],
  8: ['BTN','SB','BB','UTG','UTG+1','LJ','HJ','CO'],
  9: ['BTN','SB','BB','UTG','UTG+1','UTG+2','LJ','HJ','CO'],
}
const nd = (s: string | undefined) => (s ? Number(s.replaceAll(',', '')) : 0)
const minor = (s: string | undefined) => Math.round(nd(s) * 100)
const usd = (n: number) => n / 100
function time(text: string): {timestamp:number; dateText:string} {
  const m = headerTime.exec(text)
  if (!m) return {dateText:'',timestamp:0}
  const parts = m.slice(1,7).map(Number)
  const [year, month, day, hour, minute, second] = parts
  const timestamp = m[7]
    ? Date.UTC(year,month-1,day,hour,minute,second)
    : new Date(year,month-1,day,hour,minute,second).getTime()
  return { timestamp: Number.isFinite(timestamp) ? timestamp : 0, dateText: m[0] }
}

function parseCards(text: string | undefined) {
  return (text ?? '').trim().split(/\s+/).flatMap(c => {
    const m = /^(10|[2-9TJQKA])([cdhs])$/i.exec(c)
    return m ? [(m[1] === '10' ? 'T' : m[1].toUpperCase()) + m[2].toLowerCase()] : []
  })
}
function allBoardCards(line: string) {
  return [...line.matchAll(/\[([^\]]*)\]/g)].flatMap(m => parseCards(m[1])).slice(0,5)
}
function namedValue(line: string, label: string) {
  const m = new RegExp('(?:^|\\|)\\s*' + label + '\\s+' + AMOUNT, 'i').exec(line)
  return minor(m?.[1])
}
function sum(map: Map<string, number>) { return [...map.values()].reduce((n,v) => n + v, 0) }
function add(map: Map<string, number>, key: string, amount: number) {
  map.set(key, (map.get(key) ?? 0) + amount)
}
function applyPositions(seats: Seat[], buttonSeat: number, inactive: Set<string>, dealt: Set<string>, site: Site) {
  // GG emits Dealt to lines even for concealed players. ACR normally only emits Hero's Dealt to line.
  const byDealt = site === 'GG' && dealt.size >= 2
  const active = seats.filter(s => !inactive.has(s.name) && (!byDealt || dealt.has(s.name)))
    .sort((a,b) => a.number - b.number)
  const label = positionLabels[active.length]
  if (!label) return
  const start = Math.max(0, active.findIndex(s => s.number >= buttonSeat))
  active.forEach((_, i) => { active[(i + start) % active.length].position = label[i] })
}
function mergeBoard(main: string[], second: string[], summary: string[], shared: string[]) {
  if (second.length >= 5) return second
  if (summary.length >= 5) return summary
  if (second.length > summary.length) return second
  if (summary.length && shared.length + summary.length === 5) return [...shared, ...summary]
  // WPN/GG split-run summary uses suffix-only cards when earlier streets are shared.
  if (summary.length > 0 && summary.length < 3 && main.length === 5) {
    return [...main.slice(0, 5 - summary.length), ...summary]
  }
  return summary.length ? summary : second
}

export function parseCashHand(raw: string, site: Site, handId: string): ParsedHand | null {
  const lines = raw.split(/\r\n|\n|\r/)
  const header = lines[0] ?? ''
  const stake = stakeRe.exec(header)
  if (!stake) return null
  const sb = nd(stake[1]), bb = nd(stake[2])
  if (!(bb > 0)) return null
  const seats: Seat[] = []
  const bySeat = new Map<number, Seat>()
  const inactive = new Set<string>()
  let table = '', maxSeats = 0, buttonSeat = 0
  for (let i=1; i<lines.length; i++) {
    const l = lines[i].trim()
    if (l.startsWith('***')) break
    const tableMatch = /^(.*?)\s+(\d+)\s*-?\s*max\s+(?:Seat\s*#?(\d+)\s+is the button)/i.exec(l)
    if (tableMatch) {
      table = tableMatch[1].replace(/^Table\s+/i,'').replace(/^['"]|['"]$/g,'')
      maxSeats = Number(tableMatch[2])
      buttonSeat = Number(tableMatch[3])
    }
    const m = seatsRe.exec(l)
    if (!m) continue
    const seat: Seat = { number:Number(m[1]), name:m[2], stack:nd(m[3]), position:'-' }
    seats.push(seat)
    bySeat.set(seat.number, seat)
    if (/sitting out|sit out/i.test(m[4])) inactive.add(seat.name)
  }
  const names = seats.map(s => s.name).sort((a,b) => b.length - a.length)
  if (!seats.length) return null
  const byName = new Map(seats.map(s => [s.name,s]))
  // Hero and deal metadata are identified before processing any monetary action.
  let hero = site === 'GG' ? 'Hero' : ''
  let heroCards: string[] = []
  const dealt = new Set<string>()
  for (const rawLine of lines) {
    const m = /^Dealt to (.+?)(?:\s+\[([^\]]*)\])?\s*$/i.exec(rawLine.trim())
    if (!m) continue
    const player = m[1].trim()
    const cards = parseCards(m[2])
    if (byName.has(player)) dealt.add(player)
    if (cards.length && (site === 'GG' ? player === 'Hero' : !hero)) {
      hero = player
      heroCards = cards.slice(0,2)
    }
  }
  if (!hero || !byName.has(hero)) return null

  const actions: Action[] = [], streets: StreetBlock[] = []
  const total = new Map<string, number>(), live = new Map<string, number>()
  const collected = new Map<string, number>(), summaryWins = new Map<string, number>()
  const folded = new Set<string>()
  let fees = 0, rake = 0, jackpot = 0, reportedPot: number | undefined, drop = 0
  let heroReceived = 0, heroRisk = 0, hasEvCashout = false
  let runItTwice = false, showdownMarker = false
  let block: StreetBlock | undefined
  const boards: string[][] = [[],[],[]]
  const summaryBoards: string[][] = [[],[],[]]
  let sharedBoard: string[] = []
  const openingLedger = () => usd(sum(total) + drop)
  const makeBlock = (street: Street, run: number, cards: string[]) => {
    block = {street,run,cards,openingPot:street === 'FLOP' || street === 'TURN' || street === 'RIVER' ? openingLedger() : null,actions:[]}
    streets.push(block)
  }
  const ensure = () => {
    if (block === undefined) makeBlock('PREFLOP',1,[])
    return block as StreetBlock
  }
  const record = (player: string, kind: Action['kind'], rawLine: string, detail: Partial<Action> = {}) => {
    const target = ensure()
    const action: Action = {player,kind,street:target.street,raw:rawLine,...detail}
    target.actions.push(action)
    actions.push(action)
  }
  const shown = (player: string, cards: string[]) => {
    const s = byName.get(player)
    if (s && cards.length > (s.cards?.length ?? 0)) s.cards = cards.slice(0,2)
  }
  for (let i=1;i<lines.length;i++) {
    const rawLine = lines[i]
    const l = rawLine.trim()
    if (!l) continue
    const streetMatch = streetRe.exec(l)
    if (streetMatch) {
      const run = streetMatch[1] ? ({FIRST:1,SECOND:2,THIRD:3}[streetMatch[1].toUpperCase()] ?? 1) : 1
      const kind = streetMatch[2].toUpperCase().replace(/[- ]/g,'')
      const street: Street = kind === 'HOLECARDS' ? 'PREFLOP' : kind as Street
      const cards = allBoardCards(l)
      if (streetMatch[1]) runItTwice = true
      if (street === 'SHOWDOWN') showdownMarker = true
      if (street === 'FLOP' || street === 'TURN' || street === 'RIVER') {
        live.clear()
        if (cards.length > 0) {
          const expected = street === 'FLOP' ? 3 : street === 'TURN' ? 4 : 5
          const prior = boards[run-1].length ? boards[run-1] : sharedBoard
          const combined = cards.length === 1 && prior.length === expected - 1 ? [...prior, ...cards] : cards
          if (combined.length >= boards[run-1].length) boards[run-1] = combined
          if (!streetMatch[1] && run === 1 && !runItTwice) sharedBoard = combined
        }
      }
      // Blind posts and the HOLE CARDS marker refer to the same preflop street.
      if (street !== 'PREFLOP' || block?.street !== 'PREFLOP') makeBlock(street,run,cards)
      continue
    }

    if (block?.street === 'SUMMARY') {
      if (/^Total pot\s/i.test(l)) {
        reportedPot = namedValue(l,'Total pot')
        rake = namedValue(l,'Rake')
        jackpot = site === 'ACR' ? namedValue(l,'JP Fee') :
          ['Jackpot','Bingo','Fortune','Tax'].reduce((v,name) => v + namedValue(l,name), 0)
        fees = rake + jackpot
      } else {
        const board = /^(?:(FIRST|SECOND|THIRD)\s+)?Board\s+\[([^\]]+)\]/i.exec(l)
        if (board) {
          const idx = ({FIRST:0,SECOND:1,THIRD:2}[board[1]?.toUpperCase()] ?? 0)
          summaryBoards[idx] = parseCards(board[2]).slice(0,5)
          if (idx > 0) runItTwice = true
        }
        if (/hand was run (?:two|three) times/i.test(l)) runItTwice = true
        const m = /^Seat\s+(\d+):\s+(.+)$/i.exec(l)
        if (m) {
          const seat = bySeat.get(Number(m[1]))
          if (!seat) continue
          // Start with the exact seated player's name (including spaces).
          const result = m[2].startsWith(seat.name) ? m[2].slice(seat.name.length).trim() : m[2]
          seat.result = result
          const cards = /\b(?:showed|shows|mucked)\s+\[([^\]]+)\]/i.exec(result)
          if (cards) shown(seat.name,parseCards(cards[1]))
          let payout = 0
          for (const w of result.matchAll(summaryWinRe)) payout += minor(w[1])
          if (payout > 0) summaryWins.set(seat.name,payout)
        }
      }
      continue
    }
    if (/^(?:Main|Side) pot\b/i.test(l)) continue  // WPN intermediate pot previews are never actions.
    if (/^Dealt to\b/i.test(l)) continue
    const dropMatch = dropRe.exec(l)
    if (dropMatch) {
      drop = minor(dropMatch[1])
      record('', 'other',rawLine,{amount:usd(drop)})
      continue
    }
    const returned = returnedRe.exec(l)
    if (returned) {
      const player = returned[2].trim(), amount = minor(returned[1])
      add(total,player,-amount); add(live,player,-amount)
      record(player,'return',rawLine,{amount:usd(amount)})
      continue
    }

    let player = '', body = ''
    if (site === 'GG') {
      // Most GG actions use colon, while pot collections do not.
      const prefix = names.find(n => l.startsWith(n + ':') || l.startsWith(n + ' collected '))
      if (prefix) { player = prefix; body = l.slice(prefix.length).replace(/^:/,'').trimStart() }
    } else {
      const prefix = names.find(n => l.startsWith(n + ' '))
      if (prefix) { player = prefix; body = l.slice(prefix.length + 1).trimStart() }
    }
    if (!player) continue
    if (/^(?:is sitting out|sits out)/i.test(body)) {
      inactive.add(player)
      continue
    }

    const collect = collectedRe.exec(body)
    if (collect) {
      const amount = minor(collect[1])
      // ACR uses summary as the sole payout source for folds and walks.
      if (site === 'GG' || block?.street === 'SHOWDOWN') add(collected,player,amount)
      record(player,'collect',rawLine,{amount:usd(amount)})
      continue
    }
    const post = postsRe.exec(body)
    if (post) {
      const amount = minor(post[2]), type = post[1].toLowerCase()
      add(total,player,amount)
      // Antes/dead blinds are already in the pot but do not reduce a raise-to amount.
      if (!/^(ante|dead)/.test(type)) add(live,player,type === 'small & big blinds' ? Math.round(bb*100) : amount)
      record(player,'post',rawLine,{amount:usd(amount),allIn:/\ball-in\b/i.test(body)})
      continue
    }
    const raise = raiseRe.exec(body)
    if (raise) {
      const to = minor(raise[2]), amount = Math.max(0,to - (live.get(player) ?? 0))
      add(total,player,amount); live.set(player,to)
      record(player,'raise',rawLine,{amount:usd(amount),to:usd(to),allIn:/\ball-in\b/i.test(body)})
      continue
    }
    const invest = investRe.exec(body)
    if (invest) {
      const amount = minor(invest[2])
      add(total,player,amount); add(live,player,amount)
      record(player,invest[1].toLowerCase() === 'calls' ? 'call' : 'bet',rawLine,{amount:usd(amount),allIn:/\ball-in\b/i.test(body)})
      continue
    }
    if (/^folds\b/i.test(body)) {
      folded.add(player)
      record(player,'fold',rawLine)
      continue
    }
    if (/^checks\b/i.test(body)) {
      record(player,'check',rawLine)
      continue
    }
    const show = /^shows\s+\[([^\]]+)\]/i.exec(body)
    if (show) {
      const cards = parseCards(show[1]).slice(0,2)
      const prior = byName.get(player)?.cards
      if (prior && prior.length === cards.length && cards.every(c => prior.includes(c))) continue
      shown(player,cards)
      record(player,'show',rawLine,{cards})
      continue
    }
    const ev = evRe.exec(body)
    if (ev || /^Chooses to EV Cashout/i.test(body)) {
      const amount = minor(ev?.[2])
      hasEvCashout = true
      if (player === hero) {
        if (ev?.[1].toLowerCase().startsWith('receives')) heroReceived += amount
        else if (ev) heroRisk += amount
      }
      record(player,'ev',rawLine,ev ? {amount:usd(amount)} : {})
    }
  }
  // An incomplete/malformed block is skipped instead of corrupting ledger aggregates.
  if (reportedPot === undefined) return null
  if (summaryBoards[0].length > boards[0].length) boards[0] = summaryBoards[0]
  if (runItTwice) {
    boards[1] = mergeBoard(boards[0],boards[1],summaryBoards[1],sharedBoard)
    boards[2] = mergeBoard(boards[0],boards[2],summaryBoards[2],sharedBoard)
  }

  applyPositions(seats,buttonSeat,inactive,dealt,site)
  const heroSeat = byName.get(hero)
  if (heroCards.length) heroSeat!.cards = heroCards
  const payouts = site === 'ACR' ? new Map([...summaryWins, ...collected]) : collected
  const heroCollected = payouts.get(hero) ?? 0
  const heroContrib = total.get(hero) ?? 0
  const grossPot = site === 'ACR' ? reportedPot + fees : reportedPot
  const playerPot = Math.max(0, grossPot - drop)
  const contributionWeight = playerPot > 0 ? Math.min(1, heroContrib / playerPot) : 0

  const occupied = seats.filter(s => s.position !== '-' || s.name === hero || total.has(s.name))
  const stillIn = occupied.filter(s => !folded.has(s.name))
  // GG prints SHOWDOWN on many fold-to-bet hands; two players must remain eligible.
  // On all-in hands show lines often occur earlier than the SHOWDOWN marker.
  const reachedShowdown = !folded.has(hero) && stillIn.length > 1 &&
    (showdownMarker || (boards[0].length === 5 && stillIn.some(s => s.name !== hero && (s.cards?.length ?? 0) > 0)))

  const dropPayouts = payouts.size ? payouts : summaryWins
  const payoutTotal = sum(dropPayouts), dropCollected = dropPayouts.get(hero) ?? 0
  const dropUnknown = drop > 0 && (payoutTotal === 0 || (hasEvCashout && heroReceived > 0))
  const dropFraction = payoutTotal > 0 ? dropCollected / payoutTotal : 0
  const heroCashDropBonus = drop > 0 && !dropUnknown ? usd(drop * dropFraction) : 0

  return {
    key:site+':'+handId, site, handId, ...time(header), table, maxSeats:maxSeats || seats.length,buttonSeat,sb,bb,
    hero,position:heroSeat?.position ?? '-',heroCards,seats,actions,streets,raw,
    board:boards[0],board2:boards[1],board3:boards[2],board2Diff:boards[1].flatMap((c,i) => c !== boards[0][i] ? [i] : []),
    grossPot:usd(grossPot),rake:usd(rake),jackpotFee:usd(jackpot),totalFee:usd(fees),
    heroContrib:usd(heroContrib),heroCollected:usd(heroCollected),heroNet:usd(heroCollected+heroReceived-heroRisk-heroContrib),
    heroFeePaid:usd(fees*contributionWeight),heroRakePaid:usd(rake*contributionWeight),heroJackpotPaid:usd(jackpot*contributionWeight),
    cashDropAmount:usd(drop),heroCashDropBonus,cashDropEstimated:drop > 0 && !dropUnknown && dropFraction > 0 && dropFraction < 1,cashDropAttributionUnknown:dropUnknown,
    hasEvCashout,heroEvCashoutReceived:usd(heroReceived),heroEvCashoutRiskPaid:usd(heroRisk),runItTwice,reachedShowdown,
  }
}
