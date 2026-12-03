import { getOAuthConfig } from '../server/oauth-config.js'
import { safeEqual } from '../server/oauth-crypto.js'
import { issueCode } from '../server/oauth-store.js'
import { authorizationRequest, confirmPending, consentPage, consentRedirect, form, methodNotAllowed, OAuthError, prepareConsent } from '../server/oauth-flow.js'

const consentFields=new Set(['pending','owner_key','decision'])
export async function GET(request:Request):Promise<Response>{
 if(request.method!=='GET')return methodNotAllowed('GET, POST')
 const config=getOAuthConfig()
 if(!config)return consentPage(undefined,{status:503})
 try {
  const auth=authorizationRequest(request,config)
  const {pending,cookie}=prepareConsent(auth,config)
  return consentPage(pending,{cookie})
 }catch(error){
  return consentPage(undefined,{status:error instanceof OAuthError?error.status:400,error:true})
 }
}
export async function POST(request:Request):Promise<Response>{
 if(request.method!=='POST')return methodNotAllowed('GET, POST')
 const config=getOAuthConfig()
 if(!config)return consentPage(undefined,{status:503})
 try{
  // Authorization parameters are accepted only on GET, never as an alternate POST source.
  if(new URL(request.url).search)throw new OAuthError('invalid_request')
  const v=await form(request,consentFields)
  const pending=v.get('pending'), decision=v.get('decision')
  if(!pending||(decision!=='approve'&&decision!=='deny'))throw new OAuthError('invalid_request')
  const auth=confirmPending(request,pending,config)
  if(decision==='deny')return consentRedirect(auth,{error:'access_denied'})
  const key=v.get('owner_key')
  if(!key||key.length>2048||!safeEqual(key,config.ownerSecret))return consentPage(pending,{status:401,invalidOwner:true})
  return consentRedirect(auth,{code:await issueCode(auth.grant)})
 }catch(error){
  return consentPage(undefined,error instanceof OAuthError?{status:error.status,error:true}:{status:503})
 }
}
