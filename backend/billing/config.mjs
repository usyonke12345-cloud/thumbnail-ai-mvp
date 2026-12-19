import {readFile} from 'node:fs/promises';
import {runtimePaths} from '../runtime-paths.mjs';
export const defaultStripeTestFile=runtimePaths().stripeTest;
export function validateStripeTestConfiguration(value){
 if(!value||Array.isArray(value)||Object.keys(value).some(key=>!['secretKey','webhookSecret'].includes(key))||typeof value.secretKey!=='string'||! /^(sk|rk)_test_[A-Za-z0-9]+$/.test(value.secretKey)||value.secretKey.length>512)throw Error('Use a Stripe test secret key starting with sk_test_ or rk_test_. Live keys and publishable keys are not accepted.');
 if(value.webhookSecret!==undefined&&(typeof value.webhookSecret!=='string'||!/^whsec_[A-Za-z0-9]+$/.test(value.webhookSecret)||value.webhookSecret.length>512))throw Error('Use the test webhook signing secret starting with whsec_.');
 return {secretKey:value.secretKey,...(value.webhookSecret?{webhookSecret:value.webhookSecret}:{})};
}
export async function readStripeTestConfiguration({env=process.env,filename=runtimePaths(env).stripeTest}={}){
 if(env.STRIPE_TEST_SECRET_KEY)return validateStripeTestConfiguration({secretKey:env.STRIPE_TEST_SECRET_KEY,...(env.STRIPE_TEST_WEBHOOK_SECRET?{webhookSecret:env.STRIPE_TEST_WEBHOOK_SECRET}:{})});
 let text;try{text=await readFile(filename,'utf8');}catch(error){if(error.code==='ENOENT')return null;throw Error('Test payment settings are unavailable.');}
 if(Buffer.byteLength(text)>4096)throw Error('Invalid test payment settings.');let value;try{value=JSON.parse(text);}catch{throw Error('Invalid test payment settings.');}return validateStripeTestConfiguration(value);
}

export function readStripeLiveConfiguration(env) {
 const secretKey=env.STRIPE_LIVE_SECRET_KEY?.trim();
 const webhookSecret=env.STRIPE_LIVE_WEBHOOK_SECRET?.trim();
 if(!/^(sk|rk)_live_[a-zA-Z0-9]{12,500}$/.test(secretKey??'') ||
    !/^whsec_[a-zA-Z0-9]{12,500}$/.test(webhookSecret??'') ||
    webhookSecret===env.STRIPE_TEST_WEBHOOK_SECRET?.trim())
  throw Error('A live Stripe key and a distinct live signing secret are required.');
 return {secretKey,webhookSecret};
}
