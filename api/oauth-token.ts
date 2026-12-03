import { getOAuthConfig } from '../server/oauth-config.js'
import { issueAccessToken } from '../server/oauth-crypto.js'
import { exchangeCode, rotateRefresh } from '../server/oauth-store.js'
import { authenticateClient, clientBinding, form, methodNotAllowed, OAuthError, oauthFailure, oauthJson, tokenFields, tokenGrant } from '../server/oauth-flow.js'

export async function POST(request:Request):Promise<Response>{
 if(request.method!=='POST')return methodNotAllowed('POST')
 const config=getOAuthConfig()
 if(!config)return oauthFailure(new OAuthError('temporarily_unavailable',503))
 try{
  if(new URL(request.url).search)throw new OAuthError('invalid_request')
  const v=await form(request,tokenFields)
  authenticateClient(request,v,config)
  const grant=tokenGrant(v)
  const context={clientId:config.clientId,clientBinding:clientBinding(config),resource:grant.resource}
  const result=grant.type==='authorization_code'
   ?await exchangeCode({...context,code:grant.code,redirectUri:grant.redirectUri,challenge:grant.challenge})
   :await rotateRefresh({...context,refreshToken:grant.refreshToken})
  if(!result)throw new OAuthError('invalid_grant')
  return oauthJson({...issueAccessToken(config),refresh_token:result.refreshToken})
 }catch(error){return oauthFailure(error)}
}
