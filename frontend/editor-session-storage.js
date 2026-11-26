import {accountClient} from './account-client.js';
import {loadDraft as loadDevelopmentDraft,saveDraft as saveDevelopmentDraft,deleteDraft as deleteDevelopmentDraft} from './editor-draft.js';
import {publicDraftSession,createAccountDraftSession} from './editor-public-draft.js';
export {validateDraft} from './editor-draft.js';
const isPublic=()=>globalThis.document?.body?.dataset?.editorView==='public';
let scoped;
async function publicSession(){const state=await accountClient.session();if(!state.enabled)return publicDraftSession;if(!state.user)throw Error('ログインしてください。');return scoped??=createAccountDraftSession(state.user.id);}
export const loadDraft=async()=>isPublic()?(await publicSession()).load():loadDevelopmentDraft();
export const saveDraft=async value=>isPublic()?(await publicSession()).save(value):saveDevelopmentDraft(value);
export const deleteDraft=async()=>isPublic()?(await publicSession()).clear():deleteDevelopmentDraft();
