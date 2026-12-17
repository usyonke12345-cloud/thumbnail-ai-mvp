import {ApiError} from '../../shared/contracts.mjs';
import {readAccountJson} from '../accounts/http.mjs';
export async function billingRoutes({req,res,path,accounts,billing,send}){
 if(!path.startsWith('/api/v1/account/billing/')&&path!=='/api/v1/billing/stripe/webhook')return false;
 if(!accounts)throw new ApiError(404,'NOT_FOUND','アカウント機能は未有効です。');
 const service=billing();
 if(path==='/api/v1/billing/stripe/webhook'){
  if(req.method!=='POST')throw new ApiError(405,'METHOD_NOT_ALLOWED','POSTを使用してください。');
  if(req.headers['content-type']?.split(';')[0].trim()!=='application/json')throw new ApiError(415,'UNSUPPORTED_MEDIA_TYPE','application/jsonを指定してください。');
  const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>256*1024)throw new ApiError(413,'BODY_TOO_LARGE','決済通知が大きすぎます。');chunks.push(chunk);}send(200,await service.webhook(Buffer.concat(chunks),req.headers['stripe-signature']));return true;
 }
 accounts.requireUser(req,req.method!=='GET');
 if(path==='/api/v1/account/billing/status'&&req.method==='GET'){send(200,await service.status(req));return true;}
 if(path==='/api/v1/account/billing/orders'&&req.method==='GET'){send(200,service.orders(req));return true;}
 if(path==='/api/v1/account/billing/checkout'&&req.method==='POST'){send(200,await service.checkout(req,await readAccountJson(req)));return true;}
 const action=path.match(/^\/api\/v1\/account\/billing\/orders\/([a-f0-9-]{36})\/(confirm|cancel)$/);
 if(action&&req.method==='POST'){send(200,await service[action[2]](req,action[1]));return true;}
 throw new ApiError(404,'NOT_FOUND','ページがありません。');
}
