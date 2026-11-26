import {createAccountStore} from '../backend/accounts/store.mjs';
import {defaultAccountDatabase} from '../backend/accounts/service.mjs';
const [action,...arguments_]=process.argv.slice(2),args=new Map();for(let i=0;i<arguments_.length;i+=2){if(!arguments_[i].startsWith('--')||arguments_[i+1]===undefined)throw Error('Use named argument pairs');args.set(arguments_[i].slice(2),arguments_[i+1]);}
if(!['grant','inspect','refund-unknown'].includes(action)||[...args.keys()].some(key=>!['email','quantity','reference','job'].includes(key)))throw Error('Use inspect --email EMAIL; grant --email EMAIL --quantity N --reference UNIQUE; or refund-unknown --job ID after verifying its outcome.');
const store=createAccountStore({filename:defaultAccountDatabase});try{store.recoverStale();
 if(action==='refund-unknown'){if(!/^[a-f0-9-]{36}$/.test(args.get('job')??''))throw Error('A job ID is required');console.log(JSON.stringify(store.refundUnknown(args.get('job'))));}
 else{const user=store.accountByEmail((args.get('email')??'').trim().toLowerCase());if(!user)throw Error('Account not found');if(action==='grant')console.log(JSON.stringify(store.grant(user.id,Number(args.get('quantity')),args.get('reference'))));else console.log(JSON.stringify({userId:user.id,credits:store.balance(user.id),jobs:store.history(user.id).jobs},null,2));}
}finally{store.close();}
