import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import { BarChart3, Database, FolderOpen, Layers3, Plus, Spade, Trash2, X } from 'lucide-react'
import { version } from '../package.json'
import Dashboard from './dashboard/Dashboard'
import Review from './review/Review'
import CloudSync from './cloud/CloudSync'
import type { CloudOperation, CloudProgress } from './cloud/transfer'
import type { Answer, Order } from './protocol'
import { IMPORT_HISTORY_KEY, readImportHistory, type FileImportEntry, type ImportStake } from './importHistory'
import type { HandMeta, ImportProgress, Lang, ParsedHand, ReviewFilter, Site, Unit } from './types'

const INITIAL:ImportProgress={busy:false,done:0,total:0,imported:0,duplicates:0,skipped:0}
type WindowKey='all'|'today'|'24h'|'7d'|'30d'|'session'|'custom'
const day=86_400_000
const windows:Record<WindowKey,[string,string]>={all:['ทุกช่วงเวลา','All time'],today:['วันนี้','Today'],'24h':['24 ชม. ล่าสุด','Last 24h'],'7d':['7 วันล่าสุด','Last 7 days'],'30d':['30 วันล่าสุด','Last 30 days'],session:['เซสชันล่าสุด','Last session'],custom:['กำหนดวันที่เอง','Custom date range']}
function saved(key:string){try{return localStorage.getItem('handledger-'+key)}catch{return null}}
function save(key:string,value:string){try{localStorage.setItem('handledger-'+key,value)}catch{}}
const SUPPORT='🛡️ รองรับไฟล์ Hand History ของ Natural8 (GGNetwork) และ ACR (WPN) เท่านั้น • ประมวลผลในเครื่อง 100%'
const windowsInOrder:WindowKey[]=['all','today','24h','7d','30d','session','custom']
const stake=(m:HandMeta)=>JSON.stringify([m.sb,m.bb])
const stakeAmount=(n:number)=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:8})
const blindLabel=(m:Pick<HandMeta,'sb'|'bb'>)=>stakeAmount(m.sb)+'/'+stakeAmount(m.bb)
const stakeLabel=(m:Pick<HandMeta,'sb'|'bb'>)=>m.bb>0?'NL'+Number((m.bb*100).toPrecision(10)).toLocaleString('en-US',{maximumFractionDigits:8}):blindLabel(m)

export default function App(){
 const [lang,setLang]=useState<Lang>(()=>saved('lang')==='en'?'en':'th')
 const [unit,setUnit]=useState<Unit>(()=>saved('unit')==='bb'?'bb':'usd')
 const [tab,setTab]=useState<'dash'|'review'>('dash')
 const [site,setSite]=useState<'all'|Site>('all')
 const [stakes,setStakes]=useState('all')
 const [windowKey,setWindowKey]=useState<WindowKey>('all')
 const [from,setFrom]=useState('')
 const [to,setTo]=useState('')
 const [hands,setHands]=useState<HandMeta[]>([])
 const [ready,setReady]=useState(false)
 const [clearing,setClearing]=useState(false)
 const [history,setHistory]=useState(readImportHistory)
 const [historyStorageError,setHistoryStorageError]=useState(false)
 const historyRef=useRef(history)
 const [importTotal,setImportTotal]=useState(0)
 const [importKind,setImportKind]=useState<'files'|'text'>('files')
 const [progress,setProgress]=useState<ImportProgress>(INITIAL)
 const [cloudProgress,setCloudProgress]=useState<CloudProgress|null>(null)
 const cloudBusy=Boolean(cloudProgress?.busy)
 const [error,setError]=useState('')
 const [requestedFilter,setRequestedFilter]=useState<ReviewFilter|null>(null)
 const data=useRef(new Map<string,HandMeta>())
 const worker=useRef<Worker|null>(null)
 const working=useRef(false)
 const fileInput=useRef<HTMLInputElement>(null)
 const historyDialog=useRef<HTMLDialogElement>(null)
 const supportDialog=useRef<HTMLDialogElement>(null)
 const seq=useRef(0)
 const requests=useRef(new Map<number,{res:(h:ParsedHand|undefined)=>void;rej:(e:Error)=>void}>())
 const t=(th:string,en:string)=>lang==='th'?th:en
 useEffect(()=>{save('lang',lang);document.documentElement.lang=lang},[lang])
 useEffect(()=>save('unit',unit),[unit])
 useEffect(()=>{
  const refresh=(e:StorageEvent)=>{
   if(e.key===IMPORT_HISTORY_KEY||e.key===null){
    historyRef.current=readImportHistory()
    setHistory(historyRef.current)
    setHistoryStorageError(false)
   }
  }
  window.addEventListener('storage',refresh)
  return ()=>window.removeEventListener('storage',refresh)
 },[])

 function updateHistory(entry?:FileImportEntry){
  const next=entry?[entry,...historyRef.current]:[]
  historyRef.current=next
  setHistory(next)
  try{
   if(entry)localStorage.setItem(IMPORT_HISTORY_KEY,JSON.stringify(next))
   else localStorage.removeItem(IMPORT_HISTORY_KEY)
   setHistoryStorageError(false)
  }catch{setHistoryStorageError(true)}
 }

 useEffect(()=>{
  let w:Worker
  try{w=new Worker(new URL('./storage.worker.ts',import.meta.url),{type:'module'})}
  catch(e){setError(e instanceof Error?e.message:'Worker unavailable');return}
  worker.current=w
  const publish=()=>{const next=[...data.current.values()];startTransition(()=>setHands(next))}
  w.onmessage=(e:MessageEvent<Answer>)=>{
   const m=e.data
   if(m.type==='meta'){for(const h of m.rows)data.current.set(h.key,h)}
   else if(m.type==='ready'){publish();setReady(true)}
   else if(m.type==='file-imported'){updateHistory(m.entry)}
   else if(m.type==='progress'){
    working.current=m.progress.busy;setProgress(m.progress)
    if(!m.progress.busy){setImportTotal(data.current.size);publish()}
   }else if(m.type==='cloud-progress'){
    working.current=m.progress.busy;setCloudProgress(m.progress)
    if(!m.progress.busy&&m.progress.operation==='restore')publish()
   }else if(m.type==='detail'){
    const req=requests.current.get(m.id)
    if(req){requests.current.delete(m.id);if(m.error)req.rej(new Error(m.error));else req.res(m.hand)}
   }else if(m.type==='cleared'){
    updateHistory();data.current.clear();publish();setClearing(false);setStakes('all');setProgress(INITIAL);setRequestedFilter(null)
   }else if(m.type==='error'){
    setError(m.message);setClearing(false)
    setCloudProgress(p=>p?.busy?{...p,busy:false,phase:'done',error:'storage'}:p)
   }
  }
  w.onerror=(e)=>{
   setError(e.message||'Worker unavailable');setReady(false);setClearing(false);working.current=false;setProgress(INITIAL)
   setCloudProgress(p=>p?.busy?{...p,busy:false,phase:'done',error:'storage'}:p)
  }
  w.postMessage({type:'boot'} satisfies Order)
  const pending=requests.current
  return ()=>{w.terminate();for(const r of pending.values())r.rej(new Error('Worker disconnected'));pending.clear()}
 },[])

 const availableStakes=useMemo(()=>{
  const groups=new Map<string,HandMeta>()
  for(const h of hands)if(site==='all'||h.site===site)groups.set(stake(h),h)
  const rows=[...groups.entries()].sort((a,b)=>a[1].bb-b[1].bb||a[1].sb-b[1].sb)
  const counts=new Map<string,number>()
  for(const [,h] of rows){const label=stakeLabel(h);counts.set(label,(counts.get(label)??0)+1)}
  return rows.map(([key,h])=>{
   const short=stakeLabel(h), blinds=blindLabel(h)
   return {key,label:(counts.get(short)??0)>1?short+' ('+blinds+')':short,blinds}
  })
 },[hands,site])
 const filtered=useMemo(()=>{
  const group=hands.filter(h=>(site==='all'||h.site===site)&&(stakes==='all'||stake(h)===stakes))
  if(windowKey==='all')return group
  if(windowKey==='session'){
   const sorted=group.filter(h=>Number.isFinite(h.timestamp)&&h.timestamp>0).sort((a,b)=>b.timestamp-a.timestamp)
   if(!sorted.length)return []
   let i=1
   while(i<sorted.length&&sorted[i-1].timestamp-sorted[i].timestamp<=30*60_000)i++
   return sorted.slice(0,i)
  }
  const now=new Date()
  let lo=-Infinity,hi=Infinity
  if(windowKey==='today'){const d=new Date(now);d.setHours(0,0,0,0);lo=d.getTime();d.setDate(d.getDate()+1);hi=d.getTime()}
  else if(windowKey==='24h')lo=now.getTime()-day
  else if(windowKey==='7d')lo=now.getTime()-7*day
  else if(windowKey==='30d')lo=now.getTime()-30*day
  else {
   if(from)lo=new Date(from+'T00:00:00').getTime()
   if(to){const d=new Date(to+'T00:00:00');d.setDate(d.getDate()+1);hi=d.getTime()}
  }
  return group.filter(h=>h.timestamp>0&&h.timestamp>=lo&&h.timestamp<hi)
 },[hands,site,stakes,windowKey,from,to])
 const visibleStakes=useMemo(()=>{
  if(stakes!=='all')return availableStakes.filter(s=>s.key===stakes).map(s=>s.label)
  const shown=new Set(filtered.map(stake))
  return availableStakes.filter(s=>shown.has(s.key)).map(s=>s.label)
 },[filtered,availableStakes,stakes])

 function loadHand(key:string):Promise<ParsedHand|undefined>{
  const w=worker.current
  if(!w)return Promise.resolve(undefined)
  return new Promise((res,rej)=>{
   const id=++seq.current
   requests.current.set(id,{res,rej})
   w.postMessage({type:'get',id,key} satisfies Order)
  })
 }
 function importData(order:Extract<Order,{type:'import'}>){
  if(!ready||working.current||clearing||!worker.current||(!order.files?.length&&!order.text?.trim()))return
  working.current=true
  setImportKind(order.files?.length?'files':'text')
  setError('');setTab('review');setProgress({...INITIAL,busy:true,total:order.files?.length??1})
  worker.current.postMessage(order)
 }
 function cloudTransfer(operation:CloudOperation,ownerKey:string){
  const w=worker.current
  if(!w||!ownerKey||!ready||working.current||clearing||(operation==='sync'&&!data.current.size))return
  working.current=true
  const total=data.current.size
  setCloudProgress({operation,busy:true,processed:0,total:operation==='sync'?total:null,transferred:0,duplicates:0,skipped:0,phase:'transfer'})
  w.postMessage({type:'cloud',operation,ownerKey,total} satisfies Order)
 }
 function clear(){
  if(!ready||working.current||clearing||(!hands.length&&!history.length))return
  if(!window.confirm(t('ล้างแฮนด์และประวัติไฟล์ที่นำเข้าในเบราว์เซอร์นี้หรือไม่? ไฟล์ต้นฉบับจะไม่ถูกลบ','Clear saved hands and import history in this browser? Your original files will not be removed.')))return
  setClearing(true);setError('');worker.current?.postMessage({type:'clear'} satisfies Order)
 }

 return <>
 <header className="app-top">
  <div className="top-inner">
   <a className="brand" href="/" aria-label="HandLedger">
    <span className="brand-ico"><Spade size={19} strokeWidth={2.3}/></span>
    <span className="brand-title">HandLedger</span><span className="version-pill">v{version}</span>
   </a>
   <div className="top-side">
    <div className="seg language-switch" role="group" aria-label={t('ภาษา','Language')}>
     <button type="button" aria-pressed={lang==='th'} onClick={()=>setLang('th')}>TH</button><button type="button" aria-pressed={lang==='en'} onClick={()=>setLang('en')}>EN</button>
    </div>
    <div className="seg" role="group" aria-label={t('หน่วย','Units')}>
     <button type="button" aria-pressed={unit==='usd'} onClick={()=>setUnit('usd')}>$</button><button type="button" aria-pressed={unit==='bb'} onClick={()=>setUnit('bb')}>BB</button>
    </div>
    <input hidden type="file" ref={fileInput} multiple accept=".txt,.zip" onChange={e=>{const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';importData({type:'import',files})}}/>
    <button type="button" className="btn primary top-import" disabled={!ready||progress.busy||clearing||cloudBusy} onClick={()=>fileInput.current?.click()}><Plus size={16}/> {t('นำเข้าไฟล์ HH','Import HH')}</button>
   </div>
  </div>
 </header>
 <div className="support-banner"><div className="support-banner-inner"><span>{SUPPORT}</span><span className="privacy-tag">Local-First Privacy</span></div></div>
 <main className="app-shell">
  <div className="app-tabs" role="tablist" aria-label={t('มุมมอง','Views')}>
   <button id="tab-dashboard" type="button" role="tab" aria-selected={tab==='dash'} aria-controls="dash-panel" onClick={()=>setTab('dash')}><BarChart3 size={16}/> {t('แดชบอร์ดและ Leak Finder','Dashboard & Leak Finder')}</button>
   <button id="tab-review" type="button" role="tab" aria-selected={tab==='review'} aria-controls="review-panel" onClick={()=>setTab('review')}><Layers3 size={16}/> {t('ค้นหาและรีวิวแฮนด์','Hand Browser & Review')}</button>
  </div>
  <section className="scope-bar" aria-label={t('ตัวกรองทั้งหมด','Global filters')}>
   <div className="scope-row">
    <div className="pill-group" role="group" aria-label={t('ช่วงเวลา','Time range')}>
     {windowsInOrder.map(k=><button key={k} type="button" className="filter-pill" aria-pressed={windowKey===k} onClick={()=>setWindowKey(k)}>{windows[k][lang==='th'?0:1]}</button>)}
    </div>
   </div>
   <div className="scope-row">
    <div className="pill-group" role="group" aria-label="Stakes">
     <button type="button" className="filter-pill" aria-pressed={stakes==='all'} onClick={()=>setStakes('all')}>All Stakes</button>
     {availableStakes.map(s=><button type="button" key={s.key} className="filter-pill" title={s.blinds} aria-pressed={stakes===s.key} onClick={()=>setStakes(s.key)}>{s.label}</button>)}
    </div>
    <label className="site-filter"><span>{t('เว็บไซต์','Site')}</span><select value={site} className="field" onChange={e=>{setSite(e.target.value as 'all'|Site);setStakes('all')}}><option value="all">{t('ทั้งหมด','All')}</option><option value="GG">GG (N8)</option><option value="ACR">ACR</option></select></label>
   </div>
   {windowKey==='custom'&&<div className="scope-row date-filter">
    <label>{t('วันที่เริ่ม','From')}<input className="field" type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/></label>
    <label>{t('ถึงวันที่','To')}<input className="field" type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label>
   </div>}
  </section>
  {error&&<p className="system-error" role="alert">{t('เปิดหรือนำเข้าข้อมูลไม่สำเร็จ','Unable to load or import data')}: {error} <button className="btn" onClick={()=>setError('')}>{t('ปิด','Dismiss')}</button></p>}
  {!progress.busy&&!!(progress.done||progress.imported||progress.duplicates||progress.skipped||progress.failures)&&<div className="import-result" role="status">
   {importKind==='files'?t('อัปโหลดล่าสุด:','Latest upload:'):t('วางข้อความล่าสุด:','Latest pasted import:')} {t('นำเข้าใหม่','New hands')} <strong>{progress.imported.toLocaleString()}</strong> · {t('ซ้ำ','Duplicates')} {progress.duplicates.toLocaleString()} · {t('อ่านไม่ได้','Unreadable')} {(progress.skipped+(progress.failures??0)).toLocaleString()} ({t(`รวมในเครื่องทั้งหมด ${importTotal.toLocaleString()} แฮนด์`,`${importTotal.toLocaleString()} hands stored locally in total`)})
  </div>}
  {tab==='dash'&&<section id="dash-panel" role="tabpanel" aria-labelledby="tab-dashboard"><Dashboard hands={filtered} stakeLabels={visibleStakes} lang={lang} unit={unit} onReview={f=>{setRequestedFilter({...f});setTab('review')}}/></section>}
  <section id="review-panel" hidden={tab!=='review'} role="tabpanel" aria-labelledby="tab-review"><Review hands={filtered} lang={lang} unit={unit} setUnit={setUnit} loadHand={loadHand} importFiles={files=>importData({type:'import',files})} importText={text=>importData({type:'import',text})} progress={progress} requestedFilter={requestedFilter}/></section>

  <footer className="app-footer">
   <div className="footer-local">
    <span className="stored" aria-live="polite"><Database size={14}/> {ready?hands.length.toLocaleString():t('กำลังอ่าน…','Loading…')} {t('แฮนด์ที่เก็บไว้ในเครื่อง','hands stored locally')}</span>
    <button type="button" className="btn" aria-haspopup="dialog" aria-controls="import-history-dialog" onClick={()=>historyDialog.current?.showModal()}><FolderOpen size={14}/> {t('ไฟล์ที่นำเข้า','Imported files')} ({history.length.toLocaleString()})</button>
    <button type="button" className="btn danger" disabled={!ready||progress.busy||(!hands.length&&!history.length)||clearing||cloudBusy} onClick={clear}><Trash2 size={14}/> {t('ล้างข้อมูลที่บันทึก','Clear saved data')}</button>
   </div>
   <div className="footer-actions">
    <div className="footer-sync">
     <CloudSync lang={lang} count={hands.length} disabled={!ready||progress.busy||clearing} progress={cloudProgress} onTransfer={cloudTransfer}/>
     <p>{t('สำหรับเจ้าของระบบ • ซิงก์หรือกู้คืนเมื่อกดเองเท่านั้น','Owner only · Sync or restore only when you choose')}</p>
    </div>
    <button type="button" className="btn coffee-btn" aria-haspopup="dialog" aria-controls="support-dialog" onClick={()=>supportDialog.current?.showModal()}>☕ สนับสนุนค่ากาแฟ</button>
   </div>
  </footer>
 </main>
 <dialog className="coffee-dialog import-history-dialog" id="import-history-dialog" ref={historyDialog} aria-labelledby="import-history-title">
  <header><h2 id="import-history-title">{t('ไฟล์ที่นำเข้า','Imported files')} ({history.length.toLocaleString()})</h2>
   <button type="button" className="btn" autoFocus aria-label={t('ปิด','Close')} onClick={()=>historyDialog.current?.close()}><X size={17}/></button>
  </header>
  <p>{t('บันทึกเฉพาะไฟล์ที่นำเข้าบนเบราว์เซอร์นี้ตั้งแต่มีฟีเจอร์นี้','Includes only files imported in this browser since history was added.')}</p>
  {historyStorageError&&<p role="alert">{t('เบราว์เซอร์บันทึกการเปลี่ยนแปลงประวัติไฟล์ไม่ได้','The browser could not save changes to import history.')}</p>}
  {!history.length?<p>{t('ยังไม่มีประวัติไฟล์','No import history yet.')}</p>:<ul className="import-history-list">
   {history.map((entry,i)=><li key={`${entry.uploadedAt}:${i}`}>
    <strong>{entry.name}</strong><time dateTime={new Date(entry.uploadedAt).toISOString()}>{new Date(entry.uploadedAt).toLocaleString(lang==='th'?'th-TH-u-ca-gregory':'en-GB')}</time>
    <div className="import-history-stakes">{entry.stakes.length?entry.stakes.map((found:ImportStake)=><span key={JSON.stringify([found.site,found.sb,found.bb])}>{found.site==='GG'?'Natural8 (GGNetwork)':'ACR (WPN)'} · {stakeLabel(found)} · {blindLabel(found)}</span>):<span>{t('ไม่พบเว็บหรือ Stake','No site or stake detected')}</span>}</div>
    <div>{t('นำเข้าใหม่','New hands')} {entry.imported.toLocaleString()} · {t('ซ้ำ','Duplicates')} {entry.duplicates.toLocaleString()}</div>
   </li>)}
  </ul>}
 </dialog>
 <dialog className="coffee-dialog" id="support-dialog" ref={supportDialog} aria-labelledby="support-title">
  <header><h2 id="support-title">☕ สนับสนุนค่ากาแฟ</h2><button type="button" autoFocus className="btn" aria-label={t('ปิด','Close')} onClick={()=>supportDialog.current?.close()}><X size={17}/></button></header>
  <p>{t('ขอบคุณที่สนับสนุน HandLedger ครับ','Thanks for supporting HandLedger.')}</p>
  <img src="/promptpay-qr.jpg" alt={t('PromptPay QR Code สำหรับสนับสนุน HandLedger','PromptPay QR code to support HandLedger')} width="581" height="692" loading="lazy"/>
 </dialog>
 </>
}
