/** Deployment identity is fixed so untrusted Host/forwarding headers cannot change the issuer. */
export const ISSUER = 'https://handledger.vercel.app'
export const RESOURCE = ISSUER + '/mcp'
export const AUTHORIZE_ENDPOINT = ISSUER + '/oauth/authorize'
export const TOKEN_ENDPOINT = ISSUER + '/oauth/token'
export const PROTECTED_RESOURCE_METADATA_URL = ISSUER + '/.well-known/oauth-protected-resource/mcp'
export const AUTHORIZATION_SERVER_METADATA_URL = ISSUER + '/.well-known/oauth-authorization-server'
export const SCOPE = 'mcp:read'
const MIN_OAUTH_SECRET_CHARS = 32

export interface OAuthConfig {
  ownerSecret: string
  clientId: string
  clientSecret: string
}

function validEnvironmentValue(value: string | undefined, max: number, min = 1): value is string {
  return typeof value === 'string' && value.length <= max && Array.from(value).length >= min &&
    value === value.trim() && !/[\x00-\x1f\x7f]/.test(value)
}

/** Returns null until every server-only credential has been configured. */
export function getOAuthConfig(): OAuthConfig | null {
  const ownerSecret = process.env.OWNER_SECRET_KEY
  const clientId = process.env.OAUTH_CLIENT_ID
  const clientSecret = process.env.OAUTH_CLIENT_SECRET
  // JWT signatures permit offline guesses; weak legacy keys must not unlock OAuth issuance.
  if (!validEnvironmentValue(ownerSecret,2048,MIN_OAUTH_SECRET_CHARS) || !validEnvironmentValue(clientId,256) ||
      !validEnvironmentValue(clientSecret,2048,MIN_OAUTH_SECRET_CHARS)) return null
  if (ownerSecret===clientSecret || ownerSecret===clientId || clientSecret===clientId) return null
  return {ownerSecret,clientId,clientSecret}
}
