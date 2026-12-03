import { AUTHORIZE_ENDPOINT, ISSUER, RESOURCE, SCOPE, TOKEN_ENDPOINT } from '../server/oauth-config.js'

const resourceMetadata = {
  resource: RESOURCE,
  authorization_servers: [ISSUER],
  bearer_methods_supported: ['header'],
  scopes_supported: [SCOPE],
}
const authorizationMetadata = {
  issuer: ISSUER,
  authorization_endpoint: AUTHORIZE_ENDPOINT,
  token_endpoint: TOKEN_ENDPOINT,
  scopes_supported: [SCOPE],
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code','refresh_token'],
  token_endpoint_auth_methods_supported: ['client_secret_basic','client_secret_post'],
  code_challenge_methods_supported: ['S256'],
  client_id_metadata_document_supported: false,
  authorization_response_iss_parameter_supported: true,
}
const headers = {
  'Content-Type':'application/json; charset=utf-8',
  'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff',
}
function fetch(request:Request): Response {
  if (request.method!=='GET') return new Response(null,{status:405,headers:{...headers,Allow:'GET'}})
  const url=new URL(request.url)
  const kind=url.searchParams.get('kind') ??
    (url.pathname==='/.well-known/oauth-authorization-server' ? 'authorization' :
      url.pathname==='/.well-known/oauth-protected-resource/mcp' || url.pathname==='/.well-known/oauth-protected-resource' ? 'resource' : '')
  if (kind==='resource') return Response.json(resourceMetadata,{headers})
  if (kind==='authorization') return Response.json(authorizationMetadata,{headers})
  return Response.json({error:'not_found'},{status:404,headers})
}
export default {fetch}
