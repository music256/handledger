import { describe, expect, it } from 'vitest'
import type { Action, HandMeta, ParsedHand, Position, Street } from '../types'
import { analyze, lastSessionStart, matchesLeak, summarize } from './index'

const a = (player: string, kind: Action['kind'], street: Street = 'PREFLOP', allIn = false): Action =>
  ({ player, kind, street, raw: kind === 'post' ? player + ' posts big blind \$0.02' : '', allIn })
const seats = ['Hero', 'V', 'W', 'X', 'Y', 'Z'].map((name, i) => ({
  number: i + 1, name, stack: 2, position: (['BTN','BB','UTG','CO','HJ','SB'] as Position[])[i],
}))
function make(actions: Action[], overrides: Partial<ParsedHand> = {}): ParsedHand {
  return {
    key: 'GG:TEST', site:'GG', handId:'TEST', timestamp:1, dateText:'', table:'', maxSeats:6, buttonSeat:1,
    sb:.01, bb:.02, hero:'Hero', position:'BTN', heroCards:['As','Ks'], seats, actions, streets:[],
    board:actions.some(x => x.street === 'FLOP') ? ['2c','3d','4h'] : [], board2:[], board2Diff:[], raw:'',
    grossPot:1, rake:.04, jackpotFee:.01, totalFee:.05, heroContrib:.5, heroCollected:0, heroNet:-.5,
    heroFeePaid:.025, heroRakePaid:.02, heroJackpotPaid:.005, cashDropAmount:0, heroCashDropBonus:0,
    cashDropEstimated:false, hasEvCashout:false, heroEvCashoutReceived:0, heroEvCashoutRiskPaid:0, runItTwice:false, reachedShowdown:false,
    ...overrides,
  }
}
function meta(h: ParsedHand): HandMeta {return {...h, villains:[], flags:analyze(h)}}

describe('opportunity counters', () => {
  it('counts forced blinds and a BB check as neither VPIP nor PFR nor RFI', () => {
    const h = make([a('Hero','post'),a('V','call'),a('Hero','check'),a('Hero','check','FLOP')],
      {position:'BB'})
    expect(analyze(h)).toMatchObject({vpip:false,pfr:false,rfiOpp:false,sawFlop:true})
  })
  it('distinguishes raise first in, isolation raising, and a missed opening', () => {
    expect(analyze(make([a('V','fold'), a('Hero','raise')]))).toMatchObject({vpip:true,pfr:true,rfiOpp:true,rfi:true,threeBetOpp:false})
    expect(analyze(make([a('V','call'), a('Hero','raise')]))).toMatchObject({pfr:true,rfiOpp:false,threeBetOpp:false})
    expect(analyze(make([a('V','fold'), a('Hero','fold')]))).toMatchObject({rfiOpp:true,rfi:false})
  })
  it('includes a squeeze over an opener and caller as one 3-bet opportunity', () => {
    expect(analyze(make([a('V','raise'),a('W','call'),a('Hero','raise'),a('V','fold'),a('W','call')]))).toMatchObject({
      threeBetOpp:true,threeBet:true,threeBetPot:true,foldToHero3BetHits:1,foldToHero3BetN:2,coldCallOpp:true,coldCall:false,
    })
  })
  it('counts only the opener and prior caller responding to a squeeze', () => {
    const hand = make([
      a('V','post'), a('W','raise'), a('Y','call'), a('Hero','raise'),
      a('Z','fold'), a('V','fold'), a('W','call'), a('Y','fold'),
    ])
    expect(summarize([meta(hand)]).pool.foldToHero3Bet).toEqual({hits:1, n:2, pct:50})
  })
  it('excludes BB defense from Cold Call, but tracks later cold calls versus an existing 3-bet', () => {
    expect(analyze(make([a('Hero','post'),a('V','raise'),a('Hero','call')],{position:'BB'}))).toMatchObject({
      vpip:true,coldCallOpp:false,threeBetOpp:true,threeBet:false,
    })
    expect(analyze(make([a('V','raise'),a('W','raise'),a('Hero','call')]))).toMatchObject({
      faced3Bet:false,threeBetOpp:false,foldTo3BetOpp:false,coldCallOpp:true,coldCall:true,
    })
  })
  it('sets faced3Bet for a squeezed caller and excludes a blind folding cold', () => {
    expect(analyze(make([a('V','raise'), a('Hero','call'), a('W','raise'), a('Hero','fold')]))).toMatchObject({
      faced3Bet:true, foldTo3BetOpp:false,
    })
    expect(analyze(make([a('Hero','post'), a('V','raise'), a('W','raise'), a('Hero','fold')], {position:'BB'}))).toMatchObject({
      faced3Bet:false, threeBetPot:true,
    })
  })
  it('only counts folds to an actual direct 3-bet response as opener', () => {
    expect(analyze(make([a('Hero','raise'),a('V','raise'),a('Hero','fold')]))).toMatchObject({faced3Bet:true,foldTo3BetOpp:true,foldTo3Bet:true})
    expect(analyze(make([a('Hero','raise'),a('V','raise'),a('W','raise'),a('Hero','fold')]))).toMatchObject({foldTo3BetOpp:false})
    expect(analyze(make([a('Hero','raise'),a('V','raise'),a('Hero','raise')]))).toMatchObject({foldTo3BetOpp:true,foldTo3Bet:false})
  })
  it('tracks late-position steal folds per villain decision, not earlier folds or reraise responses', () => {
    const h = make([a('X','fold'),a('Hero','raise'),a('V','fold'),a('W','raise'),a('Hero','fold')])
    expect(analyze(h)).toMatchObject({stealFoldHits:1,stealFoldN:2})
  })
  it('counts C-bet if first flop decision follows checks; a donk removes the opportunity', () => {
    const pre = [a('Hero','raise'),a('V','call')]
    expect(analyze(make([...pre,a('V','check','FLOP'),a('Hero','bet','FLOP'),a('V','fold','FLOP')]))).toMatchObject({
      sawFlop:true,cBetFlopOpp:true,cBetFlop:true,foldToHeroCBetHits:1,foldToHeroCBetN:1,
    })
    expect(analyze(make([...pre,a('Hero','check','FLOP'),a('V','check','FLOP')]))).toMatchObject({cBetFlopOpp:true,cBetFlop:false})
    expect(analyze(make([...pre,a('V','bet','FLOP'),a('Hero','raise','FLOP')]))).toMatchObject({cBetFlopOpp:false,cBetFlop:false})
  })
  it('only measures folding to the actual C-bet, not to a raise in front of Hero', () => {
    const pre = [a('V','raise'),a('W','call'),a('Hero','call')]
    expect(analyze(make([...pre,a('V','bet','FLOP'),a('W','call','FLOP'),a('Hero','fold','FLOP')]))).toMatchObject({
      foldToCBetFlopOpp:true,foldToCBetFlop:true,aggressionHits:0,aggressionN:1,
    })
    expect(analyze(make([...pre,a('V','bet','FLOP'),a('W','raise','FLOP'),a('Hero','fold','FLOP')]))).toMatchObject({foldToCBetFlopOpp:false})
  })
  it.each([[-.01, false], [0, false], [.01, true]] as const)(
    'counts a split pot with net %s as a win only when profitable', (heroNet, won) => {
      const hand = make([a('Hero','check','FLOP')], {
        reachedShowdown:true, heroContrib:1, heroCollected:1 + heroNet, heroNet,
      })
      const {stats} = summarize([meta(hand)])
      for (const rate of [stats.wwsf, stats.wsd]) {
        expect(rate).toMatchObject({n:1, hits:Number(won)})
      }
    },
  )
  it('a board running after Hero folds does not count for WWSF or WTSD', () => {
    const h = make([a('Hero','fold'),a('V','check','FLOP'),a('W','bet','FLOP')])
    expect(analyze(h)).toMatchObject({sawFlop:false,wwsf:false,wtsd:false})
    expect(summarize([meta(h)]).stats.wwsf).toEqual({n:0,hits:0,pct:null})
  })
})

describe('Leak Finder thresholds', () => {
  it.each([
    ['threeBet', [a('V','raise'), a('Hero','raise')]],
    ['foldTo3Bet', [a('Hero','raise'), a('V','raise'), a('Hero','fold')]],
    ['coldCall', [a('V','raise'), a('Hero','call')]],
    ['cBetFlop', [a('Hero','raise'), a('V','call'), a('V','check','FLOP'), a('Hero','check','FLOP')]],
  ] as const)('flags an illustrative %s leak at 200 opportunities', (metric, actions) => {
    const hand = meta(make([...actions]))
    for (const [n, status] of [[99, 'lowSample'], [100, 'watch'], [199, 'watch'], [200, 'leak']] as const) {
      const row = summarize(Array(n).fill(hand)).leaks.find(row => row.metric === metric)
      expect(row).toMatchObject({n, status, benchmark:'illustrative'})
    }
  })

  it.each([
    [1, 10, 'lowSample'], [499, -76, 'lowSample'], [500, 10, 'ok'], [500, -76, 'watch'], [1000, 10, 'ok'], [1000, -55, 'ok'], [1000, -56, 'watch'],
    [1000, -75, 'watch'], [999, -76, 'watch'], [1000, -76, 'leak'],
  ] as const)('classifies %i BB hands at %i bb/100 as %s', (n, rate, status) => {
    const hand = meta(make([], {position:'BB', bb:1, heroNet:rate / 100}))
    const row = summarize(Array(n).fill(hand)).leaks.find(row => row.metric === 'bbWinrate')
    expect(row?.actual).toBeCloseTo(rate, 8)
    expect(row).toMatchObject({n, status, benchmark:'illustrative'})
  })
})

describe('dashboard totals', () => {
  it('uses hand-specific BBs, fee weights already recorded by the parser, and separate cash drop', () => {
    const h1 = meta(make([], {key:'GG:1',handId:'1',timestamp:10,heroNet:.5,heroCollected:1, cashDropAmount:.2,heroCashDropBonus:.2,reachedShowdown:true}))
    const h2 = meta(make([], {key:'ACR:2',handId:'2',timestamp:20,site:'ACR', bb:.05,heroNet:-.5}))
    const s = summarize([h2,h1])
    expect(s).toMatchObject({hands:2,net:0,netBB:15,bb100:750,fees:.05,rake:.04,jackpot:.01,cashDrop:.2,cashDropBB:10,tableNet:-.2,tableNetBB:5,
      showdown:.5,nonShowdown:-.5})
    expect(s.feesBB).toBeCloseTo(1.75)
    expect(s.graph.map(p=>[p.id,p.net,p.sd,p.nsd])).toEqual([['1',.5,.5,0],['2',0,.5,-.5]])
  })
  it('review links select precisely the six-handed qualifying opportunities', () => {
    const h = meta(make([a('Hero','raise'),a('V','raise'),a('Hero','fold')]))
    const short = meta(make([a('Hero','raise'),a('V','raise'),a('Hero','fold')],{seats:seats.slice(0,4)}))
    const opportunity = summarize([h,short]).leaks.find(l=>l.id==='foldTo3Bet')!
    expect(opportunity).toMatchObject({n:1,actual:100,status:'lowSample'})
    expect([h,short].filter(x=>matchesLeak(x,opportunity.filter))).toEqual([h])
  })
  it('detects the last session using a strictly larger than 30 min gap',()=>{
    const time = (minutes:number)=>({timestamp: minutes*60_000})
    expect(lastSessionStart([time(55),time(1),time(85),time(115)])).toBe(55*60_000)
    expect(lastSessionStart([])).toBeNull()
  })
})
