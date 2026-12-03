import { createHmac } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import metadata from '../api/oauth-metadata.js'
import {
  AUTHORIZATION_SERVER_METADATA_URL, AUTHORIZE_ENDPOINT, ISSUER, PROTECTED_RESOURCE_METADATA_URL,
  RESOURCE, SCOPE, TOKEN_ENDPOINT, getOAuthConfig,
} from './oauth-config.js'
import { ACCESS_TOKEN_TTL_SECONDS, issueAccessToken, safeEqual, verifyAccessToken } from './oauth-crypto.js'

const config={ownerSecret:'synthetic-owner-not-real-32-char-fixture',clientId:'synthetic-client',clientSecret:'synthetic-secret-not-real-32-char-fixture'}
const now=Date.UTC(2026,0,1,0,0,0)
const jsonB64=(obj:unknown)=>Buffer.from(JSON.stringify(obj),'utf8').toString('base64url')
const parse=(seg:string)=>JSON.parse(Buffer.from(seg,'base64url').toString('utf8'))
function resign(token:string, claimChange:Record<string,unknown>={}, headerChange:Record<string,unknown>={}) {
  const [h,p]=token.split('.')
  const signed=jsonB64({...parse(h),...headerChange})+'.'+jsonB64({...parse(p),...claimChange})
  return signed+'.'+createHmac('sha256',config.ownerSecret).update(signed).digest('base64url')
}
afterEach(()=>vi.unstubAllEnvs())

describe('server-only access token',()=>{
  it('issues a random, short-lived access token for the fixed audience and scope',()=>{
    const response=issueAccessToken(config,now)
    expect(response).toMatchObject({expires_in:900,token_type:'Bearer',scope:SCOPE})
    expect(response.access_token).not.toBe(issueAccessToken(config,now).access_token)
    const [header,body]=response.access_token.split('.').slice(0,2).map(parse)
    expect(header).toEqual({alg:'HS256',typ:'at+jwt'})
    expect(body).toMatchObject({iss:ISSUER,aud:RESOURCE,scope:SCOPE,client_id:config.clientId,token_use:'access'})
    expect(JSON.stringify(body)).not.toContain(config.ownerSecret)
    expect(JSON.stringify(body)).not.toContain(config.clientSecret)
    expect(verifyAccessToken(response.access_token,config,now)).toBe(true)
    expect(verifyAccessToken(response.access_token,config,now+ACCESS_TOKEN_TTL_SECONDS*1000-1)).toBe(true)
    expect(verifyAccessToken(response.access_token,config,now+ACCESS_TOKEN_TTL_SECONDS*1000)).toBe(false)
    expect(verifyAccessToken(response.access_token,config,now-1000)).toBe(false)
  })
  it('rejects modified signatures, mismatched claims, additional headers and excessive/future lifetimes',()=>{
    const token=issueAccessToken(config,now).access_token
    expect(verifyAccessToken(token+'.',config,now)).toBe(false)
    const first=token.lastIndexOf('.')+1
    const altered=token.slice(0,first)+(token[first]==='A'?'B':'A')+token.slice(first+1)
    expect(verifyAccessToken(altered,config,now)).toBe(false)
    for (const claims of [
      {iss:'https://example.test'}, {aud:[RESOURCE]}, {aud:RESOURCE+'/'}, {sub:'not_owner'},
      {scope:'mcp:read mcp:write'}, {scope:'mcp:write'}, {client_id:'different'}, {token_use:'refresh'},
      {cfg:'wrong'}, {iat:now/1000+1}, {exp:now/1000+901}, {exp:now/1000}, {exp:'invalid'}, {jti:'none'},
    ]) expect(verifyAccessToken(resign(token,claims),config,now)).toBe(false)
    for (const header of [{typ:'JWT'}, {alg:'none'}, {alg:'RS256'}, {kid:'unused'}]) {
      expect(verifyAccessToken(resign(token,{},header),config,now)).toBe(false)
    }
  })
  it('invalidates tokens when either secret or the client ID rotates without disclosing binding material',()=>{
    const token=issueAccessToken(config,now).access_token
    for (const change of [{clientSecret:'rotated'}, {ownerSecret:'rotated'}, {clientId:'rotated'}]) {
      expect(verifyAccessToken(token,{...config,...change},now)).toBe(false)
    }
    expect(safeEqual('12345','12345')).toBe(true)
    expect(safeEqual('12345','123456')).toBe(false)
  })
  it('requires three distinct valid configured values; no dummy fallback keys',()=>{
    vi.stubEnv('OWNER_SECRET_KEY',config.ownerSecret)
    vi.stubEnv('OAUTH_CLIENT_ID',config.clientId)
    vi.stubEnv('OAUTH_CLIENT_SECRET',config.clientSecret)
    expect(getOAuthConfig()).toEqual(config)
    vi.stubEnv('OWNER_SECRET_KEY','weak-legacy-key')
    expect(getOAuthConfig()).toBeNull()
    vi.stubEnv('OWNER_SECRET_KEY',config.ownerSecret)
    vi.stubEnv('OAUTH_CLIENT_SECRET','short-client-key')
    expect(getOAuthConfig()).toBeNull()
    vi.stubEnv('OAUTH_CLIENT_SECRET','')
    expect(getOAuthConfig()).toBeNull()
    vi.stubEnv('OAUTH_CLIENT_SECRET',config.ownerSecret)
    expect(getOAuthConfig()).toBeNull()
  })
})

describe('standard public OAuth metadata',()=>{
  it('advertises header bearer and the fixed canonical resource/authorization issuer',async()=>{
    const r=metadata.fetch(new Request(PROTECTED_RESOURCE_METADATA_URL))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({
      resource: RESOURCE, authorization_servers:[ISSUER],
      bearer_methods_supported:['header'], scopes_supported:[SCOPE],
    })
  })
  it('advertises pre-registered client auth, PKCE S256, and refresh without fake endpoints',async()=>{
    const r=metadata.fetch(new Request(AUTHORIZATION_SERVER_METADATA_URL))
    expect(r.status).toBe(200)
    const data=await r.json()
    expect(data).toMatchObject({
      issuer:ISSUER,authorization_endpoint:AUTHORIZE_ENDPOINT,token_endpoint:TOKEN_ENDPOINT,
      scopes_supported:[SCOPE],response_types_supported:['code'],code_challenge_methods_supported:['S256'],
      grant_types_supported:['authorization_code','refresh_token'],
      token_endpoint_auth_methods_supported:['client_secret_basic','client_secret_post'],
    })
    expect(data.registration_endpoint).toBeUndefined()
    expect(data.jwks_uri).toBeUndefined()
    expect(metadata.fetch(new Request(ISSUER+'/api/oauth-metadata?kind=resource')).status).toBe(200)
    expect(metadata.fetch(new Request(AUTHORIZATION_SERVER_METADATA_URL,{method:'POST'})).status).toBe(405)
    expect(metadata.fetch(new Request(ISSUER+'/api/oauth-metadata?kind=anything')).status).toBe(404)
  })
})
