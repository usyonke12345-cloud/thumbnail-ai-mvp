import {readFile,writeFile,mkdir,rename,unlink,stat} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {parseGoogleClientDocument,defaultGoogleCredentialsFile} from '../backend/accounts/google-config.mjs';
export class GoogleSetupError extends Error {}
export async function importGoogleClient({filename,origin='http://127.0.0.1:3004',destination=defaultGoogleCredentialsFile}={}){
 let text;try{if((await stat(filename)).size>16384)throw Error();text=await readFile(filename,'utf8');}catch{throw new GoogleSetupError('Choose the downloaded OAuth Web client JSON file (16 KiB or smaller).');}
 let value;try{value=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw new GoogleSetupError('The selected file is not valid OAuth client JSON. No settings were changed.');}
 let config;try{config=parseGoogleClientDocument(value,origin);}catch(error){throw new GoogleSetupError(error.message+' No settings were changed.');}
 const directory=dirname(destination),temporary=destination+'.tmp-'+randomUUID();await mkdir(directory,{recursive:true,mode:0o700});
 try{await writeFile(temporary,JSON.stringify({web:{client_id:config.clientId,client_secret:config.clientSecret,redirect_uris:[config.redirectUri]}},null,2)+'\n',{flag:'wx',mode:0o600});await rename(temporary,destination);}finally{await unlink(temporary).catch(()=>{});}
 return {saved:true,callbackUrl:config.redirectUri};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),values=new Map();for(let i=0;i<args.length;i+=2)values.set(args[i],args[i+1]);
 try{if(!values.get('--file')||[...values.keys()].some(key=>!['--file','--origin'].includes(key)))throw new GoogleSetupError('Select a downloaded Google OAuth client JSON file.');const result=await importGoogleClient({filename:values.get('--file'),origin:values.get('--origin')??'http://127.0.0.1:3004'});console.log('Google login settings saved privately. Other API keys and generation limits were preserved.');console.log('Return to the account page and reload it. No image was generated.');console.log('Authorized callback: '+result.callbackUrl);}catch(error){console.error(error instanceof GoogleSetupError?error.message:'The settings could not be saved. Existing settings were preserved.');process.exitCode=1;}
}
