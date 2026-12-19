// Keep previously issued IDs immutable so an old receipt always has the same terms.
export const CATALOG_VERSION = 'prepaid-test-2026-12-18';
export const BASIC_HISTORY_LIMIT = 7;
export const storageAddOn = Object.freeze({
  id:'storage-50', label:'制作履歴を50枚に拡張', amount:149, currency:'usd',
  months:1, limit:50, credits:0, testOnly:true,
  name:'サムネ工房 制作履歴を合計50枚まで保存・1か月（テスト用・生成枠なし）'
});
export const TEST_PACK = Object.freeze({
  id: 'test-10', credits: 10, amount: 1000, currency: 'jpy',
  name: 'サムネ工房 10枚分（テスト用）', testOnly: true
});

export const plans = Object.freeze([
  {id: 'trial-15', label: '初回お試し', amount: 199, credits: 15, months: 0},
  {id: 'month-100', label: '1か月', amount: 1299, credits: 100, months: 1},
  {id: 'half-100', label: '6か月', amount: 7699, credits: 100, months: 6}
].map(plan => Object.freeze({
  ...plan, currency: 'usd', testOnly: true,
  name: 'サムネ工房 ' + plan.label + (plan.months ? '・毎月100枚・一括払い' : '・15枚') + '（テスト用）'
})));

export const findPack = id => id === TEST_PACK.id ? TEST_PACK :
  id === storageAddOn.id ? storageAddOn : plans.find(plan => plan.id === id);

export function catalog({trialEligible, activePlan, storage = {limit:BASIC_HISTORY_LIMIT,endsAt:null}}) {
  return {
    version: CATALOG_VERSION, mode: 'test', livePaymentsEnabled: false,
    packs: plans.map(plan => ({...plan})), trialEligible, activePlan, storageAddOn, storage,
    note: '米ドル建てのテスト決済です。自動更新・月ごとの繰り越しはありません。確認用残高は実際の画像生成には使えません。'
  };
}

// Calendar anniversaries use Japan time and always start from the original day.
// A Jan 31 purchase renews on Feb 28/29 and then on Mar 31.
const japanOffset = 9 * 60 * 60 * 1000;
function anniversary(start, months) {
  const date = new Date(start + japanOffset);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.getTime() - japanOffset;
}

export function planTerm(start, months, now) {
  let elapsed = 0;
  while (elapsed < months && now >= anniversary(start, elapsed + 1)) elapsed++;
  const endsAt = new Date(anniversary(start, months)).toISOString();
  return {
    month: elapsed < months ? elapsed + 1 : null,
    months, endsAt,
    nextResetAt: elapsed + 1 < months ? new Date(anniversary(start, elapsed + 1)).toISOString() : null
  };
}

export const LIVE_VERSION = 'prepaid-live-2026-12-18';
export function livePack(pack) {
  return {...pack,testOnly:false,name:pack.name.replace('（テスト用）','').replace('テスト用・','')};
}
export function liveCatalog(summary) {
  return {...catalog(summary),version:LIVE_VERSION,mode:'live',livePaymentsEnabled:true,
    packs:plans.map(livePack),storageAddOn:livePack(storageAddOn),
    note:'米ドルの一括払いです。自動更新や月間枠の繰り越しはありません。'};
}
