import { useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react'
import { ArrowLeft, ArrowRight, Clipboard, FileUp, ListPlus, Search, X } from 'lucide-react'
import type { Action, HandMeta, ImportProgress, Lang, ParsedHand, Position, ReviewFilter, Unit } from '../types'
import { matchesLeak } from '../stats'
import './review.css'

interface Props {
  hands: HandMeta[]
  lang: Lang
  unit: Unit
  setUnit: (v: Unit) => void
  loadHand: (key: string) => Promise<ParsedHand | undefined>
  importFiles: (files: File[]) => void
  importText: (text: string) => void
  progress: ImportProgress
  requestedFilter: ReviewFilter | null
}

const strings = {
  en: {
    importTitle: 'Import hand histories', drop: 'Drop GG or ACR histories here', choose: 'Choose .txt / .zip files',
    importing: 'Importing locally…', progress: 'Import progress', filesOnly: 'Please choose .txt or .zip files.',
    staged: 'Review staging board', stagedCount: 'staged', placeholder: 'Stage hands, or paste original hand histories here…',
    copyAll: 'Copy all', parse: 'Parse pasted text', clear: 'Clear board', clearQuestion: 'Clear all staged hands?',
    search: 'Search cards or hand ID', position: 'Position', anyPosition: 'Any position',
    sort: 'Sort', newest: 'Newest', oldest: 'Oldest', loss: 'Biggest loss', win: 'Biggest win', pot: 'Biggest pot',
    perPage: 'Rows per page', actions: 'Actions', date: 'Date & time',
    heroCards: 'Hero cards', villainCards: 'Villain cards', board: 'Board', result: 'Won / lost', copy: 'Copy',
    open: 'Open hand', stage: '+ Stage', already: 'Staged', remove: 'Remove from staging', previous: 'Previous',
    next: 'Next', first: 'First page', last: 'Last page', page: 'Page', empty: 'No hands match. Change a filter or import histories.',
    localOnly: 'Files stay in this browser.', skipped: 'Skipped', imported: 'Imported', duplicate: 'Duplicates', failed: 'Errors',
    copyOriginal: 'Copy Raw Text (Original)', copied: 'Copied to clipboard.', unavailable: 'Could not read this hand.',
    copyFail: 'Clipboard blocked. Select and copy the original text below.', close: 'Close',
    openRaw: 'Show original text', hideRaw: 'Hide original text', selection: 'Original text', rake: 'Rake',
    jp: 'Jackpot / JP Fee', cash: 'Cash Drop', totalPot: 'Total pot', openingPot: 'Opening pot',
    allRuns: 'Pot before splitting across runouts', preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River',
    showdown: 'Showdown', noActions: 'No further action', viewer: 'Spot Viewer', tableTitle: 'Poker table', folded: 'Folded', dealer: 'Dealer button', timeline: 'Action Timeline', explorer: 'Hand Explorer', reset: 'Reset filters',
  },
  th: {
    importTitle: 'นำเข้า Hand History', drop: 'ลากไฟล์ HH ของ GG หรือ ACR มาวางที่นี่', choose: 'เลือกไฟล์ .txt / .zip',
    importing: 'กำลังนำเข้าในเบราว์เซอร์…', progress: 'ความคืบหน้าการนำเข้า', filesOnly: 'กรุณาเลือกไฟล์ .txt หรือ .zip',
    staged: 'กระดานพักแฮนด์', stagedCount: 'แฮนด์ในกระดาน', placeholder: 'เก็บแฮนด์ที่เลือก หรือวาง Hand History ต้นฉบับตรงนี้…',
    copyAll: 'คัดลอกทั้งหมด', parse: 'อ่านแฮนด์ที่วาง', clear: 'ล้างกระดาน', clearQuestion: 'ล้างแฮนด์ทั้งหมดในกระดานไหม?',
    search: 'ค้นหาไพ่หรือเลขแฮนด์', position: 'ตำแหน่ง', anyPosition: 'ทุกตำแหน่ง',
    sort: 'เรียง', newest: 'ล่าสุด', oldest: 'เก่าสุด', loss: 'เสียมากสุด', win: 'ชนะมากสุด', pot: 'Pot ใหญ่สุด',
    perPage: 'แถวต่อหน้า', actions: 'จัดการแฮนด์', date: 'วันที่และเวลา',
    heroCards: 'ไพ่ Hero', villainCards: 'ไพ่คู่แข่ง', board: 'Board', result: 'กำไร / ขาดทุน', copy: 'คัดลอก',
    open: 'เปิดแฮนด์', stage: '+ เก็บ', already: 'เก็บแล้ว', remove: 'เอาออกจากกระดาน', previous: 'ก่อนหน้า',
    next: 'ถัดไป', first: 'หน้าแรก', last: 'หน้าสุดท้าย', page: 'หน้า', empty: 'ไม่พบแฮนด์ที่ตรงกับตัวกรอง ลองเปลี่ยนตัวกรองหรือนำเข้าไฟล์',
    localOnly: 'ไฟล์อยู่ในเบราว์เซอร์นี้เท่านั้น', skipped: 'ข้าม', imported: 'นำเข้า', duplicate: 'ซ้ำ', failed: 'ผิดพลาด',
    copyOriginal: 'Copy Raw Text (ต้นฉบับ)', copied: 'คัดลอกแล้ว', unavailable: 'อ่านแฮนด์นี้ไม่ได้',
    copyFail: 'เบราว์เซอร์บล็อกคลิปบอร์ด เลือกคัดลอกจากข้อความต้นฉบับด้านล่างได้เลย', close: 'ปิด',
    openRaw: 'ดูข้อความต้นฉบับ', hideRaw: 'ซ่อนข้อความต้นฉบับ', selection: 'ข้อความต้นฉบับ', rake: 'Rake',
    jp: 'Jackpot / JP Fee', cash: 'Cash Drop', totalPot: 'Total pot', openingPot: 'Opening pot',
    allRuns: 'Pot ก่อนแบ่งแต่ละ runout', preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River',
    showdown: 'Showdown', noActions: 'ไม่มีแอ็กชันเพิ่มเติม', viewer: 'Spot Viewer', tableTitle: 'โต๊ะโป๊กเกอร์', folded: 'Folded', dealer: 'Dealer button', timeline: 'Action Timeline', explorer: 'ค้นหาแฮนด์', reset: 'ล้างตัวกรอง',
  },
}
const quickText: Record<string, [string, string]> = {
  all: ['ทั้งหมด', 'All'], vpip: ['VPIP', 'VPIP'], sawFlop: ['Saw Flop', 'Saw Flop'],
  reachedShowdown: ['Showdown', 'Showdown'], threeBetPot: ['3-Bet+ Pot', '3-Bet+ Pot'],
  faced3Bet: ['Faced 3-Bet', 'Faced 3-Bet'], lost20: ['เสีย > 20bb', 'Lost > 20bb'],
  special: ['พิเศษ', 'Special'], staged: ['เก็บไว้รีวิว', 'Staged'],
}
const quickKeys = Object.keys(quickText)
const positions = ['UTG','UTG+1','UTG+2','MP','LJ','HJ','CO','BTN','SB','BB'] as const
type Sort = 'newest' | 'oldest' | 'loss' | 'win' | 'pot'

function amount(n: number, bb: number, unit: Unit, signed = false) {
  const v = unit === 'bb' && bb > 0 ? n / bb : n
  const sign = v < -1e-8 ? '−' : signed && v > 1e-8 ? '+' : ''
  const value = Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: unit === 'usd' ? 2 : 0 })
  return unit === 'bb' ? `${sign}${value} bb` : `${sign}$${value}`
}
function cardSearch(cards: string[]) {
  const cs = cards.map(c => c.toLowerCase())
  if (cs.length < 2) return cs.join('')
  const order = 'akqjt98765432'
  const canonical = [...cs].sort((a,b)=>order.indexOf(a[0])-order.indexOf(b[0]))
  const ranks = canonical.map(c=>c[0]).join('')
  return [cs.join(''),[...cs].reverse().join(''),ranks,ranks+(ranks[0]===ranks[1]?'':canonical[0][1]===canonical[1][1]?'s':'o')].join(' ')
}
const suits: Record<string,string> = { s:'♠', h:'♥', d:'♦', c:'♣' }
function Cards({ cards,diff,board=false }: {cards:string[];diff?:number[];board?:boolean}) {
  return cards.length ? <span className="rv-cards" data-board={board}>{cards.map((card,i)=>{
    const suit = card.slice(-1).toLowerCase(), rank=card.slice(0,-1).toUpperCase().replace(/^10$/,'T')
    return <span className={`rv-card-chip${diff?.includes(i)?' rv-diff':''}`} key={i} data-suit={suit} title={card}>{rank}{suits[suit]??suit}</span>
  })}</span> : <span className="rv-muted">–</span>
}
function Board({ hand }: {hand:Pick<ParsedHand,'board'|'board2'|'board3'|'board2Diff'>}) {
  if (!hand.board.length && !hand.board2.length && !hand.board3?.length) return <span className="rv-muted">–</span>
  const boards=[hand.board,hand.board2,hand.board3??[]]
  const multi = Boolean(boards[1].length || boards[2].length)
  return <div className="rv-board">{boards.map((cards,index)=>cards.length ? <div className="rv-board-line" key={index}>
    {multi && <span className="rv-badge">R{index+1}</span>}<Cards cards={cards} board diff={index===1?hand.board2Diff:index===2?cards.flatMap((c,i)=>c!==hand.board[i]?[i]:[]):undefined}/>
  </div> : null)}</div>
}
function Badges({ hand }: {hand:HandMeta|ParsedHand}) {
  const runs=hand.board3?.length ? '3× RIT' : '2× RIT'
  return <span className="rv-badges"><span className="rv-badge">{hand.site}</span><span className="rv-badge">{hand.position}</span>
    {hand.cashDropAmount>0&&<span className="rv-badge rv-badge-special">🪙 Cash Drop</span>}
    {(hand.runItTwice||hand.board2.length>0)&&<span className="rv-badge rv-badge-special">{runs}</span>}
    {hand.hasEvCashout&&<span className="rv-badge rv-badge-special">⚡ EV</span>}</span>
}
function Won({ hand,unit }: {hand:Pick<ParsedHand,'heroNet'|'bb'>;unit:Unit}) {
  return <strong className={`rv-money ${hand.heroNet>0?'rv-pos':hand.heroNet<0?'rv-neg':'rv-muted'}`}>{amount(hand.heroNet,hand.bb,unit,true)}</strong>
}
function feltSeatLayout(hand:ParsedHand){
  const seats=[...hand.seats].sort((a,b)=>a.number-b.number)
  const count=Math.min(10,Math.max(2,hand.maxSeats,seats.length))
  const heroIndex=seats.findIndex(seat=>seat.name===hand.hero)
  const heroSeat=heroIndex<0?null:seats[heroIndex]
  const useNumberSlots=Boolean(heroSeat && seats.every(seat=>seat.number>=1&&seat.number<=count) && new Set(seats.map(seat=>seat.number)).size===seats.length)
  const six=[[50,88],[16,69],[16,30],[50,12],[84,30],[84,69]]
  return seats.map((seat,index)=>{
    const slot=heroSeat?(useNumberSlots?
      (seat.number-heroSeat.number+count)%count:(index-heroIndex+seats.length)%seats.length):index
    const angle=2*Math.PI*slot/count
    const xy=count===6?six[slot]:[50-Math.sin(angle)*33,50+Math.cos(angle)*36]
    return {seat,slot,style:{'--seat-x':xy[0]+'%','--seat-y':xy[1]+'%'} as CSSProperties}
  })
}

function PokerFelt({hand,unit,labels}:{hand:ParsedHand;unit:Unit;labels:typeof strings.en|typeof strings.th}){
  const folded=new Set(hand.actions.filter(a=>a.kind==='fold').map(a=>a.player))
  return <div className="rv-felt-stage" aria-label={labels.tableTitle}>
    <div className="rv-felt" aria-hidden="true"/>
    <div className="rv-felt-center">
      <div className="rv-felt-values">
        <span className="rv-felt-pot">Pot {amount(Math.abs(hand.grossPot),hand.bb,unit)}</span>
        <span className="rv-felt-result">Hero Result <Won hand={hand} unit={unit}/></span>
      </div>
      <Board hand={hand}/>
    </div>
    {feltSeatLayout(hand).map(({seat,slot,style})=>{
      const hero=seat.name===hand.hero,dealer=hand.buttonSeat>0&&seat.number===hand.buttonSeat
      const cards=hero?hand.heroCards:seat.cards??[]
      return <div className={`rv-felt-seat${hero?' rv-felt-hero':''}${folded.has(seat.name)?' rv-felt-folded':''}`} key={seat.number} style={style} data-seat-number={seat.number} data-slot={slot} title={seat.name+(folded.has(seat.name)?' · '+labels.folded:'')}>
        {dealer&&<span className="rv-dealer" aria-label={labels.dealer} title={labels.dealer}>D</span>}
        <div className="rv-felt-seat-inner">
          {cards.length>0&&<Cards cards={cards}/>}
          <div className="rv-felt-name">{hero?'Hero':seat.name}</div>
          <div className="rv-felt-stack">{amount(seat.stack,hand.bb,unit)}</div>
        </div>
      </div>
    })}
  </div>
}
function splitStaged(text:string) {
  const at = [...text.matchAll(/^(?:\uFEFF)?(?:Poker Hand #([^:\s]+):|Hand #([^\s]+)\s+-)/gm)]
  return at.map((m,i)=>({ key: (m[1]?'GG:':'ACR:')+(m[1]??m[2]), raw: text.slice(m.index, at[i+1]?.index??text.length).replace(/(?:\r\n|\r|\n)+$/,'') }))
}
async function copyExact(text:string) {
  try {
    if(navigator.clipboard?.writeText){ await navigator.clipboard.writeText(text); return true }
  } catch { /* Some file URLs and permission policies block clipboard; try an exact copy event. */ }
  const target = document.createElement('textarea')
  target.value=text
  target.readOnly=true
  Object.assign(target.style,{position:'fixed',left:'-9999px',top:'0'})
  const focus=document.activeElement instanceof HTMLElement?document.activeElement:null
  const onCopy=(e:ClipboardEvent)=>{ if(e.clipboardData){e.clipboardData.setData('text/plain',text);e.preventDefault()} }
  const dialog=document.querySelector('dialog[open]')
  ;(dialog??document.body).append(target)
  document.addEventListener('copy',onCopy)
  try { target.select(); return document.execCommand('copy') }
  catch { return false }
  finally { document.removeEventListener('copy',onCopy);target.remove();focus?.focus({preventScroll:true}) }
}

export default function Review({ hands,lang,unit,setUnit,loadHand,importFiles,importText,progress,requestedFilter }:Props) {
  const t=strings[lang], side=lang==='th'?0:1
  const [text,setText]=useState('')
  const [filter,setFilter]=useState(requestedFilter?.key??'all')
  const [filterName,setFilterName]=useState(requestedFilter?.label)
  const [leakFilter,setLeakFilter]=useState(requestedFilter)
  const [position,setPosition]=useState<Position|'all'>(requestedFilter?.position??'all')
  const [search,setSearch]=useState('')
  const deferredSearch=useDeferredValue(search)
  const [sort,setSort]=useState<Sort>('newest')
  const [pageSize,setPageSize]=useState(50)
  const [page,setPage]=useState(1)
  const [drag,setDrag]=useState(false)
  const [selected,setSelected]=useState<ParsedHand|null>(null)
  const [status,setStatus]=useState('')
  const [showRaw,setShowRaw]=useState(false)
  const [manual,setManual]=useState<string|null>(null)
  const dragRef=useRef(0), loadId=useRef(0)
  const fileInput=useRef<HTMLInputElement>(null)
  const manualInput=useRef<HTMLTextAreaElement>(null)
  const dialog=useRef<HTMLDialogElement>(null)
  const detailBody=useRef<HTMLDivElement>(null)
  const lastFocus=useRef<HTMLElement|null>(null)
  const toastTimeout=useRef<number|undefined>(undefined)

  useEffect(()=>{
    if(requestedFilter){setLeakFilter(requestedFilter);setFilter(requestedFilter.key);setFilterName(requestedFilter.label);setPosition(requestedFilter.position??'all');setSearch('');setPage(1)}
  },[requestedFilter])
  useEffect(()=>()=>window.clearTimeout(toastTimeout.current),[])
  useEffect(()=>{
    const d=dialog.current
    if((selected||manual!==null)&&d&&!d.open) d.showModal()
    else if(!selected&&manual===null&&d?.open) d.close()
  },[selected,manual])
  useEffect(()=>{if(manual!==null)manualInput.current?.select()},[manual])
  useEffect(()=>{if(detailBody.current)detailBody.current.scrollTop=0},[selected?.key])
  function toast(message:string) {
    window.clearTimeout(toastTimeout.current)
    setStatus(message)
    toastTimeout.current=window.setTimeout(()=>setStatus(''),3400)
  }
  const staged=useMemo(()=>splitStaged(text),[text])
  const stageKeys=useMemo(()=>new Set(staged.map(h=>h.key)),[staged])
  const filteredStageKeys=filter==='staged'?stageKeys:null
  const results=useMemo(()=>{
    const idQuery=deferredSearch.trim().toLowerCase().replace(/^#/,'')
    const q=deferredSearch.trim().toLowerCase().replace(/\s+/g,'').replaceAll('10','t')
    const match=hands.filter(h=>{
      if(position!=='all'&&h.position!==position&&!(h.maxSeats===6&&((position==='LJ'&&h.position==='UTG')||(position==='UTG'&&h.position==='LJ'))))return false
      if(q && !h.handId.toLowerCase().includes(idQuery) && !cardSearch(h.heroCards).includes(q))return false
      if(leakFilter)return matchesLeak(h,{key:leakFilter.key,position:position==='all'?undefined:position})
      if(filter==='all')return true
      if(filter==='staged')return Boolean(filteredStageKeys?.has(h.key))
      if(filter==='lost20')return h.bb>0&&h.heroNet/h.bb < -20
      return Boolean(h.flags[filter])
    })
    const net=(h:HandMeta)=>unit==='bb'&&h.bb>0?h.heroNet/h.bb:h.heroNet
    const pot=(h:HandMeta)=>unit==='bb'&&h.bb>0?h.grossPot/h.bb:h.grossPot
    return match.sort((a,b)=>{
      const byTime=b.timestamp-a.timestamp || b.handId.localeCompare(a.handId)
      if(sort==='oldest')return -byTime
      if(sort==='win')return net(b)-net(a)||byTime
      if(sort==='loss')return net(a)-net(b)||byTime
      if(sort==='pot')return pot(b)-pot(a)||byTime
      return byTime
    })
  },[hands,deferredSearch,sort,unit,position,filter,filteredStageKeys,leakFilter])
  const pages=Math.max(1,Math.ceil(results.length/pageSize))
  const currentPage=Math.min(page,pages)
  const start=(currentPage-1)*pageSize
  const displayed=results.slice(start,start+pageSize)
  const shownIndex=selected?results.findIndex(h=>h.key===selected.key):-1

  function pickFiles(files:File[]) {
    if(progress.busy)return
    const supported=files.filter(f=>/\.(txt|zip)$/i.test(f.name))
    if(supported.length)importFiles(supported)
    else if(files.length)toast(t.filesOnly)
  }
  function onDrop(e:DragEvent<HTMLElement>) { e.preventDefault();dragRef.current=0;setDrag(false);pickFiles(Array.from(e.dataTransfer.files)) }
  function selectInput(e:ChangeEvent<HTMLInputElement>) { pickFiles(Array.from(e.target.files??[]));e.target.value='' }
  async function byKey(key:string) {
    try { const hand=await loadHand(key); if(!hand)toast(t.unavailable);return hand }
    catch { toast(t.unavailable);return undefined }
  }
  async function open(key:string) {
    const id=++loadId.current
    if(!dialog.current?.open && document.activeElement instanceof HTMLElement)lastFocus.current=document.activeElement
    const hand=await byKey(key)
    if(hand && id===loadId.current){ setManual(null);setShowRaw(false);setSelected(hand) }
  }
  function close() {
    ++loadId.current;setManual(null);setShowRaw(false);setSelected(null)
    if(dialog.current?.open)dialog.current.close()
    lastFocus.current?.focus({preventScroll:true})
  }
  async function doCopy(raw:string, hand?:ParsedHand) {
    if(await copyExact(raw)){toast(t.copied);return}
    if(hand && selected?.key!==hand.key)setSelected(hand)
    setManual(raw);setShowRaw(true);toast(t.copyFail)
  }
  async function copyByKey(key:string) {
    const fetched=byKey(key)
    // Initiate the write before waiting on IndexedDB to preserve the browser's click activation.
    if(typeof ClipboardItem!=='undefined'&&navigator.clipboard?.write) {
      try {
        const payload=fetched.then(hand=>{
          if(!hand)throw new Error('Hand unavailable')
          return new Blob([hand.raw],{type:'text/plain'})
        })
        void payload.catch(()=>{}) // Avoid unhandled rejection if the API refuses before consuming the payload.
        await navigator.clipboard.write([new ClipboardItem({'text/plain':payload})])
        toast(t.copied);return
      } catch { /* Use writeText or the manually selectable fallback below. */ }
    }
    const hand=await fetched
    if(hand)await doCopy(hand.raw,hand)
  }
  async function toggleStage(key:string, hand?:ParsedHand) {
    if(stageKeys.has(key)){setText(current=>splitStaged(current).filter(h=>h.key!==key).map(h=>h.raw).join('\n\n'));return}
    const next = hand??await byKey(key)
    if(next) setText(current=>splitStaged(current).some(h=>h.key===key)?current:
      [current.replace(/(?:\r\n|\r|\n)+$/,''),next.raw.replace(/(?:\r\n|\r|\n)+$/,'')].filter(Boolean).join('\n\n'))
  }
  function move(step:number) {
    if(shownIndex<0)return
    const hand=results[shownIndex+step]
    if(hand){ void open(hand.key);setPage(Math.floor((shownIndex+step)/pageSize)+1) }
  }
  function handleModalKey(e:KeyboardEvent<HTMLDialogElement>) {
    if(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || e.altKey||e.ctrlKey||e.metaKey)return
    if(e.key==='ArrowLeft'){e.preventDefault();move(-1)}
    if(e.key==='ArrowRight'){e.preventDefault();move(1)}
  }
  function pagination() {
    return <div className="rv-pages"><span className="rv-small">{results.length?start+1:0}–{Math.min(start+pageSize,results.length)} / {results.length.toLocaleString()} · {t.page} {currentPage} / {pages}</span>
      <div className="rv-row">
        <button className="rv-compact" aria-label={t.first} disabled={currentPage<=1} onClick={()=>setPage(1)}>«</button>
        <button className="rv-compact" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}><ArrowLeft size={13}/>{t.previous}</button>
        <button className="rv-compact" disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>{t.next}<ArrowRight size={13}/></button>
        <button className="rv-compact" aria-label={t.last} disabled={currentPage>=pages} onClick={()=>setPage(pages)}>»</button>
      </div>
    </div>
  }
  function resetFilters(){
    setFilter('all');setFilterName(undefined);setLeakFilter(null);setPosition('all');setSearch('');setSort('newest');setPage(1)
  }
  const actionText=(a:Action)=>{
    let raw=a.raw.trimStart()
    const actor=a.player
    const trailing=actor && raw.startsWith(actor+':') ? raw.slice(actor.length+1).trim() :
      actor && raw.startsWith(actor+' ') ? raw.slice(actor.length+1).trim() : raw
    const verbs={fold:'Fold',check:'Check',call:'Call',bet:'Bet',raise:'Raise'} as const
    if(a.kind in verbs){
      const label=verbs[a.kind as keyof typeof verbs]
      raw=trailing.replace(/^(?:folds|checks|calls|bets|raises)\b/i,label)
      if(raw===trailing && !new RegExp('^'+label+'\\b','i').test(raw))raw=label+(trailing?' '+trailing:'')
    }else raw=trailing
    raw=raw.replace(/\band is all[ -]in\b/ig,' · All-in').replace(/\ball[ -]in\b/ig,'All-in')
    if(unit==='bb'&&selected&&selected.bb>0)
      raw=raw.replace(/\$([\d,]+(?:\.\d+)?)/g,(_,v:string)=>amount(Number(v.replaceAll(',','')),selected.bb,'bb'))
    return raw
  }
  function displayOpeningPot(street:ParsedHand['streets'][number]){
    if(street.openingPot!==null)return street.openingPot
    if(!selected)return null
    if(street.street==='PREFLOP'){
      const posts=street.actions.filter(a=>a.kind==='post'&&a.amount!==undefined)
      return posts.length?posts.reduce((acc,a)=>acc+(a.amount??0),0)+selected.cashDropAmount:null
    }
    if(street.street==='SHOWDOWN'||street.street==='SUMMARY')return selected.grossPot
    return null
  }
  const selectedSeats=useMemo(()=>new Map(selected?.seats.map(seat=>[seat.name,seat])??[]),[selected])
  function actionPosition(player:string) {
    const pos=selectedSeats.get(player)?.position
    // The parser uses LJ for the first seat to act when six players are active.
    // For the six-max Spot Viewer, present the conventional UTG label only.
    return pos==='LJ'&&selected?.maxSeats===6?'UTG':!pos||pos==='-'?'–':pos
  }
  const units=<div className="rv-units" role="group" aria-label={lang==='th'?'หน่วยเงิน':'Units'}>
    <button className="rv-compact" aria-pressed={unit==='usd'} onClick={()=>setUnit('usd')}>$</button>
    <button className="rv-compact" aria-pressed={unit==='bb'} onClick={()=>setUnit('bb')}>BB</button>
  </div>
  return <section className="rv" aria-label={lang==='th'?'หน้าคัดแฮนด์':'Hand reviewer'}>
    <div className="rv-panels">
      <section className="rv-card rv-panel">
        <h2>{t.importTitle}</h2>
        <div className={`rv-drop ${drag?'rv-drop-on':''}`} onDragEnter={e=>{e.preventDefault();dragRef.current++;setDrag(true)}}
          onDragLeave={()=>{if(--dragRef.current<=0){dragRef.current=0;setDrag(false)}}} onDragOver={e=>e.preventDefault()} onDrop={onDrop}>
          <span>{t.drop}</span><button onClick={()=>fileInput.current?.click()} disabled={progress.busy}><FileUp size={15}/>{t.choose}</button>
          <small>{t.localOnly}</small><input hidden ref={fileInput} type="file" multiple accept=".txt,.zip" onChange={selectInput} />
        </div>
        {progress.busy&&<><p className="rv-small">{t.importing} {progress.total>0 ? `${progress.done}/${progress.total}`:''}</p>
          <progress aria-label={t.progress} {...(progress.total>0?{max:progress.total,value:Math.min(progress.done+(progress.fraction??0),progress.total)}:{})}/></>}
        {(progress.imported+progress.skipped+progress.duplicates+(progress.failures??0)>0 || progress.message)&&
          <p className="rv-small" role="status">{t.imported}: {progress.imported.toLocaleString()} · {t.duplicate}: {progress.duplicates.toLocaleString()} · {t.skipped}: {progress.skipped.toLocaleString()} {(progress.failures??0)>0&&`· ${t.failed}: ${progress.failures}`} {progress.message}</p>}
      </section>
      <section className="rv-card rv-panel">
        <h2>{t.staged} <span className="rv-badge">{staged.length} {t.stagedCount}</span></h2>
        <textarea value={text} onChange={e=>setText(e.target.value)} placeholder={t.placeholder} aria-label={t.staged} />
        <div className="rv-row">
          <button disabled={!text.trim()} onClick={()=>void doCopy(staged.length?staged.map(h=>h.raw).join('\n\n'):text)}><Clipboard size={14}/>{t.copyAll}</button>
          <button disabled={!text.trim()||progress.busy} onClick={()=>importText(text)}>{t.parse}</button>
          <button disabled={!text} onClick={()=>{if(window.confirm(t.clearQuestion))setText('')}}>{t.clear}</button>
        </div>
      </section>
    </div>
    <div className="rv-card rv-panel rv-explorer">
      <div className="rv-explorer-head"><h2>{t.explorer}</h2>{units}</div>
      <div className="rv-toolbar">
        {quickKeys.map(k=><button key={k} className="rv-compact" aria-pressed={filter===k} onClick={()=>{setFilter(k);setLeakFilter(null);setFilterName(undefined);setPage(1)}}>{quickText[k][side]}</button>)}
        {leakFilter&&<button className="rv-compact" aria-pressed onClick={()=>{setFilter('all');setLeakFilter(null);setFilterName(undefined);setPosition('all');setPage(1)}}>{filterName??quickText[filter]?.[side]??filter} <X size={12}/></button>}
      </div>
      <div className="rv-toolbar">
        <label className="rv-search"><Search size={15}/><input type="search" aria-label={t.search} placeholder={t.search} value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}}/></label>
        <label>{t.position}<select value={position} onChange={e=>{setPosition(e.target.value as Position|'all');setPage(1)}}><option value="all">{t.anyPosition}</option>{positions.map(p=><option key={p}>{p}</option>)}</select></label>
        <label>{t.sort}<select value={sort} onChange={e=>{setSort(e.target.value as Sort);setPage(1)}}>{(['newest','oldest','loss','win','pot'] as const).map(s=><option key={s} value={s}>{t[s]}</option>)}</select></label>
        <label>{t.perPage}<select value={pageSize} onChange={e=>{setPageSize(Number(e.target.value));setPage(1)}}><option>50</option><option>100</option></select></label>
      </div>
    </div>
    <div className="rv-card">
      {pagination()}
      <div className="rv-scroll"><table><thead><tr>{[t.actions,t.date,t.heroCards,t.villainCards,t.board,t.result].map(th=><th scope="col" key={th}>{th}</th>)}</tr></thead>
        <tbody>{displayed.map(h=><tr key={h.key} className="rv-tr" onClick={()=>void open(h.key)}>
          <td><div className="rv-row">
            <button className="rv-compact rv-icon-btn" title={t.copy} aria-label={t.copy} onClick={e=>{e.stopPropagation();void copyByKey(h.key)}}><Clipboard size={14}/></button>
            <button className="rv-compact rv-icon-btn" aria-pressed={stageKeys.has(h.key)} aria-label={stageKeys.has(h.key)?t.remove:t.stage} title={stageKeys.has(h.key)?t.remove:t.stage} onClick={e=>{e.stopPropagation();void toggleStage(h.key)}}>{stageKeys.has(h.key)?'✓':<ListPlus size={14}/>}</button>
          </div></td>
          <td><span className="rv-datetime">{h.dateText}</span><button className="rv-id" onClick={e=>{e.stopPropagation();void open(h.key)}} title={t.open}>#{h.handId}</button><Badges hand={h}/></td>
          <td><Cards cards={h.heroCards}/></td>
          <td>{h.villains.length ? <div className="rv-villains">{h.villains.map(v=><div className="rv-villain" title={v.name} key={v.name}><Cards cards={v.cards}/></div>)}</div> : <span className="rv-muted">–</span>}</td>
          <td><Board hand={h}/></td><td><Won hand={h} unit={unit}/></td>
        </tr>)}
        {!displayed.length&&<tr><td colSpan={6} className="rv-empty">{t.empty}<br/><button type="button" className="rv-compact" onClick={resetFilters}>{t.reset}</button></td></tr>}</tbody></table></div>
      {pagination()}
    </div>
    <dialog ref={dialog} className="rv-dialog" aria-label={selected?`#${selected.handId}`:t.selection} onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===dialog.current){const bounds=dialog.current.getBoundingClientRect();if(e.clientX<bounds.left||e.clientX>bounds.right||e.clientY<bounds.top||e.clientY>bounds.bottom)close()}}} onKeyDown={handleModalKey}>
      <div className="rv-dialog-header">
        {selected ? <div><small className="rv-spot-kicker">{t.viewer}</small><div className="rv-row"><strong>#{selected.handId}</strong><Badges hand={selected}/></div>
          <span className="rv-small">{amount(selected.sb,selected.bb,'usd')}/{amount(selected.bb,selected.bb,'usd')} · {selected.maxSeats}-Max · {selected.dateText}</span>
        </div> : <strong>{t.selection}</strong>}
        <div className="rv-row">
          {selected&&units}
          <button aria-label={t.close} onClick={close}><X size={15}/></button>
        </div>
      </div>
      <div className="rv-dialog-body" ref={detailBody}>
        {manual!==null&&<div><p>{t.copyFail}</p><textarea ref={manualInput} readOnly value={manual} aria-label={t.selection} onCopy={e=>{
          const target=e.currentTarget
          if(target.selectionStart===0&&target.selectionEnd===target.value.length){e.preventDefault();e.clipboardData.setData('text/plain',manual)}
        }}/></div>}
        {selected&&<>
          <PokerFelt hand={selected} unit={unit} labels={t}/>
          <div className="rv-fees rv-small">{t.rake} {amount(selected.rake,selected.bb,unit)} · {t.jp} {amount(selected.jackpotFee,selected.bb,unit)}
            {selected.cashDropAmount>0&&` · ${t.cash} ${amount(selected.cashDropAmount,selected.bb,unit)}`}</div>
          <h2 className="rv-timeline-title">{t.timeline}</h2>
          {selected.streets.map((street,i)=>{
            if(street.street==='SUMMARY')return null
            const openingPot=displayOpeningPot(street)
            const streetKey=street.street.toLowerCase() as 'preflop'|'flop'|'turn'|'river'|'showdown'
            return <section className="rv-street" data-street={streetKey} key={i}>
              <div className="rv-street-head"><div className="rv-row">{t[streetKey]} {street.run>1&&`R${street.run}`}
                <span className="rv-pot" title={selected.runItTwice?t.allRuns:t.openingPot}>Pot {openingPot!==null?amount(Math.abs(openingPot),selected.bb,unit):'—'}</span></div>
                {street.cards.length>0&&<Cards cards={street.cards}/>}
              </div>
              <div className="rv-actions">{street.actions.length?street.actions.map((a,j)=><div className={`rv-action ${a.player===selected.hero?'rv-action-hero':''}`} data-k={a.kind} key={j}>{a.player&&<span className="rv-action-player" title={a.player}><span className="rv-badge rv-action-position">{actionPosition(a.player)}</span> <span className="rv-action-name">{a.player}{a.player===selected.hero&&a.player!=='Hero'?' (Hero)':''}</span></span>}<span>{actionText(a)}</span></div>):<div className="rv-action rv-muted">{t.noActions}</div>}</div>
            </section>
          })}
          {showRaw&&manual===null&&<pre className="rv-original">{selected.raw}</pre>}
        </>}
      </div>
      {selected&&<footer className="rv-dialog-footer">
        <div className="rv-row"><button disabled={shownIndex<=0} onClick={()=>move(-1)}><ArrowLeft size={14}/>{t.previous}</button>
          {shownIndex>=0&&<span className="rv-small">{shownIndex+1} / {results.length}</span>}
          <button disabled={shownIndex<0||shownIndex>=results.length-1} onClick={()=>move(1)}>{t.next}<ArrowRight size={14}/></button>
          <button className="rv-compact" onClick={()=>{setManual(null);setShowRaw(!showRaw)}}>{showRaw?t.hideRaw:t.openRaw}</button>
        </div>
        <div className="rv-row"><button aria-pressed={stageKeys.has(selected.key)} onClick={()=>void toggleStage(selected.key,selected)}><ListPlus size={14}/>{stageKeys.has(selected.key)?t.already:t.stage}</button>
          <button className="rv-primary" onClick={()=>void doCopy(selected.raw,selected)}><Clipboard size={14}/>{t.copyOriginal}</button>
          {status&&<span className="rv-dialog-status" role="status">{status}</span>}
        </div>
      </footer>}
    </dialog>
    {status&&!selected&&manual===null&&<div className="rv-toast" role="status">{status}</div>}
  </section>
}
