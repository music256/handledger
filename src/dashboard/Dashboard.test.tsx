import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Dashboard from './Dashboard'
import { ProfitChart } from './ProfitChart'
import App from '../App'
import { parseHand } from '../parser'
import { toMeta } from '../db'
import { version } from '../../package.json'

describe('Dashboard presentation', () => {
  it('renders the release version from the package manifest', () => {
    expect(renderToStaticMarkup(<App/>)).toContain('<span>v' + version + '</span>')
  })
  it.each([
    ['th', 'ภาพรวมการเล่น', 'ยังไม่มีแฮนด์ในช่วงที่เลือก', 'ดูแฮนด์'],
    ['en', 'Performance overview', 'No hands in the selected range yet', 'Review hands'],
  ] as const)('renders zero-data view, review cross-links and benchmark cautions in %s', (lang,title, empty, review) => {
    const result = renderToStaticMarkup(<Dashboard hands={[]} lang={lang} unit="bb" onReview={() => {}} />)
    expect(result).toContain(title)
    expect(result).toContain(empty)
    expect(result).toContain(review)
    expect(result).toContain('VPIP')
    expect(result).toContain('C-Bet Flop')
    expect(result).toContain('6-max 100bb')
    expect(result).toContain('n=0')
    expect(result).toContain('class="pt-status lowSample">' + (lang === 'th' ? 'ตัวอย่างน้อย' : 'Low sample'))
    expect(result).not.toContain('class="pt-status watch"')
    expect(result).toContain('16.0%')
  })

  it('shows fixed precision for rates and deltas while displaying whole hand counts', () => {
    const raw = `Poker Hand #QA01: Hold'em No Limit ($0.01/$0.02) - 2025/01/02 03:04:05
Table 'Example' 6-max Seat #1 is the button
Seat 1: Button ($5 in chips)
Seat 2: Small ($5 in chips)
Seat 3: Big ($5 in chips)
Seat 4: Hero ($5 in chips)
Seat 5: Hijack ($5 in chips)
Seat 6: Cutoff ($5 in chips)
Small: posts small blind $0.01
Big: posts big blind $0.02
*** HOLE CARDS ***
Dealt to Hero [Ac Kd]
Hero: raises $0.04 to $0.06
Hijack: folds
Cutoff: folds
Button: folds
Small: folds
Big: folds
Uncalled bet ($0.04) returned to Hero
Hero collected $0.05 from pot
*** SUMMARY ***
Total pot $0.05 | Rake $0`
    const result = renderToStaticMarkup(<Dashboard hands={[toMeta(parseHand(raw)!)]} lang="en" unit="usd" onReview={() => {}} />)
    for (const value of ['100.0%', '+150.0 bb/100', '+84.0 pp', 'n=1<']) expect(result).toContain(value)
  })

  it.each([
    ['usd', 0, 5, '-$0.30'], ['usd', -4, 32, '$14.00'], ['bb', -4, 32, '14.0 bb'],
  ] as const)('formats %s chart ticks between %s and %s', (unit, min, max, label) => {
    const points = [{key:'1', handId:'1', net:min + max, showdown:max, nonShowdown:min}]
    expect(renderToStaticMarkup(<ProfitChart points={points} lang="en" unit={unit}/>)).toContain('>' + label + '</text>')
  })
})
