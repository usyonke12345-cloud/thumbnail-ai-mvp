import {readFile} from 'node:fs/promises';
import {runtimePaths} from '../runtime-paths.mjs';

export const defaultGoogleCredentialsFile=runtimePaths().googleCredentials;
export function googleCallbackUrl(origin){const url=new URL(origin);if(url.origin!==origin||!['http:','https:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.protocol!=='https:')throw Error('Use the exact account origin.');return origin+'/api/v1/account/google/callback';}
function credentials(clientId,clientSecret,origin){
 if(typeof clientId!=='string'||!/^[-a-zA-Z0-9_]{8,220}\.apps\.googleusercontent\.com$/.test(clientId)||typeof clientSecret!=='string'||clientSecret.length<8||clientSecret.length>1024||/[\x00-\x20\x7f]/.test(clientSecret))throw Error('Use a downloaded Web application OAuth client JSON, not a YouTube API key.');
 return {clientId,clientSecret,redirectUri:googleCallbackUrl(origin)};
}
export function parseGoogleClientDocument(value,origin){
 const web=value?.web;if(!web||value.installed)throw Error('Select Web application when creating the OAuth client.');
 const config=credentials(web.client_id,web.client_secret,origin);
 if(!Array.isArray(web.redirect_uris)||!web.redirect_uris.includes(config.redirectUri))throw Error('Add this exact authorized redirect URI in Google Cloud: '+config.redirectUri);
 return config;
}
export async function readGoogleConfiguration({origin,env=process.env,filename=runtimePaths(env).googleCredentials}={}){
 if(env.GOOGLE_OAUTH_CLIENT_ID||env.GOOGLE_OAUTH_CLIENT_SECRET)return credentials(env.GOOGLE_OAUTH_CLIENT_ID,env.GOOGLE_OAUTH_CLIENT_SECRET,origin);
 let text;try{text=await readFile(filename,'utf8');}catch(error){if(error.code==='ENOENT')return null;throw Error('Google login configuration is unavailable.');}
 if(Buffer.byteLength(text)>16384)throw Error('Google login configuration is invalid.');
 let document;try{document=JSON.parse(text);}catch{throw Error('Use a downloaded OAuth client JSON file.');}
 return parseGoogleClientDocument(document,origin);
}
