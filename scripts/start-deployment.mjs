import {inspectDeployment,startDeployment} from '../backend/deployment.mjs';
try{
 if(process.argv.includes('--check')){const config=await inspectDeployment();console.log(JSON.stringify({configurationValid:true,profile:config.profile,googleConfigured:config.googleReady,stripeTestConfigured:config.stripeTestReady,livePaymentsEnabled:false,paidGenerationEnabled:false,persistentDirectoryMustBeMounted:true},null,2));}
 else{const app=await startDeployment();console.log('Samune Kobo preview server started. Live sales and paid generation are disabled.');let closing=false;for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{if(closing)return;closing=true;const deadline=setTimeout(()=>process.exit(1),20000);deadline.unref();try{await app.close();clearTimeout(deadline);process.exitCode=0;}catch{process.exitCode=1;}});}
}catch(error){console.error(error.message);process.exitCode=1;}
