import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {plans} from '../backend/billing/catalog.mjs';
export function priceScenario({priceYen=1000,images=10,attemptCostYen,successRate=.9,cardFeeRate=.036,otherPackCostYen=0}={}){
 for(const value of [priceYen,images,attemptCostYen,successRate,cardFeeRate,otherPackCostYen])if(!Number.isFinite(value)||value<0)throw Error('Supply finite nonnegative price and cost assumptions.');
 if(!Number.isSafeInteger(images)||images<1||successRate<=0||successRate>1||cardFeeRate>=1)throw Error('Invalid image count, success rate or card fee rate.');
 const cardFeeYen=priceYen*cardFeeRate,expectedGenerationCostYen=images/successRate*attemptCostYen;
 return {assumptions:{priceYen,images,attemptCostYen,successRate,cardFeeRate,otherPackCostYen},cardFeeYen,expectedGenerationCostYen,amountBeforeOtherExpensesYen:priceYen-cardFeeYen-expectedGenerationCostYen-otherPackCostYen,measured:false};
}

// OpenAI's calculator for GPT-Image-2.6, medium, 1536×864, standard output.
const imageOutputUsd=0.02772;

export function usdPlanScenario({priceUsd,imagesPerPeriod,periods=1,paymentFeeRate=.036}){
 if(!Number.isFinite(priceUsd)||priceUsd<=0||!Number.isSafeInteger(imagesPerPeriod)||imagesPerPeriod<1||
    !Number.isSafeInteger(periods)||periods<1||!Number.isSafeInteger(imagesPerPeriod*periods)||
    !Number.isFinite(paymentFeeRate)||paymentFeeRate<0||paymentFeeRate>=1){
  throw new Error('Supply a positive price, whole image and period counts, and a valid payment fee.');
 }
 const totalImages=imagesPerPeriod*periods;
 const afterPaymentFeeUsd=priceUsd*(1-paymentFeeRate);
 const estimatedOutputOnlyUsd=totalImages*imageOutputUsd;
 return {priceUsd,imagesPerPeriod,periods,totalImages,paymentFeeRate,afterPaymentFeeUsd,
  maxTotalCostPerImageUsd:afterPaymentFeeUsd/totalImages,estimatedOutputOnlyUsd,
  afterPaymentAndOutputUsd:afterPaymentFeeUsd-estimatedOutputOnlyUsd};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.includes('--usd')){
  const proposed=[{priceUsd:1,imagesPerPeriod:15},{priceUsd:10,imagesPerPeriod:200},
   {priceUsd:45,imagesPerPeriod:300,periods:6},{priceUsd:100,imagesPerPeriod:300,periods:12}];
  const alternative=[{priceUsd:1,imagesPerPeriod:15},{priceUsd:10,imagesPerPeriod:100},
   {priceUsd:45,imagesPerPeriod:75,periods:6},{priceUsd:80,imagesPerPeriod:75,periods:12}];
  console.log(JSON.stringify({measured:false,imageOutputUsd,
   feeScenarios:[.036,.056].map(paymentFeeRate=>({paymentFeeRate,
    testCatalog:plans.map(plan=>({id:plan.id,...usdPlanScenario({
     priceUsd:plan.amount/100,imagesPerPeriod:plan.credits,periods:plan.months||1,paymentFeeRate
    })})),
    proposed:proposed.map(plan=>usdPlanScenario({...plan,paymentFeeRate})),
    alternative:alternative.map(plan=>usdPlanScenario({...plan,paymentFeeRate}))}))},null,2));
 }else{
  console.log('ASSUMPTIONS ONLY — actual API unit cost is not measured. Not a formal price or profit forecast.');
  console.log(JSON.stringify([20,40,60].map(attemptCostYen=>priceScenario({attemptCostYen})),null,2));
 }
}
