import { useMemo, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import type { Lang, Unit } from '../types'

export interface ProfitPoint {
  key: string
  handId: string
  net: number
  showdown: number
  nonShowdown: number
}

const SERIES = [
  { key: 'net', color: '#4ADE9B', en: 'Net Won', th: 'กำไรสุทธิ' },
  { key: 'showdown', color: '#67A5FF', en: 'Showdown', th: 'ถึง Showdown' },
  { key: 'nonShowdown', color: '#FF7883', en: 'Non-Showdown', th: 'ไม่ถึง Showdown' },
] as const
const W = 960, H = 300, L = 78, R = W - 24, T = 16, B = H - 32
const SERIES_PIXELS = 900

export function money(v: number, unit: Unit, signed = false) {
  if (!Number.isFinite(v)) return '—'
  const a = Math.abs(v) < .00001 ? 0 : v
  const prefix = a < 0 ? '−' : signed && a > 0 ? '+' : ''
  const value = new Intl.NumberFormat('en-US', unit === 'usd'
    ? {minimumFractionDigits: 2, maximumFractionDigits: 2}
    : {minimumFractionDigits: 0, maximumFractionDigits: 2}).format(Math.abs(a))
  return unit === 'usd' ? prefix + '$' + value : prefix + value + ' bb'
}

export function makeProfitGeometry(points: readonly ProfitPoint[]) {
  let min = 0, max = 0
  for (const p of points) for (const { key } of SERIES) {
    const num = p[key]
    if (num < min) min = num
    if (num > max) max = num
  }
  if (min === max) { min = -1; max = 1 }
  const pad = (max - min) * 0.06
  const lo = min - pad, hi = max + pad
  const x = (i: number) => L + (R - L) * i / Math.max(points.length, 1)
  const y = (v: number) => B - (B - T) * (v - lo) / (hi - lo)
  const stride = Math.max(1, Math.ceil(points.length / SERIES_PIXELS))
  const paths = SERIES.map(({key}) => {
    const commands = ['M' + L + ',' + y(0).toFixed(2)]
    // Keep each rendered bucket's peak and trough instead of dropping outlier pots.
    for (let start = 0; start < points.length; start += stride) {
      const end = Math.min(points.length, start + stride)
      let imin = start, imax = start
      for (let i = start + 1; i < end; i++) {
        if (points[i][key] < points[imin][key]) imin = i
        if (points[i][key] > points[imax][key]) imax = i
      }
      for (const i of [...new Set([start, imin, imax, end - 1])].sort((a, b) => a - b)) {
        commands.push('L' + x(i + 1).toFixed(2) + ',' + y(points[i][key]).toFixed(2))
      }
    }
    return commands.join(' ')
  })
  return { x, y, paths, ticks: Array.from({length:5}, (_, i) => lo + (hi - lo) * i / 4) }
}

const usdTick = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD'})
const bbTick = new Intl.NumberFormat('en-US', {minimumFractionDigits:1, maximumFractionDigits:1})
export function ProfitChart({ points, unit, lang }: { points: ProfitPoint[]; unit: Unit; lang: Lang }) {
  const [hover, setHover] = useState<number | null>(null)
  const {x, y, paths, ticks} = useMemo(() => makeProfitGeometry(points), [points])
  const activeIndex = hover === null || points.length === 0 ? null : Math.min(hover, points.length - 1)
  const activePt = activeIndex === null ? undefined : points[activeIndex]
  const hoverX = activeIndex === null ? null : x(activeIndex + 1)
  function inspect(e: PointerEvent<SVGSVGElement>) {
    const {left, width} = e.currentTarget.getBoundingClientRect()
    if (width <= 0) return
    const px = (e.clientX - left) * W / width
    setHover(Math.min(points.length - 1, Math.max(0, Math.round((px - L) * points.length / (R - L)) - 1)))
  }
  const title = lang === 'th' ? 'กราฟกำไรสะสม' : 'Cumulative profit'
  const subtitle = lang === 'th' ? 'ผลจริงหลังค่าธรรมเนียม เรียงตามลำดับแฮนด์' : 'Actual results after fees, in hand order'
  return <section className="pt-dash-panel pt-chart-panel" aria-label={title}>
    <div className="pt-panel-head">
      <div><h2>{title}</h2><p>{subtitle}</p></div>
      <ul className="pt-chart-legend">{SERIES.map(s => <li key={s.key}><span style={{background:s.color}}/>{s[lang]}</li>)}</ul>
    </div>
    {points.length === 0 ? <div className="pt-chart-empty">{lang === 'th' ? 'ยังไม่มีแฮนด์ในช่วงที่เลือก' : 'No hands in the selected range yet'}</div> :
      <div className="pt-chart-frame">
        <svg
          className="pt-chart-svg" viewBox={'0 0 '+W+' '+H} preserveAspectRatio="none" role="img"
          aria-label={lang === 'th' ? 'กราฟกำไร ใช้ลูกศรซ้ายหรือขวาเพื่อดูแฮนด์' : 'Profit chart; use left and right arrow keys to inspect hands'}
          tabIndex={0}
          onBlur={() => setHover(null)}
          onPointerDown={inspect}
          onPointerMove={inspect}
          onPointerLeave={() => setHover(null)}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Escape') return
            e.preventDefault()
            if (e.key === 'Escape') { setHover(null); return }
            setHover(i => i === null ? (e.key === 'ArrowLeft' ? points.length - 1 : 0)
              : Math.max(0, Math.min(points.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1))))
          }}>
          {ticks.map((t, i) => <g key={i}>
            <line x1={L} x2={R} y1={y(t)} y2={y(t)} className="pt-chart-grid" vectorEffect="non-scaling-stroke" />
            <text x={L-9} y={y(t)+4} textAnchor="end">{unit === 'usd' ? usdTick.format(t) : bbTick.format(t) + ' bb'}</text>
          </g>)}
          <line x1={L} x2={R} y1={y(0)} y2={y(0)} className="pt-chart-zero" vectorEffect="non-scaling-stroke"/>
          <text x={L} y={B+20}>0</text>
          <text x={R} y={B+20} textAnchor="end">{points.length.toLocaleString()}</text>
          {[2,1,0].map(i => <path key={i} d={paths[i]} fill="none" stroke={SERIES[i].color} strokeWidth={i===0?2.2:1.45} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />)}
          {hoverX !== null && activePt && <g>
            <line x1={hoverX} x2={hoverX} y1={T} y2={B} className="pt-chart-guide" vectorEffect="non-scaling-stroke"/>
            {SERIES.map(s => <circle key={s.key} cx={hoverX} cy={y(activePt[s.key])} r={4.5} fill={s.color}/>)}
          </g>}
        </svg>
        {activePt && hoverX !== null && <div className={'pt-chart-tip '+(hoverX / W > .63 ? 'align-right' : '')} style={{'--pt-tip-x': (hoverX / W * 100)+'%'} as CSSProperties} role="status">
          <strong>#{activePt.handId}</strong>
          {SERIES.map(s => <div key={s.key}><span style={{color:s.color}}>{s[lang]}</span><b>{money(activePt[s.key],unit,true)}</b></div>)}
        </div>}
      </div>}
  </section>
}
