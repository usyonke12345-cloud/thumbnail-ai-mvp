import {isAbsolute,join,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const localRoot=fileURLToPath(new URL('../data/private/',import.meta.url));
export function runtimePaths(env=process.env){
 const configured=env.THUMBNAIL_DATA_DIR;
 if(configured!==undefined&&(!configured.trim()||!isAbsolute(configured)))throw Error('THUMBNAIL_DATA_DIR must be an absolute private directory.');
 const root=resolve(configured??localRoot);
 return {root,accountDatabase:join(root,'accounts','app.sqlite'),googleCredentials:join(root,'auth','google-oauth-client.json'),stripeTest:join(root,'auth','stripe-test.json'),references:pathToFileURL(join(root,'recent-thumbnail-library')+sep)};
}
