// Uses only the disposable PostgreSQL URL explicitly supplied by CI/local verification.
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, describe, expect, it, vi } from 'vitest'
import * as authorize from '../api/oauth-authorize.js'
import * as token from '../api/oauth-token.js'
import metadata from '../api/oauth-metadata.js'
import mcp from '../api/mcp.js'
import { GET as restore } from '../api/restore.js'
import { POST as sync } from '../api/sync.js'

const dbUrl = process.env.HANDLEDGER_TEST_DATABASE_URL
const base = 'https://handledger.vercel.app'
const resource = base+'/mcp'
const redir = 'https://oauth-redirect.googleusercontent.com/r/handledger-integration'
const owner = 'disposable-oauth-integration-owner-never-use-in-production'
const client = 'handledger-integration'
const secret = 'disposable-oauth-integration-client-never-use-in-production'
const testKey = () => randomBytes(32).toString('base64url')
const htmlDecode = (s:string) => s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>')
function inputData(html:string) {
  const out = new URLSearchParams()
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const attributes=Object.fromEntries([...match[0].matchAll(/([a-z][a-z0-9_-]*)\s*=\s*"([^"]*)"/gi)].map(m=>[m[1],htmlDecode(m[2])]))
    if (attributes.type==='hidden' && attributes.name) out.set(attributes.name,attributes.value??'')
    if (attributes.type==='password' && attributes.name) out.set(attributes.name,owner)
  }
  return out
}
const rpcRequest = (bearer?:string, method='tools/list') => new Request(resource, {
  method:'POST',
  headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...(bearer?{authorization:'Bearer '+bearer}:{})},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{}}),
})
const getAuth = (url:URL)=>authorize.GET(new Request(url))
const postToken = (fields:Record<string,string>, basic=false) => token.POST(new Request(base+'/oauth/token', {
 method:'POST',
 headers:{'content-type':'application/x-www-form-urlencoded',...(basic?{authorization:'Basic '+Buffer.from(client+':'+secret).toString('base64')}:{})},
 body:new URLSearchParams(basic?fields:{...fields,client_id:client,client_secret:secret}),
}))
describe.skipIf(!dbUrl)('Gemini-style OAuth over real PostgreSQL persistence', () => {
 afterAll(()=>vi.unstubAllEnvs())
 it('discovers OAuth, completes browser consent and PKCE, scopes and refreshes JWTs, and rejects replay',async()=>{
  vi.stubEnv('DATABASE_URL',dbUrl!)
  vi.stubEnv('OWNER_SECRET_KEY',owner)
  vi.stubEnv('OAUTH_CLIENT_ID',client)
  vi.stubEnv('OAUTH_CLIENT_SECRET',secret)
  const denied=await mcp.fetch(rpcRequest())
  expect(denied.status).toBe(401)
  expect(denied.headers.get('www-authenticate')).toContain('resource_metadata=')
  const prm=await metadata.fetch(new Request(base+'/api/oauth-metadata?kind=resource'))
  expect(await prm.json()).toMatchObject({resource,authorization_servers:[base],scopes_supported:['mcp:read']})
  const as=await metadata.fetch(new Request(base+'/api/oauth-metadata?kind=authorization'))
  expect(await as.json()).toMatchObject({issuer:base,authorization_endpoint:base+'/oauth/authorize',token_endpoint:base+'/oauth/token',code_challenge_methods_supported:['S256']})
  const verifier=testKey()
  const address=new URL(base+'/oauth/authorize')
  address.search=new URLSearchParams({
   response_type:'code',client_id:client,redirect_uri:redir,resource,scope:'mcp:read',
   state:'integr-test-state',code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url'),
  }).toString()
  const malicious=new URL(address)
  malicious.searchParams.set('redirect_uri','https://oauth-redirect.googleusercontent.com.evil.example/r/fake')
  const rejected=await getAuth(malicious)
  expect(rejected.headers.has('location')).toBe(false)
  expect(rejected.status).toBeGreaterThanOrEqual(400)
  const consent=await getAuth(address)
  expect(consent.status,await consent.clone().text()).toBe(200)
  expect(consent.headers.get('cache-control')).toContain('no-store')
  const cookie=consent.headers.get('set-cookie')?.split(';',1)[0]
  expect(cookie).toBeTruthy()
  const fields=inputData(await consent.text())
  fields.set('decision','approve')
  expect([...fields.keys()].length).toBeGreaterThanOrEqual(2)
  const approve=await authorize.POST(new Request(base+'/oauth/authorize',{
   method:'POST',headers:{origin:base,referer:address.href,cookie:cookie!, 'sec-fetch-site':'same-origin'},body:fields,
  }))
  expect(approve.status,await approve.clone().text()).toBe(200)
  expect(approve.headers.has('location')).toBe(false)
  const callback=new URL(htmlDecode(/<a rel="noreferrer" href="([^"]+)"/.exec(await approve.text())![1]))
  expect(callback.origin+callback.pathname).toBe(redir)
  expect(callback.searchParams.get('state')).toBe('integr-test-state')
  const code=callback.searchParams.get('code')!
  expect(code).toBeTruthy()
  const codeFields={grant_type:'authorization_code',code,redirect_uri:redir,code_verifier:verifier,resource}
  expect((await postToken({...codeFields,code_verifier:testKey()})).status).toBe(400)
  const exchanged=await postToken(codeFields,true)
  expect(exchanged.status,await exchanged.clone().text()).toBe(200)
  const tokens=await exchanged.json()
  expect(tokens).toMatchObject({token_type:'Bearer',expires_in:900,scope:'mcp:read'})
  expect(tokens.access_token.split('.')).toHaveLength(3)
  expect(tokens.refresh_token).toBeTruthy()
  expect((await postToken(codeFields)).status).toBe(400)
  const authenticated=await mcp.fetch(rpcRequest(tokens.access_token))
  const listed=await authenticated.json()
  expect(listed.result.tools).toHaveLength(4)
  expect((await mcp.fetch(rpcRequest(tokens.refresh_token))).status).toBe(401)
  expect((await mcp.fetch(rpcRequest(tokens.access_token+'x'))).status).toBe(401)
  expect((await mcp.fetch(rpcRequest(owner))).status).toBe(200)
  const oauthHeaders={authorization:'Bearer '+tokens.access_token,'content-type':'application/json'}
  expect((await restore(new Request(base+'/api/restore',{headers:oauthHeaders}))).status).toBe(401)
  expect((await sync(new Request(base+'/api/sync',{method:'POST',headers:oauthHeaders,body:'{"finalize":true}'}))).status).toBe(401)
  const refresh={grant_type:'refresh_token',refresh_token:tokens.refresh_token,resource}
  const rotated=await postToken(refresh)
  expect(rotated.status,await rotated.clone().text()).toBe(200)
  const next=await rotated.json()
  expect(next.refresh_token).not.toBe(tokens.refresh_token)
  expect((await postToken(refresh)).status).toBe(400)
  expect((await postToken({...refresh,refresh_token:next.refresh_token})).status).toBe(400)
  vi.stubEnv('OAUTH_CLIENT_SECRET',secret+'-rotated')
  expect((await mcp.fetch(rpcRequest(tokens.access_token))).status).toBe(401)
 },30_000)
})
