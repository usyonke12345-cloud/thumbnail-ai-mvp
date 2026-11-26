import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
export function priceScenario({priceYen=1000,images=10,attemptCostYen,successRate=.9,cardFeeRate=.036,otherPackCostYen=0}={}){
 for(const value of [priceYen,images,attemptCostYen,successRate,cardFeeRate,otherPackCostYen])if(!Number.isFinite(value)||value<0)throw Error('Supply finite nonnegative price and cost assumptions.');
 if(!Number.isSafeInteger(images)||images<1||successRate<=0||successRate>1||cardFeeRate>=1)throw Error('Invalid image count, success rate or card fee rate.');
 const cardFeeYen=priceYen*cardFeeRate,expectedGenerationCostYen=images/successRate*attemptCostYen;
 return {assumptions:{priceYen,images,attemptCostYen,successRate,cardFeeRate,otherPackCostYen},cardFeeYen,expectedGenerationCostYen,amountBeforeOtherExpensesYen:priceYen-cardFeeYen-expectedGenerationCostYen-otherPackCostYen,measured:false};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 console.log('ASSUMPTIONS ONLY — actual API unit cost is not measured. Not a formal price or profit forecast.');
 console.log(JSON.stringify([20,40,60].map(attemptCostYen=>priceScenario({attemptCostYen})),null,2));
}
