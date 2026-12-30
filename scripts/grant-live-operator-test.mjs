import {existsSync} from 'node:fs';
import {createAccountStore} from '../backend/accounts/store.mjs';
import {runtimePaths} from '../backend/runtime-paths.mjs';

const [emailArgument,reference,...extra]=process.argv.slice(2);
const email=emailArgument?.trim().toLowerCase();
const operator=process.env.THUMBNAIL_PREVIEW_OPERATOR_EMAIL?.trim().toLowerCase();
if(extra.length||process.env.THUMBNAIL_DEPLOY_PROFILE!=='live'||!process.env.THUMBNAIL_DATA_DIR||
   !email||!/^\S+@\S+\.\S+$/.test(email)||!/^[-a-zA-Z0-9_]{8,80}$/.test(reference??'')||
   (operator&&operator!==email)){
 throw Error('Use the production server and its operator account: node scripts/grant-live-operator-test.mjs EMAIL REFERENCE');
}
const {accountDatabase}=runtimePaths();
if(!existsSync(accountDatabase))throw Error('Production account database was not found');
const store=createAccountStore({filename:accountDatabase,live:true});
try{
 const account=store.accountByEmail(email);
 if(!account||store.googleIdentity(account.id)?.email.toLowerCase()!==email)throw Error('Google-linked operator account was not found');
 const credits=store.billing.grantOperatorTest(account.id,reference);
 console.log(JSON.stringify({operatorTestCredit:true,available:credits.available}));
}finally{store.close();}
