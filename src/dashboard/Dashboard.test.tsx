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
    expect(renderToStaticMarkup(<App/>)).toContain('<span class="version-pill">v' + version + '</span>')
  })

  it('shows the exact local-first notice, no fixed stake in the header, and the original QR asset in the support dialog', () => {
    const html = renderToStaticMarkup(<App/>)
    const header = html.split('</header>',1)[0]
    expect(header).not.toMatch(/NL2|6-Max|\$0\.01/)
    expect(html).toContain('🛡️ รองรับไฟล์ Hand History ของ Natural8 (GGNetwork) และ ACR (WPN) เท่านั้น • ประมวลผลในเครื่อง 100%')
    expect(html).toContain('All Stakes')
    expect(html).toContain('src="/promptpay-qr.jpg"')
    expect(html.indexOf('class="app-footer"')).toBeLessThan(html.indexOf('aria-controls="hl-cloud-modal"'))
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

  it('uses selected stake labels even when the filter has no matching hands and omits unsupported EV', () => {
    const html = renderToStaticMarkup(<Dashboard hands={[]} stakeLabels={['$0.01/$0.02', '$0.05/$0.10']} lang="en" unit="bb" onReview={() => {}} />)
    expect(html).toContain('<strong>0</strong><p class="pt-kpi-stakes"')
    expect(html).toContain('$0.01/$0.02, $0.05/$0.10')
    expect(html).toContain('Results by position')
    expect(html).toContain('Winrate')
    expect(html).not.toContain('All-in EV')
    expect(html).not.toContain('1,842')
  })

  it.each([
    ['usd', 0, 5, '-$0.30'], ['usd', -4, 32, '$14.00'], ['bb', -4, 32, '14.0 bb'],
  ] as const)('formats %s chart ticks between %s and %s', (unit, min, max, label) => {
    const points = [{key:'1', handId:'1', net:min + max, showdown:max, nonShowdown:min}]
    expect(renderToStaticMarkup(<ProfitChart points={points} lang="en" unit={unit}/>)).toContain('>' + label + '</text>')
  })
})
