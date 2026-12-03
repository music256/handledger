import { createHash, createHmac, randomBytes } from 'node:crypto'
import { ISSUER, RESOURCE, SCOPE, type OAuthConfig } from './oauth-config.js'
import { safeEqual } from './oauth-crypto.js'
import type { OAuthGrant } from './oauth-store.js'

const MAX_REQUEST=8192
const CONSENT_TTL=600
const CONSENT_COOKIE='__Host-handledger_oauth'
const B64URL=/^[A-Za-z0-9_-]+$/
const PRIVATE_HEADERS={
  'Cache-Control':'private, no-store, max-age=0',
  'Pragma':'no-cache',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
} as const

export class OAuthError extends Error {
 constructor(public readonly code:string,public readonly status=400){super(code)}
}
export function oauthJson(value:unknown,status=200,extra?:HeadersInit):Response{
 const headers=new Headers(PRIVATE_HEADERS)
 headers.set('Content-Type','application/json; charset=utf-8')
 if(extra)new Headers(extra).forEach((v,k)=>headers.set(k,v))
 return new Response(JSON.stringify(value),{status,headers})
}
export function oauthFailure(err:unknown):Response {
 if(!(err instanceof OAuthError))return oauthJson({error:'temporarily_unavailable'},503)
 return oauthJson({error:err.code},err.status,err.code==='invalid_client'?{'WWW-Authenticate':'Basic realm="HandLedger OAuth"'}:undefined)
}
export function methodNotAllowed(allow:string):Response {
 return oauthJson({error:'invalid_request'},405,{Allow:allow})
}
const requestError=():never=>{throw new OAuthError('invalid_request')}
export function params(raw:string,fields:ReadonlySet<string>):Map<string,string>{
 if(Buffer.byteLength(raw)>MAX_REQUEST||/%(?![0-9a-f]{2})/i.test(raw))return requestError()
 const pairs=new Map<string,string>()
 for(const [name,value] of new URLSearchParams(raw)){
  if(!fields.has(name)||pairs.has(name)||/[\u0000-\u001F\u007F\uFFFD]/u.test(value))return requestError()
  pairs.set(name,value)
 }
 return pairs
}
export async function form(request:Request,fields:ReadonlySet<string>):Promise<Map<string,string>>{
 if(!/^application\/x-www-form-urlencoded(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i.test(request.headers.get('content-type')??''))return requestError()
 const length=request.headers.get('content-length')
 if((length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_REQUEST))||!request.body)return requestError()
 const reader=request.body.getReader()
 const decode=new TextDecoder('utf-8',{fatal:true})
 let bytes=0, body=''
 try{
  for(;;){
   const r=await reader.read()
   if(r.done)break
   bytes+=r.value.byteLength
   if(bytes>MAX_REQUEST){void reader.cancel().catch(()=>{});return requestError()}
   body+=decode.decode(r.value,{stream:true})
  }
  body+=decode.decode()
 }catch{return requestError()}finally{reader.releaseLock()}
 return params(body,fields)
}
export function allowRedirect(value:string):boolean{
 if(!value||/[^\x21-\x7e]/.test(value))return false
 // Google Connected Apps documents precisely these six redirect families.
 return /^https:\/\/oauth-redirect(?:-sandbox|-test)?\.googleusercontent\.com\/[ra]\/[A-Za-z0-9][A-Za-z0-9._-]{0,219}$/.test(value)
}
export function checkResource(resource:string|undefined):string{
 if(resource===undefined)return RESOURCE
 if(resource!==RESOURCE)throw new OAuthError('invalid_target')
 return resource
}
function checkScope(scope:string|undefined):string{
 if(scope===undefined)return SCOPE
 const tokens=scope.split(' ')
 if(tokens.length>2||new Set(tokens).size!==tokens.length||!tokens.includes(SCOPE)||tokens.some(s=>s!==SCOPE&&s!=='offline_access'))throw new OAuthError('invalid_scope')
 return SCOPE
}
export function clientBinding(config:OAuthConfig):string {
 return createHmac('sha256',config.ownerSecret).update(JSON.stringify(['handledger-client-binding-v1',config.clientId,config.clientSecret])).digest('base64url')
}
function oauthBytes(value:string,bytes:number):boolean{
 if(!B64URL.test(value)||value.length!==Math.ceil(bytes*4/3))return false
 const decoded=Buffer.from(value,'base64url')
 return decoded.length===bytes&&decoded.toString('base64url')===value
}
const authorizeFields=new Set(['response_type','client_id','redirect_uri','scope','state','resource','code_challenge','code_challenge_method','response_mode','access_type','prompt'])
type AuthRequest={grant:OAuthGrant;state?:string}
export function authorizationRequest(request:Request,config:OAuthConfig):AuthRequest{
 const v=params(new URL(request.url).search.slice(1),authorizeFields)
 if(v.get('response_type')!=='code')throw new OAuthError('unsupported_response_type')
 const clientId=v.get('client_id'),redirectUri=v.get('redirect_uri'),challenge=v.get('code_challenge'),state=v.get('state')
 if(!clientId||!safeEqual(clientId,config.clientId))throw new OAuthError('unauthorized_client')
 if(!redirectUri||!allowRedirect(redirectUri)||!challenge||!oauthBytes(challenge,32)||v.get('code_challenge_method')!=='S256')return requestError()
 if(state!==undefined&&(!state.length||state.length>1024||/[^\x20-\x7e]/.test(state)))return requestError()
 if((v.has('response_mode')&&v.get('response_mode')!=='query')
  ||(v.has('access_type')&&!['online','offline'].includes(v.get('access_type')??''))
  ||(v.has('prompt')&&v.get('prompt')!=='consent'))return requestError()
 return {
  grant:{clientId,clientBinding:clientBinding(config),redirectUri,challenge,scope:checkScope(v.get('scope')),resource:checkResource(v.get('resource'))},
  state,
 }
}
function pendingMac(payload:string,config:OAuthConfig):string {
 return createHmac('sha256',config.ownerSecret).update(JSON.stringify(['handledger-consent-v1',config.clientId,config.clientSecret,payload])).digest('base64url')
}
export function prepareConsent(auth:AuthRequest,config:OAuthConfig,now=Date.now()){
 const nonce=randomBytes(32).toString('base64url')
 const bindingPayload={...auth,nonce,exp:Math.floor(now/1000)+CONSENT_TTL}
 const payload=Buffer.from(JSON.stringify(bindingPayload)).toString('base64url')
 return {pending:payload+'.'+pendingMac(payload,config),cookie:consentCookie(nonce)}
}
function consentCookie(nonce=''):string {
 return CONSENT_COOKIE+'='+nonce+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+(nonce?CONSENT_TTL:0)
}
function readNonce(request:Request):string{
 const parts=(request.headers.get('cookie')??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(CONSENT_COOKIE+'='))
 if(parts.length!==1)return requestError()
 const n=parts[0].slice(CONSENT_COOKIE.length+1)
 if(!oauthBytes(n,32))return requestError()
 return n
}
export function confirmPending(request:Request,pending:string,config:OAuthConfig,now=Date.now()):AuthRequest{
 // Cross-origin evidence always fails. Native POST forms can suppress Origin under
 // no-referrer, so require both the signed form request and the SameSite browser cookie
 // even if that browser also omits optional Fetch Metadata.
 const origin=request.headers.get('origin'), fetchSite=request.headers.get('sec-fetch-site')
 if(fetchSite&&fetchSite!=='same-origin')return requestError()
 if(origin!==ISSUER && origin!==null && origin!=='null')return requestError()
 const nonce=readNonce(request)
 const pieces=pending.split('.')
 if(pieces.length!==2||pieces[0].length>4096||!B64URL.test(pieces[0])||!oauthBytes(pieces[1],32)||!safeEqual(pendingMac(pieces[0],config),pieces[1]))return requestError()
 let payload: {grant:OAuthGrant;state?:string;nonce:string;exp:number}
 try{payload=JSON.parse(Buffer.from(pieces[0],'base64url').toString('utf8'))}catch{return requestError()}
 if(!payload||typeof payload.nonce!=='string'||!safeEqual(payload.nonce,nonce)||!Number.isSafeInteger(payload.exp)||payload.exp<=Math.floor(now/1000))return requestError()
 const grant=payload.grant
 if(!grant||grant.clientId!==config.clientId||!safeEqual(grant.clientBinding,clientBinding(config))||!allowRedirect(grant.redirectUri)||grant.scope!==SCOPE||grant.resource!==RESOURCE||!oauthBytes(grant.challenge,32))return requestError()
 return {grant,state:payload.state}
}
const shortError='คำขอไม่ถูกต้องหรือหมดอายุ · Invalid or expired authorization request.'
const deniedError='Owner Key ไม่ถูกต้อง · Invalid owner key.'
const esc=(str:string)=>str.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]??c))
export function consentPage(pending?:string,{error,invalidOwner=false,cookie,status=200}:{error?:boolean;invalidOwner?:boolean;cookie?:string;status?:number}={}):Response {
 const headers=new Headers(PRIVATE_HEADERS)
 headers.set('Content-Type','text/html; charset=utf-8')
 if(cookie)headers.set('Set-Cookie',cookie)
 const body=`<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HandLedger · Owner consent</title>
 <style>html{color-scheme:dark;font:16px/1.55 system-ui,sans-serif;background:#0b111b;color:#edf3fb}body{margin:0;padding:20px}main{box-sizing:border-box;max-width:510px;margin:10vh auto 20px;padding:24px;border:1px solid #34475d;border-radius:14px;background:#151f2e}label{display:block;font-weight:650}input,button{font:inherit;color:inherit}input{box-sizing:border-box;padding:9px;width:100%;border:1px solid #51687e;border-radius:6px;background:#0b111b}button{margin:12px 7px 0 0;padding:8px 11px;border:1px solid #51687e;border-radius:7px;background:#233649;cursor:pointer}.approve{background:#94efd0;color:#102a23;border-color:#94efd0}small{color:#abc0d3}p[role=alert]{color:#ffb7bf}</style>
 <main><small>HANDLEDGER · OWNER ACCESS</small><h1>อนุญาตให้ Gemini อ่านข้อมูล<br><span lang="en">Allow Gemini read access?</span></h1>
 ${pending?`<p>อนุญาตให้ Gemini อ่านข้อมูล HandLedger ผ่าน MCP เท่านั้น การอนุญาตนี้ไม่อัปโหลด ลบ หรือแก้ไขแฮนด์</p><p lang="en">Gemini can read HandLedger data through MCP. This does not upload, delete, or edit hands.</p>
 ${invalidOwner?`<p role="alert">${deniedError}</p>`:''}
 <form method="post" action="/oauth/authorize" autocomplete="off"><input type="hidden" name="pending" value="${esc(pending)}">
 <label for="owner_key">Owner Key</label><input id="owner_key" name="owner_key" type="password" maxlength="2048" spellcheck="false" autocapitalize="none" autocomplete="off" required>
 <button class="approve" name="decision" value="approve">อนุญาต / Allow</button><button name="decision" value="deny" formnovalidate>ยกเลิก / Cancel</button></form>`
 :`<p role="alert">${error?shortError:'OAuth ยังไม่พร้อม · OAuth is not available.'}</p><p>กลับไปเริ่มใหม่จาก Gemini · Return to Gemini and start again.</p>`}</main></html>`
 return new Response(body,{status,headers})
}
export function consentHandoff(auth:AuthRequest,result:{code:string}|{error:string}):Response{
 if(!allowRedirect(auth.grant.redirectUri))return requestError()
 const target=new URL(auth.grant.redirectUri)
 if('code' in result)target.searchParams.set('code',result.code)
 else target.searchParams.set('error',result.error)
 if(auth.state!==undefined)target.searchParams.set('state',auth.state)
 target.searchParams.set('iss',ISSUER)
 // Chromium applies form-action to the form's redirect chain, including Google's
 // next redirect to Gemini. End the POST here; a link starts a separate GET.
 const heading='code' in result?'อนุญาตแล้ว · Access authorized':'ยกเลิกแล้ว · Access declined'
 const body=`<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>HandLedger · Return to Gemini</title>
 <style>html{color-scheme:dark;background:#0b111b;color:#edf3fb;font:16px/1.55 system-ui,sans-serif}body{padding:16px}main{max-width:440px;margin:10vh auto 20px;padding:24px;border:1px solid #34475d;border-radius:14px;background:#151f2e}a{display:inline-block;padding:10px 14px;border-radius:8px;color:#102a23;background:#94efd0;font-weight:650}</style>
 <main><small>HANDLEDGER · OWNER ACCESS</small><h1>${heading}</h1><p>กดปุ่มด้านล่างเพื่อกลับไป Gemini<br><span lang="en">Continue back to Gemini to finish.</span></p>
 <a rel="noreferrer" href="${esc(target.href)}">กลับไป Gemini / Return to Gemini</a></main></html>`
 return new Response(body,{headers:{...PRIVATE_HEADERS,'Content-Type':'text/html; charset=utf-8','Set-Cookie':consentCookie(),
  'Content-Security-Policy':PRIVATE_HEADERS['Content-Security-Policy'].replace("form-action 'self'","form-action 'none'")}})
}
function decodeBasic(auth:string):[string,string]{
 const match=/^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(auth)
 if(!match||match[1].length>4096)throw new OAuthError('invalid_client',401)
 try{
  const decoded=Buffer.from(match[1],'base64')
  if(decoded.toString('base64').replace(/=+$/,'')!==match[1].replace(/=+$/,''))throw new Error('noncanonical')
  const plain=new TextDecoder('utf-8',{fatal:true}).decode(decoded)
  const at=plain.indexOf(':')
  if(at<1)throw new Error('invalid')
  const unescape=(s:string)=>decodeURIComponent(s.replace(/\+/g,' '))
  return [unescape(plain.slice(0,at)),unescape(plain.slice(at+1))]
 }catch{throw new OAuthError('invalid_client',401)}
}
export function authenticateClient(request:Request,form:Map<string,string>,config:OAuthConfig):void{
 const auth=request.headers.get('authorization')
 if(auth!==null&&(form.has('client_id')||form.has('client_secret')))return requestError()
 const [id,secret]=auth===null?[form.get('client_id'),form.get('client_secret')]:decodeBasic(auth)
 if(!id||!secret||id.length>1024||secret.length>2048)throw new OAuthError('invalid_client',401)
 const validId=safeEqual(id,config.clientId),validSecret=safeEqual(secret,config.clientSecret)
 if(!validId||!validSecret)throw new OAuthError('invalid_client',401)
}
export const tokenFields=new Set(['grant_type','code','redirect_uri','code_verifier','refresh_token','scope','resource','client_id','client_secret'])
export type GrantInput={type:'authorization_code';code:string;redirectUri:string;challenge:string;resource?:string}|{type:'refresh_token';refreshToken:string;resource?:string}
export function tokenGrant(form:Map<string,string>):GrantInput{
 const resource=form.get('resource')
 if(resource!==undefined)checkResource(resource)
 const type=form.get('grant_type')
 if(type==='authorization_code'){
  const code=form.get('code'),redirectUri=form.get('redirect_uri'),verifier=form.get('code_verifier')
  if(form.has('refresh_token')||form.has('scope')||!code||!oauthBytes(code,32)||!redirectUri||!allowRedirect(redirectUri)||!verifier||!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier))return requestError()
  return {type,code,redirectUri,resource,challenge:createHash('sha256').update(verifier,'ascii').digest('base64url')}
 }
 if(type==='refresh_token'){
  const refreshToken=form.get('refresh_token')
  if(form.has('code')||form.has('redirect_uri')||form.has('code_verifier')||!refreshToken||!oauthBytes(refreshToken,32))return requestError()
  checkScope(form.get('scope'))
  return {type,refreshToken,resource}
 }
 throw new OAuthError(type?'unsupported_grant_type':'invalid_request')
}
