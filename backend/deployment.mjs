import {mkdir,open,unlink} from 'node:fs/promises';
import {isAbsolute,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {runtimePaths} from './runtime-paths.mjs';
import {createAccountStore} from './accounts/store.mjs';
import {createAccountService} from './accounts/service.mjs';
import {createGoogleLogin} from './accounts/google.mjs';
import {readGoogleConfiguration} from './accounts/google-config.mjs';
import {createBillingService} from './billing/service.mjs';
import {createPaidGeneration} from './generation/paid.mjs';
import {readStripeLiveConfiguration,readStripeTestConfiguration} from './billing/config.mjs';
import {createReferenceStore} from './references/store.mjs';
import {readSupportContact} from './support-contact.mjs';
import {maintainAccounts} from './accounts/retention.mjs';
import {createOperatorPreview} from './operator-preview.mjs';
import {ApiError} from '../shared/contracts.mjs';
const sourceRoot=fileURLToPath(new URL('../',import.meta.url)),inside=(root,path)=>{const r=relative(root,path);return r===''||!r.startsWith('..'+sep)&&r!=='..'&&!isAbsolute(r);};
export function deploymentConfiguration(env=process.env){
 const profile=env.THUMBNAIL_DEPLOY_PROFILE;
 if(!['preview','live'].includes(profile))throw Error('Set the deployment profile explicitly.');
 if(env.THUMBNAIL_ACCOUNTS_ENABLED!=='true'||env.THUMBNAIL_ALLOW_LOCAL_DEV!=='false')throw Error('Deployment requires accounts enabled and local development access disabled.');
 const configuredOrigin=env.THUMBNAIL_ACCOUNT_ORIGIN??(env.RENDER==='true'?env.RENDER_EXTERNAL_URL:undefined);
 let origin;try{origin=new URL(configuredOrigin);}catch{throw Error('Set the exact public HTTPS origin.');}
 if(origin.origin!==configuredOrigin||origin.protocol!=='https:'||origin.username||origin.password||['localhost','127.0.0.1','[::1]'].includes(origin.hostname))throw Error('Set the exact public HTTPS origin without a path.');
 if(!env.THUMBNAIL_DATA_DIR)throw Error('Set THUMBNAIL_DATA_DIR to an absolute directory on persistent storage.');
 const paths=runtimePaths(env);
 if(paths.root===resolve(sourceRoot)||['frontend','backend','assets','shared','scripts','node_modules','.git'].some(part=>inside(resolve(sourceRoot,part),paths.root)))throw Error('Private data must be outside the application source and public assets.');
 if(env.OPENAI_IMAGE_ENABLED!==undefined&&env.OPENAI_IMAGE_ENABLED!=='false'||env.GENERATION_PROVIDER!==undefined&&env.GENERATION_PROVIDER!=='mock')throw Error('The preview deployment keeps general paid generation disabled.');
 const port=Number(env.PORT??8080),host=env.HOST??'0.0.0.0';if(!Number.isInteger(port)||port<1||port>65535||!['0.0.0.0','127.0.0.1','::'].includes(host))throw Error('Invalid deployment host or port.');
 return {profile,origin:origin.origin,host,port,paths};
}
export async function inspectDeployment({env=process.env,requireIntegrations=true}={}){
 const config=deploymentConfiguration(env);
 const google=await readGoogleConfiguration({origin:config.origin,env});
 if(config.profile==='live'){
  if(!google)throw Error('Google login is required.');
  readStripeLiveConfiguration(env);
  if(!readSupportContact(env))throw Error('Configure the public seller name and support email.');
  const key=(env.THUMBNAIL_LIVE_IMAGE_API_KEY??env.THUMBNAIL_PREVIEW_IMAGE_API_KEY)?.trim();
  if(!/^sk-(?!live_|test_)[A-Za-z0-9_-]{8,509}$/.test(key??''))throw Error('Set a valid image generation key.');
  return {...config,googleReady:true,stripeTestReady:false,operatorPreviewConfigured:false,livePaymentsEnabled:true,paidGenerationEnabled:true};
 }
 const stripe=await readStripeTestConfiguration({env});
 const googleReady=!!google,stripeTestReady=!!stripe?.webhookSecret;
 if(requireIntegrations&&!googleReady)throw Error('Configure Google OAuth for the public origin.');
 if(requireIntegrations&&!stripeTestReady)throw Error('Configure a Stripe TEST key and the signing secret of the public webhook endpoint.');
 const operatorEmail=env.THUMBNAIL_PREVIEW_OPERATOR_EMAIL?.trim().toLowerCase();
 const operatorKey=env.THUMBNAIL_PREVIEW_IMAGE_API_KEY?.trim();
 const operatorPreviewConfigured=!!(googleReady&&operatorEmail&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(operatorEmail)&&operatorKey&&/^sk-[A-Za-z0-9_-]{8,509}$/.test(operatorKey));
 return {...config,googleReady,stripeTestReady,operatorPreviewConfigured,livePaymentsEnabled:false,paidGenerationEnabled:false};
}
export async function startDeployment({env=process.env,listen=true,fetchImage,makeStripe}={}){
 const config=await inspectDeployment({env,requireIntegrations:false});await mkdir(config.paths.root,{recursive:true,mode:0o700});
 const probe=resolve(config.paths.root,'.write-check-'+randomUUID());const handle=await open(probe,'wx',0o600);try{await handle.writeFile('private-storage-check');}finally{await handle.close();await unlink(probe);}
 const live=config.profile==='live';
 const accounts=createAccountService({origin:config.origin,store:createAccountStore({filename:config.paths.accountDatabase,live}),allowLocalDevelopment:false});
 let timer,maintenance=Promise.resolve();
 try{
  const {makeServer}=await import('./server.mjs'),disabled=async()=>{throw new ApiError(503,'PAID_GENERATION_DISABLED','公開準備用の環境です。画像生成は未有効です。');};
  const operatorPreview=config.operatorPreviewConfigured?await createOperatorPreview({accounts,root:config.paths.root,email:env.THUMBNAIL_PREVIEW_OPERATOR_EMAIL.trim().toLowerCase(),apiKey:env.THUMBNAIL_PREVIEW_IMAGE_API_KEY.trim(),fetchImage}):null;
  if(config.operatorPreviewConfigured&&!operatorPreview)console.warn('Operator image preview inactive: configure the email of a signed-in Google-linked account.');
  const paid=live?createPaidGeneration({accounts,root:config.paths.root,fetchImage,qualityEnabled:env.THUMBNAIL_QUALITY_REVIEW_ENABLED!=='false',apiKey:(env.THUMBNAIL_LIVE_IMAGE_API_KEY??env.THUMBNAIL_PREVIEW_IMAGE_API_KEY).trim()}):null;
  const server=makeServer({
   accounts,operatorPreview,paid,complete:paid?.complete??operatorPreview?.complete??disabled,batchComplete:paid?.batchComplete??disabled,supportContact:readSupportContact(env),
   referenceLibrary:createReferenceStore({root:config.paths.references}),
   googleLoginFactory:()=>createGoogleLogin({accounts,readConfiguration:()=>readGoogleConfiguration({origin:config.origin,env})}),
   billingFactory:()=>createBillingService({
    accounts,makeStripe,checkCapacity:paid?.capacity,
    readConfiguration:async()=>{
     if(live)return readStripeLiveConfiguration(env);
     const stripe=await readStripeTestConfiguration({env});
     return stripe?.webhookSecret?stripe:null;
    }
   })
  });
  if(listen){
   const maintain=()=>maintainAccounts({directory:join(config.paths.root,'account-backups'),database:config.paths.accountDatabase,store:accounts.store});
   await maintain();
   await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(config.port,config.host,resolve);});
   timer=setInterval(()=>{maintenance=maintenance.then(maintain).catch(()=>console.error('Account backup maintenance failed. Check the private storage.'));},60*60*1000);
   timer.unref();
  }
  return {server,accounts,config:{...config,operatorPreviewEnabled:!!operatorPreview},async close(){clearInterval(timer);if(server.listening)await new Promise(resolve=>server.close(resolve));await maintenance;accounts.close();}};
 }catch(error){accounts.close();throw error;}
}
