import { useMemo } from 'react'
import { Activity, ArrowRight, CircleHelp, Coins, Gauge, Target } from 'lucide-react'
import type { HandMeta, Lang, ReviewFilter, Unit } from '../types'
import { summarize } from '../stats'
import { money, ProfitChart } from './ProfitChart'
import './dashboard.css'

interface DashboardProps {
  hands: HandMeta[]
  stakeLabels?: string[]
  lang: Lang
  unit: Unit
  onReview: (filter: ReviewFilter) => void
}
const decimal = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const sign = (n: number) => n > 0 ? '+' : n < 0 ? '−' : ''
const deltaText = (n: number, suffix: string) => sign(n) + decimal.format(Math.abs(n)) + suffix
const pct = (n: number | null) => n === null ? '—' : decimal.format(n) + '%'
const tone = (n: number | null) => n === null || Math.abs(n) < .00001 ? '' : n > 0 ? 'pt-good' : 'pt-bad'

const STAT = [
  ['vpip', 'VPIP', 'ลงเงินเองใน Preflop ไม่นับ Blind หรือ Ante', 'Voluntarily invested preflop, excluding forced posts'],
  ['pfr', 'PFR', 'Raise ใน Preflop อย่างน้อยหนึ่งครั้ง', 'Raised at least once preflop'],
  ['threeBet', '3-Bet', 'Re-raise เมื่อเจอ Open Raise ก่อนมี 3-Bet', 'Re-raised an open before any 3-Bet'],
  ['foldTo3Bet', 'Fold to 3-Bet', 'Fold เมื่อเจอ 3-Bet หลังจาก Raise ไปแล้ว', 'Folded to a 3-Bet after raising'],
  ['coldCall', 'Cold Call', 'Call หลังเจอ Raise ใน Preflop โดยยังไม่ได้ลงเงินเอง', 'Called a preflop raise without prior voluntary investment'],
  ['rfi', 'RFI', 'Open Raise คนแรกเมื่อทุกคนก่อนหน้า Fold ไม่นับ BB', 'Raised first-in after everyone before Hero folded; excludes BB'],
  ['cBetFlop', 'C-Bet Flop', 'ผู้ Raise คนสุดท้ายใน Preflop เป็นฝ่าย Bet บน Flop เมื่อมีโอกาส', 'Last preflop aggressor bet the flop when given the opportunity'],
  ['foldToCBetFlop', 'Fold to C-Bet Flop', 'Fold เมื่อเจอ C-Bet บน Flop', 'Folded when facing a flop continuation bet'],
  ['wwsf', 'WWSF', 'มีกำไรสุทธิในแฮนด์ที่เห็น Flop', 'Finished with a net profit after seeing the flop'],
  ['wtsd', 'WTSD', 'ไปถึง Showdown หลังเห็น Flop', 'Reached showdown after seeing the flop'],
  ['wsd', 'W$SD', 'มีกำไรสุทธิเมื่อไปถึง Showdown', 'Finished with a net profit at showdown'],
  ['aggression', 'Aggression %', 'Bet หรือ Raise ต่อจำนวน Action ใน Postflop ที่นับได้', 'Bets or raises as a share of tracked postflop actions'],
] as const
const LEAK_METRIC = {
  rfi:'RFI', threeBet:'3-Bet', foldTo3Bet:'Fold to 3-Bet', coldCall:'Cold Call', cBetFlop:'C-Bet Flop', bbWinrate:'BB Winrate',
} as const
const POOL = [
  ['stealFold', 'Fold to Hero’s steal', 'Fold to Hero’s steal'],
  ['foldToHero3Bet', 'Fold to Hero’s 3-Bet', 'Fold to Hero’s 3-Bet'],
  ['foldToHeroCBet', 'Fold to Hero’s Flop C-Bet', 'Fold to Hero’s Flop C-Bet'],
] as const

const statusLabels = {
  lowSample: {th:'ตัวอย่างน้อย', en:'Low sample'},
  ok: {th:'ปกติ', en:'OK'}, watch: {th:'จับตา',en:'Watch'}, leak: {th:'ควรรีวิว',en:'Leak'},
  profitableExploit: {th:'อาจปรับเข้ากับพูลได้',en:'Potential profitable exploit'},
} as const

export default function Dashboard({hands, stakeLabels, lang, unit, onReview}: DashboardProps) {
  const stats = useMemo(() => summarize(hands), [hands])
  const th = lang === 'th'
  const isBB = unit === 'bb'
  const visibleStakes = useMemo(() => Array.from(new Set(hands.map(h => '$' + h.sb.toFixed(2) + '/$' + h.bb.toFixed(2)))),[hands])
  const labels = stakeLabels?.length ? stakeLabels : visibleStakes
  const activeStakes = labels.length ? labels.join(', ') : (th ? 'ทุกสเตค' : 'All stakes')
  const maxPositionWinrate = Math.max(1,...stats.positions.map(pos => Math.abs(pos.bb100 ?? 0)))
  const values = useMemo(() => stats.graph.map(p => ({
    key: ''+p.id, handId:p.id, net:isBB?p.netBB:p.net, showdown:isBB?p.sdBB:p.sd, nonShowdown:isBB?p.nsdBB:p.nsd,
  })), [stats.graph, isBB])
  const local = (thai:string, english:string) => th ? thai : english
  const fmt = (usd:number,bb:number,signed=false) => money(isBB?bb:usd,unit,signed)
  const sample = (n:number) => <span className="pt-sample">n={n.toLocaleString('en-US')}{n < 30 && <span className="pt-small-sample">{local('ตัวอย่างน้อย','Low sample')}</span>}</span>

  return <div className="pt-dashboard" aria-label={local('แดชบอร์ด','Dashboard')}>
    <h1 className="pt-sr-only">{local('ภาพรวมการเล่น','Performance overview')}</h1>
    <section className="pt-kpi-grid" aria-label={local('ตัวเลขสำคัญ','Key metrics')}>
      <article className="pt-kpi">
        <header><span>{local('แฮนด์ทั้งหมด','Total hands')}</span></header>
        <div>
          <strong>{stats.hands.toLocaleString('en-US')}</strong>
          <p className="pt-kpi-stakes" title={activeStakes}>{activeStakes}</p>
        </div>
      </article>
      <article className="pt-kpi">
        <header><span>{local('กำไร / ขาดทุนสุทธิ','Net Won / Lost')}</span><span className="pt-kpi-chip pt-kpi-unit">{isBB ? 'BB' : 'USD'}</span></header>
        <div>
          <strong className={tone(stats.netBB)}>{fmt(stats.net,stats.netBB,true)}</strong>
          <p className="pt-mono">{money(isBB ? stats.net : stats.netBB, isBB ? 'usd' : 'bb', true)}</p>
        </div>
      </article>
      <article className="pt-kpi">
        <header><span>Winrate</span><span className="pt-kpi-chip">bb/100</span></header>
        <div>
          <strong aria-label={stats.bb100 === null ? '— bb/100' : deltaText(stats.bb100,' bb/100')} className={tone(stats.bb100)}>{stats.bb100 === null ? '—' : deltaText(stats.bb100,'')}</strong>
          <p>{local('อัตราชนะจากผลจริง','Actual winrate')}</p>
        </div>
      </article>
      <article className="pt-kpi">
        <header><span>{local('สถิติ Preflop','Preflop stats')}</span></header>
        <div className="pt-kpi-preflop">
          {(['vpip','pfr','threeBet'] as const).map((key,i) => <div key={key} title={'n='+stats.stats[key].n.toLocaleString('en-US')}>
            <small>{['VPIP','PFR','3-Bet'][i]}</small><b>{pct(stats.stats[key].pct)}</b>
          </div>)}
        </div>
      </article>
      <article className="pt-kpi pt-kpi-positions">
        <header><span>{local('ผลลัพธ์ตามตำแหน่ง','Results by position')}</span><span className="pt-kpi-chip">bb/100</span></header>
        <ul className="pt-pos-bars">
          {stats.positions.map(pos => {
            const width = pos.bb100 === null ? 0 : Math.min(50, 50 * Math.abs(pos.bb100) / maxPositionWinrate)
            return <li key={pos.position} title={pos.hands.toLocaleString('en-US') + ' ' + local('แฮนด์','hands')}>
              <span>{pos.position}</span>
              <span className="pt-pos-bar-track" aria-hidden="true">
                {pos.bb100 !== null && pos.bb100 !== 0 && <span className={'pt-pos-bar-fill ' +(pos.bb100 > 0 ? 'profit' : 'loss')} style={{width:width+'%',left:(pos.bb100 > 0 ? 50 : 50 - width)+'%'}}/>}
              </span>
              <b className={tone(pos.bb100)}>{pos.bb100 === null ? '—' : deltaText(pos.bb100,'')}</b>
            </li>
          })}
        </ul>
      </article>
    </section>
    <ProfitChart points={values} lang={lang} unit={unit}/>
    <section className="pt-kpi-extra" aria-label={local('ค่าธรรมเนียมและผลลัพธ์เพิ่มเติม','Fees and additional results')}>
      <article className="pt-kpi" title={local('ประมาณตามสัดส่วนเงินที่ Hero ลง Pot ไม่ใช่ค่าธรรมเนียมรายคนจากเว็บไซต์','Weighted contributed estimate, not an individual fee statement from the site')}>
        <header><span>{local('ค่าธรรมเนียมตามสัดส่วน','Weighted fees')}</span><Coins size={18}/></header>
        <strong>{fmt(stats.fees,stats.feesBB)}</strong>
        <p>{stats.feesBB100 === null ? '—' : decimal.format(stats.feesBB100)} bb/100 · Rake {fmt(stats.rake,stats.rakeBB)} · JP {fmt(stats.jackpot,stats.jackpotBB)}</p>
      </article>
      <article className="pt-kpi">
        <header><span>{local('กำไรแยกตาม Showdown','Showdown split')}</span><Gauge size={18}/></header>
        <div className="pt-kpi-split">
          <div><small>SD</small><b className="pt-showdown">{fmt(stats.showdown,stats.showdownBB,true)}</b></div>
          <div><small>Non-SD</small><b className="pt-nsd">{fmt(stats.nonShowdown,stats.nonShowdownBB,true)}</b></div>
        </div>
        <p>{local('แยกตามว่า Hero ถึง Showdown หรือไม่','Grouped by whether Hero reached showdown')}</p>
      </article>
      {stats.cashDropHands > 0 && <article className="pt-kpi pt-cash-drop">
        <header><span>{local('โบนัส Cash Drop','Cash Drop Bonus')}</span><Coins size={18}/></header>
        <strong className="pt-good">{fmt(stats.cashDrop,stats.cashDropBB,true)}</strong>
        <p>{local('สุทธิไม่รวม Drop','Table Net excl. Cash Drop')}: {fmt(stats.tableNet,stats.tableNetBB,true)}</p>
        {Boolean(stats.cashDropEstimated || stats.cashDropUnknown) && <p className="pt-note">
          {local('บาง Potแบ่งโบนัสได้เพียงโดยประมาณหรือระบุไม่ได้','Some split bonuses are estimated or unallocated.')}
        </p>}
      </article>}
    </section>
    <section className="pt-dash-panel">
      <div className="pt-panel-head"><div><h2>{local('สถิติหลัก','Core stats')}</h2><p>{local('n คือจำนวนโอกาสของแต่ละสถิติ ไม่จำเป็นต้องเท่ากับจำนวนแฮนด์','n is the opportunity count for that metric, not necessarily the total hands')}</p></div><Activity size={19}/></div>
      <div className="pt-stats-grid">
        {STAT.map(([key,title,thai,english]) => {
          const s=stats.stats[key]
          return <article key={key} className="pt-stat">
            <header><b>{title}</b><span className="pt-stat-help" tabIndex={0} aria-label={local(thai,english)}><CircleHelp size={14}/><span className="pt-stat-tooltip" aria-hidden="true">{local(thai,english)}</span></span></header>
            <strong>{pct(s.pct)}</strong>
            {sample(s.n)}
          </article>
        })}
      </div>
    </section>
    <section className="pt-dash-panel">
      <div className="pt-panel-head"><div><h2>{local('แยกตามตำแหน่ง','Position breakdown')}</h2><p>{local('เทียบกำไรกับความถี่การเล่นของแต่ละตำแหน่ง','Compare outcomes and preflop frequencies by position')}</p></div><Target size={19}/></div>
      <div className="pt-table-scroll"><table className="pt-dash-table">
        <thead><tr><th>{local('ตำแหน่ง','Position')}</th><th>{local('แฮนด์','Hands')}</th><th>{local('กำไรสุทธิ','Net Won')}</th><th>bb/100</th><th>VPIP</th><th>PFR</th><th>RFI</th><th>3-Bet</th></tr></thead>
        <tbody>{stats.positions.map(pos => <tr key={pos.position}>
          <th scope="row"><span className="pt-pos">{pos.position === 'UTG' ? 'LJ / UTG' : pos.position}</span></th>
          <td>{pos.hands.toLocaleString()}</td><td className={tone(pos.netBB)}>{fmt(pos.net,pos.netBB,true)}</td>
          <td className={tone(pos.hands ? pos.bb100 : null)}>{pos.bb100 === null ? '—' : deltaText(pos.bb100,'')}</td>
          {(['vpip','pfr','rfi','threeBet'] as const).map(k=><td key={k} title={'n='+pos.stats[k].n.toLocaleString('en-US')}>{pct(pos.stats[k].pct)}</td>)}
        </tr>)}</tbody>
      </table></div>
    </section>
    <section className="pt-dash-panel">
      <div className="pt-panel-head"><div><h2>{local('จุดที่ควรรีวิว · Leak Finder','Leak Finder')}</h2><p>{local('เทียบความถี่กับจุดอ้างอิง 6-max 100bb ไม่ใช่คำตัดสินจาก solver สำหรับทุก Pot','Reference comparison for 6-max 100bb, not a solver verdict for every pot')}</p></div><Target size={19}/></div>
      <p className="pt-reference-note">{local('เส้นอ้างอิงเปลี่ยนตาม rake, Raise Size, Stack และคู่แข่ง ใช้เป็นจุดเริ่มต้นในการคัดแฮนด์ ไม่ใช่ข้อสรุปว่าเล่นผิดหรือทำกำไรแน่นอน','Rake, sizing, stacks, and opponents affect the benchmark. Use flagged rows to find hands, not as proof of mistakes or profits.')}</p>
      <div className="pt-table-scroll"><table className="pt-dash-table pt-leak-table">
        <thead><tr><th>{local('สถิติ','Metric')}</th><th>Hero</th><th>{local('อ้างอิง','Reference')}</th><th>Δ</th><th>{local('โอกาส','Sample')}</th><th>{local('สถานะ','Status')}</th><th>{local('ข้อสังเกต','What to inspect')}</th><th>{local('แฮนด์','Hands')}</th></tr></thead>
        <tbody>{stats.leaks.map(row => {
          const label = LEAK_METRIC[row.metric] + (row.position?' · '+row.position:'')
          const winrate = row.metric === 'bbWinrate'
          const result = (v:number|null) => winrate ? (v===null?'—':deltaText(v,' bb/100')) : pct(v)
          return <tr key={row.id}>
            <th scope="row">{label}</th><td>{result(row.actual)}</td><td>{result(row.reference)}<small className="pt-benchmark">
              {row.source && /^https:\/\//.test(row.source) ? <a href={row.source} target="_blank" rel="noreferrer">{local('แหล่งอ้างอิง','Source')} ↗</a> :
                row.benchmark==='illustrative' ? local('ค่าเทียบคร่าว ๆ','Illustrative') : local('ค่าที่เผยแพร่','Published')}
            </small></td>
            <td>{row.delta===null?'—':deltaText(row.delta,winrate?' bb/100':' pp')}</td>
            <td><span className="pt-sample">n={row.n.toLocaleString('en-US')}</span></td>
            <td><span className={'pt-status '+row.status}>{statusLabels[row.status][lang]}</span></td>
            <td className="pt-insight">{row.interpretation[lang]}</td>
            <td><button className="pt-review-link" onClick={() => onReview({...row.filter,label})}>{local('ดูแฮนด์','Review hands')}<ArrowRight size={13}/></button></td>
          </tr>
        })}</tbody>
      </table></div>
    </section>
    <section className="pt-dash-panel">
      <div className="pt-panel-head"><div><h2>{local('แนวโน้มของพูล','Pool tendencies')}</h2><p>{local('ดูว่าคู่แข่ง Fold บ่อยแค่ไหนเมื่อเจอแอ็กชันของ Hero','How often opponents folded when facing Hero’s action')}</p></div><Gauge size={19}/></div>
      <div className="pt-pool-grid">{POOL.map(([key,thai,english])=>{
        const s=stats.pool[key]
        return <article className="pt-stat" key={key}><header><b>{local(thai,english)}</b></header><strong>{pct(s.pct)}</strong>{sample(s.n)}</article>
      })}</div>
    </section>
  </div>
}
