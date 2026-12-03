import { Cloud, DatabaseBackup, Download, KeyRound, LockKeyhole, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Lang } from '../types'
import type { CloudErrorKind, CloudOperation, CloudProgress } from './transfer'
import './cloud.css'

const STORAGE_KEY='handledger-owner-key'
function storedKey(){
 try{return localStorage.getItem(STORAGE_KEY)??''}catch{return ''}
}
function updateKey(value:string|null){
 try{
  if(value===null)localStorage.removeItem(STORAGE_KEY)
  else localStorage.setItem(STORAGE_KEY,value)
  return true
 }catch{return false}
}

type Props={
 lang:Lang
 count:number
 disabled:boolean
 progress:CloudProgress|null
 onTransfer:(operation:CloudOperation,key:string)=>void
}
export default function CloudSync({lang,count,disabled,progress,onTransfer}:Props){
 const [key,setKey]=useState('')
 const [hasSaved,setHasSaved]=useState(false)
 const [notice,setNotice]=useState<'saved'|'forgotten'|'blocked'|null>(null)
 const opener=useRef<HTMLButtonElement>(null), modal=useRef<HTMLDialogElement>(null)
 const t=(th:string,en:string)=>lang==='th'?th:en
 const busy=Boolean(progress?.busy)
 const canAct=Boolean(key.trim())&&!disabled&&!busy
 function show(){
  const remembered=storedKey()
  setKey(remembered);setHasSaved(Boolean(remembered));setNotice(null)
  modal.current?.showModal()
 }
 function close(){
  modal.current?.close()
  setKey('')
  setNotice(null)
  opener.current?.focus()
 }
 function remember(){
  const saved=updateKey(key.trim())
  if(saved)setHasSaved(true)
  setNotice(saved?'saved':'blocked')
 }
 function forget(){
  const cleared=updateKey(null)
  if(cleared){setKey('');setHasSaved(false)}
  setNotice(cleared?'forgotten':'blocked')
 }
 const errors:Record<CloudErrorKind,string>={
  unauthorized:t('Owner Key ไม่ถูกต้อง หรือไม่มีสิทธิ์เข้าถึง','Owner key was rejected or is not authorized.'),
  network:t('ติดต่อ Cloud ไม่สำเร็จ ตรวจการเชื่อมต่อแล้วลองใหม่','Could not reach the cloud. Check your connection and try again.'),
  request:t('Cloud ทำรายการไม่สำเร็จ ลองใหม่ได้โดยไม่สร้างแฮนซ้ำ','The cloud request did not complete. You can retry without creating duplicates.'),
  invalid:t('Cloud ส่งข้อมูลกลับมาในรูปแบบที่ไม่รองรับ','The cloud returned an unexpected response.'),
  storage:t('เบราว์เซอร์อ่านหรือบันทึกข้อมูลในเครื่องไม่สำเร็จ','This browser could not read or save the local data.'),
 }
 const noticeText=notice==='saved'?t('บันทึกคีย์ในเบราว์เซอร์นี้แล้ว','Key saved on this browser.'):
  notice==='forgotten'?t('ลืมคีย์ในเครื่องนี้แล้ว ข้อมูลไม่ถูกลบ','Key forgotten on this browser. Your hands were not deleted.'):
  notice==='blocked'?t('เบราว์เซอร์ไม่ยอมให้บันทึกหรือลบคีย์','This browser blocked changes to saved keys.'):''
 return <>
  <button className="btn hl-cloud-top" type="button" ref={opener} onClick={show} aria-haspopup="dialog" aria-controls="hl-cloud-modal">
   <Cloud size={16}/> Cloud Sync {busy&&<span className="hl-cloud-indicator" aria-label={t('กำลังทำงาน','In progress')}/>}
  </button>
  <dialog id="hl-cloud-modal" ref={modal} className="hl-cloud-modal" aria-labelledby="hl-cloud-title" onCancel={event=>{event.preventDefault();close()}}>
   <header className="hl-cloud-head"><span className="hl-cloud-icon"><LockKeyhole size={19}/></span>
    <div><h2 id="hl-cloud-title">Cloud Sync</h2><p>{t('สำรองและกู้คืนสำหรับเจ้าของ','Owner-only backup and restore')}</p></div>
    <button type="button" className="btn hl-cloud-close" aria-label={t('ปิด','Close')} onClick={close}><X size={17}/></button>
   </header>
   <div className="hl-cloud-body">
    <p>{t('ค่าเริ่มต้นแฮนจะอยู่ในเบราว์เซอร์นี้เท่านั้น การเปิดหน้านี้หรือบันทึกคีย์จะไม่ส่งข้อมูลและไม่ซิงก์อัตโนมัติ','By default your hands stay in this browser. Opening this window or saving a key does not make a request or start syncing.')}</p>
    <label className="hl-cloud-label" htmlFor="hl-owner-key"><KeyRound size={15}/> Owner Key</label>
    <input id="hl-owner-key" className="field hl-cloud-key" type="password" value={key} onChange={event=>{setKey(event.currentTarget.value);setNotice(null)}} disabled={busy} autoComplete="off" spellCheck={false} autoCapitalize="none"/>
    <div className="hl-cloud-line">
     <button type="button" className="btn" onClick={remember} disabled={!key.trim()||busy}>{t('จำคีย์ในเครื่องนี้','Remember key on this browser')}</button>
     <button type="button" className="btn" onClick={forget} disabled={(!hasSaved&&!key)||busy}>{t('ลืมคีย์','Forget key')}</button>
     {noticeText&&<small role="status">{noticeText}</small>}
    </div>
    <aside className="hl-cloud-warning"><DatabaseBackup size={17}/>
     <div><strong>{t('ส่งข้อมูลเมื่อคุณกดเองเท่านั้น','No transfer until you click')}</strong>
      <p>{t('เมื่อกดซิงก์ ระบบจะส่ง Hand History ต้นฉบับจากเบราว์เซอร์นี้ทั้งหมดไปยังฐานข้อมูล PostgreSQL ส่วนตัว ไม่ใช่แค่ผลที่กรองไว้ ข้อความอาจมีชื่อผู้เล่น ไพ่ และรายละเอียดการเดิมพัน กู้คืนจะเพิ่มเฉพาะแฮนที่ยังไม่มี ไม่ลบหรือเขียนทับข้อมูลในเครื่องและกระดานพักแฮน','Sync sends all original hand histories in this browser to the private PostgreSQL database, not just the filtered hands. The raw text may contain player names, cards and betting details. Restore only adds missing hands without clearing or overwriting local data or the staging board.')}</p>
     </div>
    </aside>
    <div className="hl-cloud-actions">
     <button type="button" className="btn primary" disabled={!canAct||count===0} onClick={()=>onTransfer('sync',key.trim())}><Upload size={15}/>{t('ซิงก์ขึ้น Cloud','Sync to Cloud')} ({count.toLocaleString()})</button>
     <button type="button" className="btn" disabled={!canAct} onClick={()=>onTransfer('restore',key.trim())}><Download size={15}/>{t('กู้คืนจาก Cloud','Restore from Cloud')}</button>
    </div>
    {progress&&<div className="hl-cloud-progress" role="status" aria-live="polite">
     {progress.busy&&<progress aria-label={t('ความคืบหน้าการซิงก์','Cloud progress')}
      {...(progress.total&&progress.phase==='transfer'?{max:progress.total,value:Math.min(progress.processed,progress.total)}:{})}/>}
     <strong>{progress.error?errors[progress.error]:progress.busy
      ?progress.phase==='finalize'?t('กำลังบันทึกสำเนาบน Cloud…','Finalizing the cloud snapshot…')
       :progress.operation==='sync'?t('กำลังซิงก์…','Syncing…'):t('กำลังกู้คืน…','Restoring…')
      :progress.operation==='sync'?t('ซิงก์เสร็จแล้ว','Sync complete'):t('กู้คืนเสร็จแล้ว','Restore complete')}</strong>
     <p>{progress.operation==='sync'?t('บันทึกบน Cloud','Saved in cloud'):t('เพิ่มในเครื่อง','Added locally')}: {progress.transferred.toLocaleString()}
      {progress.operation==='restore'&&` · ${t('มีอยู่แล้ว','Already present')}: ${progress.duplicates.toLocaleString()}`}
      {progress.skipped>0&&` · ${t('ข้าม','Skipped')}: ${progress.skipped.toLocaleString()}`}
      {progress.busy&&` · ${t('ประมวลผล','Processed')}: ${progress.processed.toLocaleString()}${progress.total===null?'':' / '+progress.total.toLocaleString()}`}
     </p>
     {progress.skipped>0&&<p>{t('ข้ามแฮนที่ไฟล์ใหญ่เกินกำหนดหรืออ่านไม่ได้ ข้อมูลต้นฉบับในเครื่องไม่เปลี่ยน','Oversized or invalid hands were skipped. Local originals were not changed.')}</p>}
     {progress.error&&progress.transferred>0&&<p>{t('แฮนที่ทำสำเร็จก่อนพบปัญหายังเก็บอยู่ กดอีกครั้งเพื่อทำต่อได้','Hands completed before the error are retained. You can retry the operation.')}</p>}
    </div>}
   </div>
  </dialog>
 </>
}
