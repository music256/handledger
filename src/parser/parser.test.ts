import { describe, expect, it } from 'vitest'
import { decodeText, splitHands, parseHand } from './index'

const gg = (id: string, body: string) => `Poker Hand #${id}: Hold'em No Limit ($0.01/$0.02) - 2025/01/02 03:04:05
Table 'Example' 6-max Seat #4 is the button
Seat 1: Small Seat ($5 in chips)
Seat 2: Big Seat ($5 in chips)
Seat 4: Hero ($5 in chips)
${body}`
const ggStart = `Small Seat: posts small blind $0.01
Big Seat: posts big blind $0.02
*** HOLE CARDS ***
Dealt to Small Seat 
Dealt to Big Seat 
Dealt to Hero [Ac Kd]`
const acr = (id: string, body: string) => `Hand #${id} - Holdem (No Limit) - $0.01/$0.02 - 2025/01/02 03:04:05 UTC
Blitz Poker 6-max Seat #1 is the button
Seat 1: Rugby Rob ($5.00)
Seat 2: Martin Arce ($5.00)
Seat 3: Local Hero ($5.00)
${body}`
const acrStart = `Martin Arce posts the small blind $0.01
Local Hero posts the big blind $0.02
*** HOLE CARDS ***
Dealt to Local Hero [Qs Qh]`
const ggNormal = gg('HD100',`${ggStart}
Hero: raises $0.04 to $0.06
Small Seat: folds
Big Seat: calls $0.04
*** FLOP *** [2c 3d 4s]
Big Seat: checks
Hero: bets $0.10
Big Seat: folds
Uncalled bet ($0.10) returned to Hero
*** SHOWDOWN ***
Hero collected $0.11 from pot
*** SUMMARY ***
Total pot $0.13 | Rake $0.01 | Jackpot $0.01 | Bingo $0 | Fortune $0 | Tax $0
Board [2c 3d 4s]
Seat 4: Hero won ($0.11)`)
const acrNormal = acr('200',`${acrStart}
Rugby Rob raises $0.04 to $0.04
Martin Arce folds
Local Hero calls $0.02
*** FLOP *** [2c 3d 4s]
Main pot $0.09 | Rake $0.99
Local Hero checks
Rugby Rob bets $0.10
Local Hero raises $0.10 to $0.20
Rugby Rob calls $0.10
*** TURN *** [2c 3d 4s] [5s]
Main pot $0.49 | Rake $0.99
Local Hero checks
Rugby Rob checks
*** RIVER *** [2c 3d 4s 5s] [9c]
Local Hero checks
Rugby Rob checks
*** SHOW DOWN ***
Main pot $0.46 | Rake $0.03
Local Hero shows [Qs Qh]
Rugby Rob shows [Js Jh]
Local Hero collected $0.46 from main pot
*** SUMMARY ***
Total pot $0.46 | Rake $0.02 | JP Fee $0.01
Board [2c 3d 4s 5s 9c]
Seat 3: Local Hero showed [Qs Qh] and won $0.46`)

describe('GG accounting and display data', () => {
  it('tracks raises, street pots, returns, and gross reported pot', () => {
    const h = parseHand(ggNormal)!
    expect(h).toMatchObject({key:'GG:HD100',hero:'Hero',position:'BTN',heroCards:['Ac','Kd'],
      grossPot:.13,heroContrib:.06,heroCollected:.11,heroNet:.05,rake:.01,jackpotFee:.01,reachedShowdown:false})
    expect(h.streets.find(s=>s.street==='FLOP')?.openingPot).toBe(.13)
    expect(h.heroFeePaid).toBeCloseTo(.06/.13*.02)
    expect(h.heroJackpotPaid).toBeCloseTo(.06/.13*.01)
  })
  it('shows only known cards, reading one-card shows from summaries', () => {
    const raw = ggNormal.replace('Seat 4: Hero won ($0.11)', 'Seat 2: Big Seat showed [Ah] and lost')
    const h = parseHand(raw)!
    expect(h.seats.find(s=>s.name==='Big Seat')?.cards).toEqual(['Ah'])
    expect(h.seats.find(s=>s.name==='Small Seat')?.cards).toBeUndefined()
  })
  it('weights fees by the player-funded pot after a Cash Drop', () => {
    const raw = ggNormal.replace(ggStart, 'Cash Drop to Pot : total $0.20\n' + ggStart)
      .replace('Total pot $0.13', 'Total pot $0.33').replaceAll('$0.11', '$0.31')
    const h = parseHand(raw)!
    expect(h).toMatchObject({grossPot:.33, cashDropAmount:.20, heroContrib:.06})
    expect(h.heroRakePaid).toBeCloseTo(.01 * 6 / 13, 10)
    expect(h.heroJackpotPaid).toBeCloseTo(.01 * 6 / 13, 10)
    expect(h.heroFeePaid).toBeCloseTo(.02 * 6 / 13, 10)
  })
  it.each([['0.20', 0], ['0.23', .02]] as const)(
    'bounds the fee estimate when the reported gross pot is $%s', (pot, expectedFee) => {
      const raw = ggNormal.replace(ggStart, 'Cash Drop to Pot : total $0.20\n' + ggStart)
        .replace('Total pot $0.13', 'Total pot $' + pot)
      expect(parseHand(raw)?.heroFeePaid).toBe(expectedFee)
    },
  )
  it('adds all GG fees and preserves a split-run board plus all payouts', () => {
    const raw = gg('RC300',`Cash Drop to Pot : total $0.20
${ggStart}
Hero: raises $0.04 to $0.06
Small Seat: folds
Big Seat: calls $0.04
*** FIRST FLOP *** [2c 3d 4s]
*** FIRST TURN *** [2c 3d 4s] [5c]
*** FIRST RIVER *** [2c 3d 4s 5c] [6d]
*** SECOND TURN *** [2c 3d 4s] [8d]
*** SECOND RIVER *** [2c 3d 4s 8d] [9h]
*** FIRST SHOWDOWN ***
Big Seat: shows [Qc Qd]
Big Seat: shows [Qc Qd]
Hero collected $0.15 from pot
*** SECOND SHOWDOWN ***
Hero collected $0.13 from pot
*** SUMMARY ***
Total pot $0.33 | Rake $0.01 | Jackpot $0.01 | Bingo $0.01 | Fortune $0.01 | Tax $0.01
FIRST Board [2c 3d 4s 5c 6d]
SECOND Board [8d 9h]`)
    const h = parseHand(raw)!
    expect(h).toMatchObject({cashDropAmount:.2,heroCashDropBonus:.2,grossPot:.33,totalFee:.05,heroCollected:.28,
      board:['2c','3d','4s','5c','6d'],board2:['2c','3d','4s','8d','9h'],board2Diff:[3,4],
      cashDropEstimated:false,runItTwice:true,reachedShowdown:true})
    expect(h.actions.filter(a=>a.kind==='show')).toHaveLength(1)
    expect(h.streets.filter(s=>s.openingPot!==null).map(s=>s.openingPot)).toEqual(Array(5).fill(.33))
    const split = parseHand(raw.replace('Hero collected $0.13','Big Seat collected $0.13'))!
    expect(split.cashDropEstimated).toBe(true)
    expect(split.heroCashDropBonus).toBeCloseTo(.20*.15/.28)
  })
  it('identifies an unresolved Cash Drop separately from an ordinary loss', () => {
    const unresolved = ggNormal.replace('Small Seat: posts small blind', 'Cash Drop to Pot : total $0.20\nSmall Seat: posts small blind')
      .replace('Hero collected $0.11 from pot', '').replace('Seat 4: Hero won ($0.11)', '')
    expect(parseHand(unresolved)).toMatchObject({heroCashDropBonus:0,cashDropEstimated:false,cashDropAttributionUnknown:true})
    const loss = unresolved.replace('*** SUMMARY ***','Big Seat collected $0.31 from pot\n*** SUMMARY ***')
    expect(parseHand(loss)).toMatchObject({heroCashDropBonus:0,cashDropEstimated:false,cashDropAttributionUnknown:false})
  })
  it('uses active seats in heads-up rotation, not the max table capacity', () => {
    const raw = ggNormal.replace('Small Seat ($5 in chips)', 'Small Seat ($5 in chips) is sitting out')
      .replace('Dealt to Small Seat','')
    const h = parseHand(raw)!
    expect(h.seats.map(s=>[s.name,s.position])).toEqual([['Small Seat','-'],['Big Seat','BB'],['Hero','BTN']])
  })
  it('adds Cashout proceeds, removes Cashout Risk, and flags the event', () => {
    const raw = ggNormal.replace('*** SHOWDOWN ***',
      'Hero: Chooses to EV Cashout\nHero: Pays Cashout Risk ($0.02)\nHero: Receives Cashout ($0.08)\n*** SHOWDOWN ***')
    expect(parseHand(raw)).toMatchObject({
      hasEvCashout:true,heroEvCashoutRiskPaid:.02,heroEvCashoutReceived:.08,heroNet:.11,
    })
  })
})
describe('ACR accounting', () => {
  it('wraps a dead button past the highest occupied seat', () => {
    const raw = acrNormal.replace('Seat #1 is the button', 'Seat #6 is the button')
    const h = parseHand(raw)!
    expect(h.seats.map(s => [s.number, s.position])).toEqual([[1,'BTN'], [2,'SB'], [3,'BB']])
    expect(h.position).toBe('BB')
  })
  it('uses longest exact named prefix, ignores intermediate rake and reads after-fee pot', () => {
    const h = parseHand(acrNormal)!
    expect(h).toMatchObject({key:'ACR:200', hero:'Local Hero',heroCards:['Qs','Qh'],position:'BB',
      grossPot:.49,rake:.02,jackpotFee:.01,totalFee:.03,heroContrib:.24,heroCollected:.46,heroNet:.22,
      timestamp:Date.UTC(2025,0,2,3,4,5), reachedShowdown:true})
    expect(h.seats.find(s=>s.name==='Rugby Rob')).toMatchObject({position:'BTN',cards:['Js','Jh']})
    expect(h.actions.filter(a=>a.kind==='raise').map(a=>[a.player,a.amount,a.to]))
      .toEqual([['Rugby Rob',.04,.04],['Local Hero',.20,.20]])
    expect(h.actions.filter(a=>a.raw.startsWith('Main pot'))).toHaveLength(0)
    expect(h.heroFeePaid).toBeCloseTo(.24/.49*.03)
  })
  it('uses non-showdown summary wins without double-counting unmatched bets', () => {
    const raw = acr('202',`${acrStart}
Rugby Rob calls $0.02
Martin Arce folds
Local Hero raises $0.1 to $0.12
Rugby Rob folds
Uncalled bet ($0.1) returned to Local Hero
Local Hero does not show
*** SUMMARY ***
Total pot $0.05
Seat 3: Local Hero (big blind) did not show and won $0.05`)
    expect(parseHand(raw)).toMatchObject({heroContrib:.02,heroCollected:.05,heroNet:.03,reachedShowdown:false})
  })
  it('accounts for BB walk summary including its own blind without logging a return', () => {
    const raw = acr('203',`${acrStart}
Rugby Rob folds
Martin Arce folds
*** SUMMARY ***
Total pot $0.03
Seat 3: Local Hero did not show and won $0.03`)
    expect(parseHand(raw)).toMatchObject({heroContrib:.02,heroCollected:.03,heroNet:.01,reachedShowdown:false})
  })
})
describe('source text', () => {
  it('decodes UTF-8 BOM, UTF-16 (both byte orders) and preserves CRLF and raw spans', () => {
    const source = ggNormal.replaceAll('\n','\r\n') + '\r\n\r\n' + acrNormal.replaceAll('\n','\r\n')
    const encode = (le: boolean, bom: boolean) => {
      const codes = Array.from(source).flatMap(s => {
        const n=s.charCodeAt(0)
        return le ? [n&255,n>>8] : [n>>8,n&255]
      })
      return Uint8Array.from([...(bom ? (le ? [255,254] : [254,255]) : []),...codes])
    }
    expect(decodeText(encode(true,true))).toBe(source)
    expect(decodeText(encode(true,false))).toBe(source)
    expect(decodeText(encode(false,true))).toBe(source)
    expect(decodeText(encode(false,false))).toBe(source)
    const withBom = Uint8Array.from([239,187,191,...new TextEncoder().encode(source)])
    expect(decodeText(withBom)).toBe(source)
    const parts = [...splitHands(source)]
    expect(parts).toHaveLength(2)
    expect(parts.map(p=>parseHand(p)?.raw)).toEqual(parts)
    expect(parts.join('')).toBe(source)
  })
})
