import {ApiError} from '../../shared/contracts.mjs';
export async function readAccountJson(req){
 if(req.headers['content-type']?.split(';')[0].trim()!=='application/json')throw new ApiError(415,'UNSUPPORTED_MEDIA_TYPE','application/jsonを指定してください。');
 const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>16384)throw new ApiError(413,'BODY_TOO_LARGE','入力が大きすぎます。');chunks.push(chunk);}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new ApiError(400,'INVALID_JSON','JSONが不正です。');}
}
export async function accountRoutes({req,res,path,accounts,googleLogin,send}){
 if(path==='/api/v1/account/session'&&req.method==='GET'){send(200,accounts?accounts.me(req):{enabled:false,user:null,credits:null,csrfToken:null});return true;}
 if(!path.startsWith('/api/v1/account/'))return false;
 if(!accounts)throw new ApiError(404,'NOT_FOUND','アカウント機能は未有効です。');
 if(path.startsWith('/api/v1/account/google/')){
  const google=googleLogin();
  if(path==='/api/v1/account/google/status'&&req.method==='GET'){send(200,await google.status(req));return true;}
  if(path==='/api/v1/account/google/start'&&req.method==='POST'){accounts.sameOrigin(req);send(200,await google.start(req,res,await readAccountJson(req)));return true;}
  if(path==='/api/v1/account/google/callback'&&req.method==='GET'){await google.callback(req,res);return true;}
  throw new ApiError(405,'METHOD_NOT_ALLOWED','Googleログインの操作方法を確認してください。');
 }
 if(['/api/v1/account/register','/api/v1/account/login','/api/v1/account/logout'].includes(path)){
  if(req.method!=='POST')throw new ApiError(405,'METHOD_NOT_ALLOWED','POSTを使用してください。');
  accounts.sameOrigin(req);
  if(path.endsWith('/logout'))send(200,accounts.logout(req,res));
  else send(path.endsWith('/register')?201:200,await accounts.authenticate(req,res,await readAccountJson(req),path.endsWith('/register')));
  return true;
 }
 const user=accounts.requireUser(req,req.method!=='GET');
 if(path==='/api/v1/account/close'&&req.method==='POST'){send(200,accounts.closeAccount(req,res,await readAccountJson(req)));return true;}
 if(path==='/api/v1/account/productions'&&req.method==='GET'){accounts.store.recoverStale();send(200,accounts.store.history(user.id));return true;}
 const match=path.match(/^\/api\/v1\/account\/productions\/([a-f0-9-]{36})(\/image)?$/);
 if(match&&req.method==='GET'&&match[2]){const bytes=accounts.store.image(user.id,match[1],{download:true});if(!bytes)throw new ApiError(404,'NOT_FOUND','制作画像がありません。');res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length,'Content-Disposition':`inline; filename="thumbnail-${match[1]}.png"`,'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'no-store'});res.end(bytes);return true;}
 if(match&&req.method==='DELETE'&&!match[2]){accounts.store.removeImage(user.id,match[1]);send(200,{ok:true});return true;}
 throw new ApiError(404,'NOT_FOUND','ページがありません。');
}
