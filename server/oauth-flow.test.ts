import { createHash, randomBytes } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ISSUER, RESOURCE, SCOPE } from './oauth-config.js'
import { allowRedirect, authorizationRequest, confirmPending, prepareConsent } from './oauth-flow.js'
import { GET, POST as consent } from '../api/oauth-authorize.js'
import { POST as token } from '../api/oauth-token.js'

const mock=vi.hoisted(()=>({issueCode:vi.fn(),exchangeCode:vi.fn(),rotateRefresh:vi.fn()}))
vi.mock('./oauth-store.js',()=>mock)
const config={ownerSecret:'opaque-owner-synthetic-0123456789abcdef',clientId:'synthetic-google-confidential',clientSecret:'test-basic+secret:1-0123456789abcdef'}
const redirect='https://oauth-redirect.googleusercontent.com/r/synthetic-app_example'
const verifier='Z9Aad_~'+ 'B'.repeat(42)
const challenge=createHash('sha256').update(verifier).digest('base64url')
const code=randomBytes(32).toString('base64url')
const refresh=randomBytes(32).toString('base64url')
const state='synthetic + ? & orig'
const formType='application/x-www-form-urlencoded; charset=utf-8'
function inAuthorize(patch:Record<string,string>={},extra:string=''){
 const q = new URLSearchParams({response_type:'code',client_id:config.clientId,redirect_uri:redirect,code_challenge:challenge,code_challenge_method:'S256',state,...patch})
 return new Request(ISSUER+'/oauth/authorize?'+q+extra)
}
function ownerPost(posted:Record<string,string>,cookie:string,extra:Record<string,string>={}){
 return new Request(ISSUER+'/oauth/authorize',{method:'POST',headers:{'content-type':formType,origin:ISSUER,cookie,...extra},body:new URLSearchParams(posted)})
}
function getPending(resp:Response,html:string){
 return {pending:/name="pending" value="([^"]+)"/.exec(html)![1],cookie:resp.headers.get('set-cookie')!.split(';')[0]}
}
function inToken(body:Record<string,string>,headers:Record<string,string>={},extra:string=''){
 return new Request(ISSUER+'/oauth/token',{method:'POST',headers:{'content-type':formType,...headers},body:new URLSearchParams(body).toString()+extra})
}
const client={client_id:config.clientId,client_secret:config.clientSecret}
const tokenForm={grant_type:'authorization_code',code,redirect_uri:redirect,code_verifier:verifier}
const basic='Basic '+Buffer.from(config.clientId+':'+encodeURIComponent(config.clientSecret)).toString('base64')

beforeEach(()=>{
 vi.resetAllMocks()
 vi.stubEnv('OWNER_SECRET_KEY',config.ownerSecret)
 vi.stubEnv('OAUTH_CLIENT_ID',config.clientId)
 vi.stubEnv('OAUTH_CLIENT_SECRET',config.clientSecret)
 mock.issueCode.mockResolvedValue(code)
 mock.exchangeCode.mockResolvedValue({refreshToken:refresh})
 mock.rotateRefresh.mockResolvedValue({refreshToken:refresh})
})

describe('Google callback constraints',()=>{
 it('accepts the six official HTTPS families and rejects variants without external redirects',async()=>{
  for(const suffix of ['', '-sandbox','-test'])for(const path of ['a','r'])
   expect(allowRedirect(`https://oauth-redirect${suffix}.googleusercontent.com/${path}/test-1_2.example`)).toBe(true)
  const rejected=[
   'https://www.oauth-redirect.googleusercontent.com/r/fake',
   'https://oauth-redirect.googleusercontent.com.attacker.invalid/r/fake',
   'https://oauth-redirect.googleusercontent.com@attacker.invalid/r/fake',
   'http://oauth-redirect.googleusercontent.com/r/fake',
   'https://oauth-redirect.googleusercontent.com:443/r/fake',
   'https://oauth-redirect.googleusercontent.com./r/fake',
   redirect+'?raw=bad',redirect+'#bad',redirect+'/',redirect+'\n',
   'https://oauth-redirect.googleusercontent.com/r/%2e%2e',
   'https://oauth-redirect.googleusercontent.com/r/../second',
   'https://oauth-redirect.googleusercontent.com/r/fake%2fsecond',
  ]
  for(const redirect_uri of rejected){
   expect(allowRedirect(redirect_uri)).toBe(false)
   const r=await GET(inAuthorize({redirect_uri}))
   expect(r.status).toBe(400)
   expect(r.headers.has('location')).toBe(false)
   expect(r.headers.has('set-cookie')).toBe(false)
  }
  expect(mock.issueCode).not.toHaveBeenCalled()
 })
 it('rejects duplicate fields, missing S256, invalid scope and resource before consent',async()=>{
  for(const req of [
   inAuthorize({},'&state=duplicate'),
   inAuthorize({code_challenge_method:'plain'}),
   inAuthorize({code_challenge:'a'}),
   inAuthorize({scope:'full_access'}),
   inAuthorize({resource:ISSUER+'/other'}),
   inAuthorize({},'&raw_owner_key=unexpected'),
  ]){
   const r=await GET(req)
   expect(r.status).toBe(400)
   expect(r.headers.has('location')).toBe(false)
  }
 })
})

describe('private browser consent',()=>{
 it('renders a no-store page with a tightly bound cookie, no credentials or external scripts',async()=>{
  const r=await GET(inAuthorize({scope:SCOPE+' offline_access'}))
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toContain('no-store')
  expect(r.headers.get('referrer-policy')).toBe('no-referrer')
  expect(r.headers.get('content-security-policy')).toContain("form-action 'self'")
  expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  expect(r.headers.get('content-security-policy')).not.toContain('googleusercontent.com')
  expect(r.headers.get('set-cookie')).toMatch(/^__Host-handledger_oauth=[A-Za-z0-9_-]+; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=600$/)
  const html=await r.text()
  expect(html).toContain('name="owner_key"')
  expect(html).not.toContain(config.ownerSecret)
  expect(html).not.toContain(config.clientSecret)
  expect(html).not.toContain('<script')
  expect(mock.issueCode).not.toHaveBeenCalled()
 })
 it('requires request authenticity and owner key before writing any OAuth code',async()=>{
  const start=await GET(inAuthorize())
  const {pending,cookie}=getPending(start,await start.text())
  const approved={decision:'approve',pending,owner_key:config.ownerSecret}
  for(const [post,status] of [
   [ownerPost(approved,cookie,{origin:'https://attacker.invalid'}),400],
   [ownerPost(approved,cookie,{'sec-fetch-site':'cross-site'}),400],
   [ownerPost(approved,''),400],
   [ownerPost(approved,'',{origin:'null'}),400],
   [ownerPost(approved,cookie,{origin:'null','sec-fetch-site':'same-site'}),400],
   [ownerPost({...approved,pending:'X'+pending},cookie),400],
   [ownerPost({...approved,owner_key:'invalid-owner'},cookie),401],
  ] as const){
   const result=await consent(post)
   expect(result.status).toBe(status)
   expect(result.headers.has('location')).toBe(false)
  }
  expect(mock.issueCode).not.toHaveBeenCalled()
  const result=await consent(ownerPost(approved,cookie,{origin:'null'}))
  expect(result.status).toBe(200)
  expect(result.headers.has('location')).toBe(false)
  expect(result.headers.get('cache-control')).toContain('no-store')
  expect(result.headers.get('referrer-policy')).toBe('no-referrer')
  expect(result.headers.get('content-security-policy')).toContain("form-action 'none'")
  expect(mock.issueCode).toHaveBeenCalledOnce()
  expect(mock.issueCode.mock.calls[0][0]).toMatchObject({clientId:config.clientId,scope:SCOPE,resource:RESOURCE,redirectUri:redirect,challenge})
  expect(result.headers.get('set-cookie')).toContain('Max-Age=0')
  const html=await result.text()
  expect(html).toContain('Return to Gemini')
  expect(html).not.toMatch(/<form\b|<script\b/i)
  expect(html).not.toContain(config.ownerSecret)
  expect(html).not.toContain(config.clientSecret)
  expect(html).not.toContain(pending)
  const location=new URL(/<a rel="noreferrer" href="([^"]+)"/.exec(html)![1].replaceAll('&amp;','&'))
  expect(location.searchParams.get('code')).toBe(code)
  expect(location.searchParams.get('state')).toBe(state)
  expect(location.searchParams.get('iss')).toBe(ISSUER)
  expect(location.toString()).not.toContain(config.ownerSecret)
 })
 it('blocks expired pending requests and returns denial with state and no code write',async()=>{
  const auth=authorizationRequest(inAuthorize(),config)
  const old=prepareConsent(auth,config,1000)
  const req=ownerPost({decision:'deny',pending:old.pending},old.cookie.split(';')[0])
  expect(()=>confirmPending(req,old.pending,config,1000+600_000)).toThrow('invalid_request')
  const start=await GET(inAuthorize())
  const {pending,cookie}=getPending(start,await start.text())
  const denied=await consent(ownerPost({decision:'deny',pending},cookie))
  expect(denied.status).toBe(200)
  expect(denied.headers.has('location')).toBe(false)
  const location=new URL(/<a rel="noreferrer" href="([^"]+)"/.exec(await denied.text())![1].replaceAll('&amp;','&'))
  expect(location.searchParams.has('code')).toBe(false)
  expect(location.searchParams.get('error')).toBe('access_denied')
  expect(location.searchParams.get('state')).toBe(state)
  expect(mock.issueCode).not.toHaveBeenCalled()
 })
})

describe('token protocol',()=>{
 it('authenticates form and Basic and passes S256 and supplied resource to storage',async()=>{
  for(const request of [inToken({...tokenForm,...client,resource:RESOURCE}),inToken(tokenForm,{Authorization:basic})]){
   const r=await token(request)
   expect(r.status).toBe(200)
   expect(r.headers.get('cache-control')).toContain('no-store')
   const data=await r.json()
   expect(data).toMatchObject({token_type:'Bearer',scope:SCOPE,refresh_token:refresh})
   expect(data.access_token).toMatch(/^[^.]+\.[^.]+\.[^.]+$/)
  }
  expect(mock.exchangeCode).toHaveBeenCalledTimes(2)
  expect(mock.exchangeCode.mock.calls[0][0]).toMatchObject({code,clientId:config.clientId,challenge,redirectUri:redirect,resource:RESOURCE})
  expect(mock.exchangeCode.mock.calls[1][0].resource).toBeUndefined()
 })
 it('rejects duplicates or mixed credentials, unsupported media, and malformed grants before storage',async()=>{
  for(const [request,status] of [
   [inToken({...tokenForm,...client},{Authorization:basic}),400],
   [inToken({...tokenForm,...client},{},'&code_verifier=duplicate'),400],
   [inToken({...tokenForm,...client,code_verifier:'wrong'}),400],
   [inToken({...tokenForm,...client,code_verifier:'🔥'.repeat(43)}),400],
   [inToken({...tokenForm,...client,resource:ISSUER}),400],
   [inToken({...tokenForm,...client},{'content-type':'application/json'}),400],
   [inToken({...tokenForm,...client,client_secret:'wrong'}),401],
   [inToken(tokenForm,{Authorization:'Bearer '+config.ownerSecret}),401],
  ] as const){
   const r=await token(request)
   expect(r.status).toBe(status)
  }
  expect(mock.exchangeCode).not.toHaveBeenCalled()
  expect(mock.rotateRefresh).not.toHaveBeenCalled()
 })
 it('rotates refresh only with valid auth and handles invalid_grant without exposing storage errors',async()=>{
  const renewal={grant_type:'refresh_token',refresh_token:refresh,resource:RESOURCE}
  const r=await token(inToken(renewal,{Authorization:basic}))
  expect(r.status).toBe(200)
  expect(mock.rotateRefresh.mock.calls[0][0]).toMatchObject({refreshToken:refresh,resource:RESOURCE,clientId:config.clientId})
  mock.rotateRefresh.mockResolvedValueOnce(null)
  const denied=await token(inToken({...renewal,...client}))
  expect(denied.status).toBe(400)
  expect(await denied.json()).toEqual({error:'invalid_grant'})
  mock.rotateRefresh.mockRejectedValueOnce(new Error('private credential'))
  const unavailable=await token(inToken({...renewal,...client}))
  expect(unavailable.status).toBe(503)
  expect(await unavailable.json()).toEqual({error:'temporarily_unavailable'})
 })
})
