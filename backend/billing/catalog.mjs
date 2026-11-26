export const CATALOG_VERSION='credit-pack-test-2026-11-24';
export const TEST_PACK=Object.freeze({id:'test-10',credits:10,amount:1000,currency:'jpy',name:'サムネ工房 10枚分（テスト用）',testOnly:true});
export const catalog=()=>({version:CATALOG_VERSION,mode:'test',livePaymentsEnabled:false,packs:[{...TEST_PACK}],note:'実際の課金はありません。増えるのは決済確認用の枚数で、本番の画像生成には使えません。正式な販売価格は未定です。'});
