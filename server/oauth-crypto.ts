import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ISSUER, RESOURCE, SCOPE, type OAuthConfig } from './oauth-config.js'

const secretDigest = (value: string) => createHash('sha256').update(value,'utf8').digest()
/** Fixed-length comparison even for two strings of different lengths. */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(secretDigest(a),secretDigest(b))
}

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60
const TOKEN_USE = 'access'
const TOKEN_TYPE = 'at+jwt'
const FORMAT_VERSION = 1
const HEADER = {alg:'HS256',typ:TOKEN_TYPE} as const
const b64 = (x: unknown) => Buffer.from(JSON.stringify(x),'utf8').toString('base64url')

type Claims = {
  iss: typeof ISSUER; aud: typeof RESOURCE; sub: 'owner'; scope: typeof SCOPE;
  iat: number; exp: number; client_id: string; jti: string; token_use: typeof TOKEN_USE;
  cfg: string; v: typeof FORMAT_VERSION;
}
export interface AccessTokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  scope: typeof SCOPE;
}
function clientBinding(config: OAuthConfig): string {
  // A plain hash of a client secret would disclose an offline verification target.
  // This MAC is keyed by the independent owner secret and invalidates on rotation.
  return createHmac('sha256',config.ownerSecret)
    .update('handledger:oauth:access-client-binding:v1\0')
    .update(JSON.stringify([config.clientId,config.clientSecret]))
    .digest('base64url')
}
const signature = (input:string,config:OAuthConfig) => createHmac('sha256',config.ownerSecret).update(input,'ascii').digest()
export function issueAccessToken(config: OAuthConfig, now = Date.now()): AccessTokenResponse {
  const iat = Math.floor(now / 1000)
  if (!Number.isSafeInteger(iat) || iat <= 0 || !Number.isSafeInteger(iat + ACCESS_TOKEN_TTL_SECONDS)) {
    throw new Error('Invalid access token timestamp.')
  }
  const claims: Claims = {
    iss:ISSUER,aud:RESOURCE,sub:'owner',scope:SCOPE,iat,exp:iat+ACCESS_TOKEN_TTL_SECONDS,
    client_id:config.clientId,jti:randomBytes(16).toString('base64url'),token_use:TOKEN_USE,
    cfg:clientBinding(config),v:FORMAT_VERSION,
  }
  const unsigned = b64(HEADER)+'.'+b64(claims)
  return {
    access_token:unsigned+'.'+signature(unsigned,config).toString('base64url'),
    token_type:'Bearer',expires_in:ACCESS_TOKEN_TTL_SECONDS,scope:SCOPE,
  }
}
const strictB64 = /^[A-Za-z0-9_-]+$/
function decode(segment:string, maxChars:number): Buffer|null {
  if (segment.length===0 || segment.length>maxChars || !strictB64.test(segment)) return null
  const buf=Buffer.from(segment,'base64url')
  return buf.toString('base64url')===segment ? buf : null
}
function decodeObject(segment:string, maxChars:number): Record<string,unknown>|null {
  const bytes = decode(segment,maxChars)
  if (!bytes) return null
  try {
    const o:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    return o!==null && typeof o==='object' && !Array.isArray(o) ? o as Record<string,unknown> : null
  } catch { return null }
}

/** Accepts only HandLedger OAuth access JWTs for the configured client, MCP resource, and scope. */
export function verifyAccessToken(token:string, config:OAuthConfig, now=Date.now()): boolean {
  if (typeof token!=='string' || token.length>4096 || !Number.isFinite(now)) return false
  const parts=token.split('.')
  if (parts.length!==3) return false
  const [h,p,s]=parts
  const mac=decode(s,43)
  if (!mac || mac.length!==32 || !timingSafeEqual(mac,signature(h+'.'+p,config))) return false
  const header=decodeObject(h,128), claim=decodeObject(p,3000)
  if (!header || Object.keys(header).length!==2 ||
      header.alg!=='HS256' || header.typ!==TOKEN_TYPE || !claim) return false
  if (claim.iss!==ISSUER || claim.aud!==RESOURCE || claim.sub!=='owner' || claim.scope!==SCOPE ||
      claim.token_use!==TOKEN_USE || claim.v!==FORMAT_VERSION) return false
  if (typeof claim.client_id!=='string' || !safeEqual(claim.client_id,config.clientId) ||
      typeof claim.cfg!=='string' || !safeEqual(claim.cfg,clientBinding(config)) ||
      typeof claim.jti!=='string' || decode(claim.jti,22)?.length!==16) return false
  if (typeof claim.iat!=='number' || !Number.isSafeInteger(claim.iat) ||
      typeof claim.exp!=='number' || !Number.isSafeInteger(claim.exp)) return false
  const t = Math.floor(now/1000)
  const ttl=claim.exp-claim.iat
  return claim.iat>0 && claim.iat<=t && claim.exp>t && ttl>0 && ttl<=ACCESS_TOKEN_TTL_SECONDS
}
