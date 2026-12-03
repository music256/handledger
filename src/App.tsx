import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, BarChart3, Database, FileUp, HandCoins, Layers3, Shield, Trash2 } from 'lucide-react'
import { version } from '../package.json'
import Dashboard from './dashboard/Dashboard'
import Review from './review/Review'
import CloudSync from './cloud/CloudSync'
import type { CloudOperation, CloudProgress } from './cloud/transfer'
import type { Answer, Order } from './protocol'
import type { HandMeta, ImportProgress, Lang, ParsedHand, ReviewFilter, Site, Unit } from './types'

const INITIAL:ImportProgress={busy:false,done:0,total:0,imported:0,duplicates:0,skipped:0}
type WindowKey='all'|'today'|'24h'|'7d'|'30d'|'session'|'custom'
const day=86_400_000
const windows:Record<WindowKey,[string,string]>={all:['ทุกช่วงเวลา','All time'],today:['วันนี้','Today'],'24h':['24 ชม. ล่าสุด','Last 24h'],'7d':['7 วันล่าสุด','Last 7 days'],'30d':['30 วันล่าสุด','Last 30 days'],session:['เซสชันล่าสุด','Last session'],custom:['กำหนดวันที่เอง','Custom date range']}
function saved(key:string){try{return localStorage.getItem('handledger-'+key)}catch{return null}}
function save(key:string,value:string){try{localStorage.setItem('handledger-'+key,value)}catch{}}
const stake=(m:HandMeta)=>'$'+m.sb.toFixed(2)+'/$'+m.bb.toFixed(2)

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
 const [progress,setProgress]=useState<ImportProgress>(INITIAL)
 const [cloudProgress,setCloudProgress]=useState<CloudProgress|null>(null)
 const cloudBusy=Boolean(cloudProgress?.busy)
 const [error,setError]=useState('')
 const [requestedFilter,setRequestedFilter]=useState<ReviewFilter|null>(null)
 const data=useRef(new Map<string,HandMeta>())
 const worker=useRef<Worker|null>(null)
 const working=useRef(false)
 const fileInput=useRef<HTMLInputElement>(null)
 const seq=useRef(0)
 const requests=useRef(new Map<number,{res:(h:ParsedHand|undefined)=>void;rej:(e:Error)=>void}>())
 const t=(th:string,en:string)=>lang==='th'?th:en
 useEffect(()=>{save('lang',lang);document.documentElement.lang=lang},[lang])
 useEffect(()=>save('unit',unit),[unit])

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
   else if(m.type==='progress'){
    working.current=m.progress.busy;setProgress(m.progress)
    if(!m.progress.busy)publish()
   }else if(m.type==='cloud-progress'){
    working.current=m.progress.busy;setCloudProgress(m.progress)
    if(!m.progress.busy&&m.progress.operation==='restore')publish()
   }else if(m.type==='detail'){
    const req=requests.current.get(m.id)
    if(req){requests.current.delete(m.id);if(m.error)req.rej(new Error(m.error));else req.res(m.hand)}
   }else if(m.type==='cleared'){
    data.current.clear();publish();setClearing(false);setStakes('all');setProgress(INITIAL);setRequestedFilter(null)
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

 const counts=useMemo(()=>{
  return [...new Set(hands.filter(h=>site==='all'||h.site===site).map(stake))].sort((a,b)=>Number(a.split('/')[1].slice(1))-Number(b.split('/')[1].slice(1)))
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
  if(!ready||working.current||clearing||!hands.length)return
  if(!window.confirm(t('ลบประวัติแฮนทั้งหมดจากเบราว์เซอร์นี้หรือไม่? ไฟล์ต้นฉบับจะไม่ถูกลบ','Clear all saved hands from this browser? Your original files will not be removed.')))return
  setClearing(true);setError('');worker.current?.postMessage({type:'clear'} satisfies Order)
 }

 return <>
 <header className="app-top">
   <div className="top-inner">
    <a className="brand" href="/" aria-label="HandLedger"><span className="brand-ico"><HandCoins size={22}/></span><div className="brand-title">HandLedger <span>v{version}</span><small>POKER HAND TRACKER</small></div></a>
    <div className="top-side">
     <div className="privacy"><Shield size={15}/> {t('ข้อมูลอยู่ในเครื่องเป็นค่าเริ่มต้น','Local by default')}</div>
     <CloudSync lang={lang} count={hands.length} disabled={!ready||progress.busy||clearing} progress={cloudProgress} onTransfer={cloudTransfer}/>
     <div className="seg" aria-label={t('ภาษา','Language')}>
       <button aria-pressed={lang==='th'} onClick={()=>setLang('th')}>TH</button><button aria-pressed={lang==='en'} onClick={()=>setLang('en')}>EN</button>
     </div>
    </div>
   </div>
 </header>
 <main className="app-shell">
  <section className="workspace-head">
   <div><div className="eyebrow"><Activity size={14}/> {t('พื้นที่รีวิวส่วนตัว','YOUR PRIVATE REVIEW WORKSPACE')}</div><h1>{t('วิเคราะห์เกมจากแฮนจริง','Review the hands you played')}</h1><p>{t('GG / Natural8 และ ACR · ใช้ในเครื่องได้โดยไม่ต้องซิงก์','GG / Natural8 and ACR · Use locally without syncing')}</p></div>
   <div className="management">
    <span className="stored" aria-live="polite"><Database size={15}/> {ready?hands.length.toLocaleString():t('กำลังอ่าน…','Loading…')} {t('แฮนที่เก็บไว้','stored hands')}</span>
    <input hidden type="file" ref={fileInput} multiple accept=".txt,.zip" onChange={e=>{const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';importData({type:'import',files})}}/>
    <button className="btn primary" disabled={!ready||progress.busy||clearing||cloudBusy} onClick={()=>fileInput.current?.click()}><FileUp size={16}/> {t('นำเข้า','Import')} .txt / .zip</button>
    <button className="btn danger" disabled={!ready||progress.busy||!hands.length||clearing||cloudBusy} onClick={clear}><Trash2 size={15}/> {t('ล้างข้อมูลที่บันทึก','Clear saved data')}</button>
   </div>
  </section>
  <section className="scope-bar card" aria-label={t('ตัวกรองทั้งหมด','Global filters')}>
   <label>{t('เว็บไซต์','Site')}<select value={site} className="field" onChange={e=>{setSite(e.target.value as 'all'|Site);setStakes('all')}}><option value="all">{t('ทั้งหมด','All')}</option><option value="GG">GG (N8)</option><option value="ACR">ACR</option></select></label>
   <label>{t('สเตค','Stakes')}<select value={stakes} className="field" onChange={e=>setStakes(e.target.value)}><option value="all">{t('ทั้งหมด','All')}</option>{counts.map(s=><option key={s}>{s}</option>)}</select></label>
   <label>{t('ช่วงเวลา','Time range')}<select value={windowKey} className="field" onChange={e=>setWindowKey(e.target.value as WindowKey)}>{(Object.keys(windows) as WindowKey[]).map(k=><option value={k} key={k}>{windows[k][lang==='th'?0:1]}</option>)}</select></label>
   {windowKey==='custom'&&<><label>{t('วันที่เริ่ม','From')}<input className="field" type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/></label><label>{t('ถึงวันที่','To')}<input className="field" type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label></>}
   <div className="grow"/>
   <div className="seg" aria-label={t('หน่วย','Units')}><button aria-pressed={unit==='usd'} onClick={()=>setUnit('usd')}>$</button><button aria-pressed={unit==='bb'} onClick={()=>setUnit('bb')}>bb</button></div>
  </section>
  {error&&<p className="system-error" role="alert">{t('เปิดหรือนำเข้าข้อมูลไม่สำเร็จ','Unable to load or import data')}: {error} <button className="btn" onClick={()=>setError('')}>{t('ปิด','Dismiss')}</button></p>}
  {!progress.busy&&!!(progress.done||progress.imported)&&<div className="import-result" role="status">{t('นำเข้า','Imported')} <strong>{progress.imported.toLocaleString()}</strong> · {t('ซ้ำ','Duplicates')} {progress.duplicates.toLocaleString()} · {t('อ่านไม่ได้','Skipped')} {(progress.skipped+(progress.failures??0)).toLocaleString()}</div>}
  <div className="app-tabs" role="tablist" aria-label={t('มุมมอง','Views')}>
   <button id="tab-dashboard" type="button" role="tab" aria-selected={tab==='dash'} aria-controls="dash-panel" onClick={()=>setTab('dash')}><BarChart3 size={17}/> {t('แดชบอร์ดและ Leak Finder','Dashboard & Leak Finder')}</button>
   <button id="tab-review" type="button" role="tab" aria-selected={tab==='review'} aria-controls="review-panel" onClick={()=>setTab('review')}><Layers3 size={17}/> {t('ค้นหาและรีวิวแฮน','Hand Browser & Review')}</button>
  </div>
  {tab==='dash'&&<section id="dash-panel" role="tabpanel" aria-labelledby="tab-dashboard"><Dashboard hands={filtered} lang={lang} unit={unit} onReview={f=>{setRequestedFilter({...f});setTab('review')}}/></section>}
  <section id="review-panel" hidden={tab!=='review'} role="tabpanel" aria-labelledby="tab-review"><Review hands={filtered} lang={lang} unit={unit} setUnit={setUnit} loadHand={loadHand} importFiles={files=>importData({type:'import',files})} importText={text=>importData({type:'import',text})} progress={progress} requestedFilter={requestedFilter}/></section>
  <footer className="foot"><Shield size={13}/> {t('HH อยู่ในเครื่องจนกว่าคุณกด Cloud Sync เอง การล้างข้อมูลเว็บไซต์จะลบประวัติในเครื่อง','Hand histories stay on this device unless you explicitly sync. Clearing site data removes local histories.')}</footer>
 </main></>
}
