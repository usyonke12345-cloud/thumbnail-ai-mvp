// HTML is rendered in the active deployment mode. No payment mode comes
// from a browser parameter, and a stale test form cannot consent to a sale.
const copy = {
  pricing:'米ドルの表示額を一括でお支払いいただきます。自動更新はありません。',
  pricingEn:'One payment in US dollars at the price shown. No automatic renewal.',
  account:'新規アカウントは0枚から開始します。<a href="#billing-test-panel">料金プラン</a>から生成枠を購入できます。',
  close:'退会後、未使用の生成枠と保存オプションは失効します。法令上の権利を除き、自己都合による返金はありません。',
  policy:'取引確認用の注文情報は退会時にアカウントとともに稼働中のデータベースから削除します。決済事業者側には法令や返金処理等に必要な取引記録が残る場合があります。未使用の生成枠と保存オプションは退会時に失効します。',
  policyEn:'We remove order records from the active database when your account is closed. Stripe may retain transaction records for legal obligations and refunds. Unused credits and storage expire upon closure.',
  pay:'カードによる米ドルの一括払いです。お支払いの確認後にご利用いただけます。期限のある月間枠を初回分より先に使います。',
  payEn:'Pay once by card in US dollars. Access starts on payment confirmation. Monthly credits are used before trial credits.',
  caution:'制作履歴に保存できた画像だけ、1枚につき1枠を使います。通信が切れた場合は、再試行する前に制作履歴をご確認ください。',
  sale:'現在、販売中です。'
};
export function renderStorefront(path,html,live){
 const en=path.startsWith('/en');
 const link='<a href="/commerce">'+(en?'Commercial disclosure (Japanese)':'特定商取引法に基づく表記')+'</a>';
 html=html.replace(/(<nav class="(?:footer-links|account-site-links)"[^>]*>[^\n]*?)(<\/nav>)/,(_,start,end)=>start+link+end);
 if(!live)return html;
 return html.replace('<html ','<html data-checkout="live" ')
   .replace(/<!--live:(\w+)-->[\s\S]*?<!--\/live-->/g,(_,key)=>{
     if(!Object.hasOwn(copy,key))throw Error('Unknown storefront copy');
     return copy[key];
   })
   .replace('プレビューで使う情報と、画像生成を有効にしたときの送信先をご案内します。','サービスで使う情報と、画像を生成するときの送信先をご案内します。')
   .replace('Here is what the preview uses and what is sent when image generation is enabled.','How we use your data and what we send when you generate an image.')
   .replaceAll('テスト決済','決済').replaceAll('決済テスト','決済').replaceAll('テスト注文','注文')
   .replaceAll('test payments','payments').replaceAll('test orders','orders');
}
