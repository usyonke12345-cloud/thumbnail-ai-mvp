import test from 'node:test';
import assert from 'node:assert/strict';
import {createBillingService} from '../backend/billing/service.mjs';

const origin='https://example.test';
const events=['checkout.session.completed','checkout.session.expired','charge.refunded','charge.dispute.created'];
function fixture(){
 const log=[];
 const account={charges_enabled:true,capabilities:{card_payments:'active'}};
 const hook={url:origin+'/api/v1/billing/stripe/webhook',livemode:true,status:'enabled',enabled_events:events};
 const stripe={accounts:{retrieve:async()=>account},webhookEndpoints:{list:async()=>({data:[hook]})}};
 let now=0;
 const store={billing:{live:true,summary:()=>({}),balance:()=>({})}};
 const service=createBillingService({
  accounts:{origin,store,requireUser:()=>({id:'private-user'})},clock:()=>now,
  readConfiguration:()=>({secretKey:'rk_live_SYNTHETIC',webhookSecret:'whsec_SYNTHETIC'}),
  makeStripe:()=>stripe,reportSales:line=>log.push(line),
  checkCapacity:()=>{if(now<0)throw Error('private-path');}
 });
 return {account,hook,stripe,log,status:()=>service.status({}),advance:ms=>{now+=ms;}};
}
test('live readiness logs fixed reasons privately, suppresses duplicates, and recovers without restarting',async()=>{
 const f=fixture();
 f.account.charges_enabled=false;
 f.account.capabilities.card_payments='pending';
 f.hook.enabled_events=events.slice(1);
 const blocked=await f.status();
 assert.equal(blocked.livePaymentsEnabled,false);
 assert.equal(blocked.configured,false);
 assert.doesNotMatch(JSON.stringify(blocked),/CHARGES_DISABLED|WEBHOOK_EVENTS_MISSING|private-user|SYNTHETIC/);
 await f.status();
 assert.deepEqual(f.log,['[Samune billing] CHARGES_DISABLED CARD_NOT_ACTIVE WEBHOOK_EVENTS_MISSING']);
 f.account.charges_enabled=true;
 f.account.capabilities.card_payments='active';
 f.hook.enabled_events=events;
 assert.equal((await f.status()).livePaymentsEnabled,true);
 assert.equal(f.log.at(-1),'[Samune billing] READY');
 f.hook.status='disabled';
 f.advance(60_001);
 assert.equal((await f.status()).livePaymentsEnabled,false);
 assert.equal(f.log.at(-1),'[Samune billing] WEBHOOK_DISABLED');
 f.hook.livemode=false;
 assert.equal((await f.status()).livePaymentsEnabled,false);
 assert.equal(f.log.at(-1),'[Samune billing] WEBHOOK_URL_NOT_FOUND');
});
test('read failures never expose provider messages, signing secrets, IDs, or error text',async()=>{
 const f=fixture();
 const deny=code=>async()=>{throw Object.assign(Error('sensitive data'),{statusCode:code});};
 f.stripe.accounts.retrieve=deny(401);
 f.stripe.webhookEndpoints.list=deny(403);
 assert.equal((await f.status()).livePaymentsEnabled,false);
 f.stripe.accounts.retrieve=deny('untrusted value');
 f.stripe.webhookEndpoints.list=deny(429);
 assert.equal((await f.status()).livePaymentsEnabled,false);
 assert.deepEqual(f.log,['[Samune billing] ACCOUNT_401 WEBHOOK_403','[Samune billing] ACCOUNT_UNAVAILABLE WEBHOOK_429']);
});
test('storage still blocks new sales even during the successful readiness cache',async()=>{
 const f=fixture();
 assert.equal((await f.status()).livePaymentsEnabled,true);
 f.advance(-1);
 assert.equal((await f.status()).livePaymentsEnabled,false);
 assert.deepEqual(f.log,['[Samune billing] READY','[Samune billing] STORAGE_UNAVAILABLE']);
});
