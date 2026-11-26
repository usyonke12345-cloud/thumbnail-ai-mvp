import {writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {defaultStripeTestFile,validateStripeTestConfiguration} from '../backend/billing/config.mjs';

export async function importStripeTest({value,destination=defaultStripeTestFile,fetchImpl=fetch}={}){
 const config=validateStripeTestConfiguration(value);
 let response,balance;try{response=await fetchImpl('https://api.stripe.com/v1/balance',{headers:{Authorization:'Bearer '+config.secretKey},signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error();balance=await response.json();}catch{throw Error('Stripe could not verify the test key. Existing settings were kept. Copy the test secret key again.');}
 if(balance?.object!=='balance'||balance.livemode!==false)throw Error('Stripe did not confirm a test environment. Existing settings were kept.');
 const temporary=destination+'.tmp-'+randomUUID();await mkdir(dirname(destination),{recursive:true,mode:0o700});
 try{await writeFile(temporary,JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});await rename(temporary,destination);}finally{await unlink(temporary).catch(()=>{});}
 return {saved:true,mode:'test',webhookConfigured:!!config.webhookSecret};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{let raw='';for await(const chunk of process.stdin){raw+=chunk;if(Buffer.byteLength(raw)>4096)throw Error('Settings input is too long.');}let value;try{value=JSON.parse(raw.replace(/^\uFEFF/,''));}catch{throw Error('Settings input is invalid. No file was changed.');}const result=await importStripeTest({value});console.log('Stripe TEST key saved. No payment was created.');console.log(result.webhookConfigured?'Test webhook secret saved.':'Webhook is not configured yet. Checkout return checks are available.');}
 catch(error){console.error(error.message);process.exitCode=1;}
}
