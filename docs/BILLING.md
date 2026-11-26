# 10枚分購入のテスト決済（2026-11-24）

ログイン後の `/account` に、Stripe Checkoutを試すための購入欄を追加した。表示額は10枚分・1,000円のテスト値で、正式な販売価格ではない。紹介ページの日英の価格表示は未定のまま。現金の決済・本番生成枠の購入・公開は有効にしていない。

## 本人が行う設定

1. [Stripeに登録](https://dashboard.stripe.com/register)し、メールアドレスを確認する。
2. ダッシュボードのアカウント選択からサンドボックスへ入り、[APIキー](https://docs.stripe.com/keys)でテストのシークレットキー（`sk_test_`）をコピーする。公開可能キー（`pk_test_`）とは別。キーはチャットに送らない。
3. この作業フォルダーの `work/setup-stripe-test.cmd` を起動する。最初の非表示欄にテストのシークレットキーを貼ってEnter。次のwebhook欄は初回はEnterだけで進める。
4. `Stripe TEST key saved` と表示されたら保存完了。`/account` を再読み込みし、テスト用の残高であることを確認して「テスト決済を始める」を押す。
5. Stripeの**テスト画面だけ**で、公式のテストカード `4242 4242 4242 4242`、将来の有効期限、任意の3桁CVCを使う。戻った画面で確認用残高が10枚増え、実際の生成枠が変わらないことを確認する。[公式テスト手順](https://docs.stripe.com/testing)。

スクリプトは固定の `GET https://api.stripe.com/v1/balance` でテスト環境を読み取り確認してから、`data/private/auth/stripe-test.json` に原子的に保存する。支払いは作らない。保存に失敗すれば既存設定を保持し、キーや上流エラーを出力しない。`sk_live_` / `rk_live_` / `pk_test_` は受け付けない。Google設定、画像、生成枠は変更しない。設定は都度読み込むため保存後のサーバー再起動は不要。

環境変数 `STRIPE_TEST_SECRET_KEY` と任意の `STRIPE_TEST_WEBHOOK_SECRET` でも設定できる。これらは非公開JSONより優先する。キー再保存時にwebhook欄を空にすると、その設定は解除される。別サンドボックスの署名シークレットを引き継がないためである。

## 通知のテスト

支払い後にタブを閉じても反映できるよう、署名付き通知を受け付ける。ローカルでは[公式Stripe CLI](https://docs.stripe.com/stripe-cli)のログイン後、同じサンドボックスから転送する。

```powershell
stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded,charge.dispute.created --events-from @self --forward-to http://127.0.0.1:3004/api/v1/billing/stripe/webhook
```

CLIに出る `whsec_` を、上の保存ヘルパーの2番目の非表示欄へ入れる。シークレットキーも同じサンドボックスのものを再入力する。CLIを起動したままテスト決済し、戻る前にタブを閉じても「購入履歴を更新」で反映を確認できる。webhook未設定でも、戻り画面または本人の「支払い状況を確認」はStripe APIへ照会する。閉じた画面に依存しない確実な反映にはwebhookも必要。[公式の履行手順](https://docs.stripe.com/checkout/fulfillment.md?ui=full-page)。

2026-11-24に本人がテストカードで決済し、戻り画面の照会による反映まで確認した。Stripeから取得した実際のSession・明細・PaymentIntent・Chargeが同じ検証関数を通り、テストモード、支払い済み、JPY 1000、注文・購入者の一致を確認。確認用残高は10枚、付与台帳は1件で、実生成枠は0枚のまま。画像APIの使用回数も2/15を維持した。記録は `work/stripe-paid-proof-2026-11-24.json`。その確認時点ではCLIは未導入で、外部通知による自動反映はまだ確認していなかった。

その後、本人の「テストしよう」により通知テストを準備した。公式GitHubからStripe CLI 1.55.14のWindows版を `work/tools` 内に配置し、配布物のSHA-256と公式チェックサムを照合。PC全体へのインストールは行っていない。`work/start-stripe-webhook-test.mjs` が保存済みのテストキーを子プロセスの環境変数へ渡して非表示で通知転送を起動する。キーはコマンド引数に入れない。6種類の対象イベント・同じアカウント・テスト環境に限定し、ローカル署名シークレットを非公開設定へ自動保存する。起動ログ（署名シークレットを含む）とPIDは `data/private/billing/listener` 内だけに保存する。署名なしの通知が400で拒否されることまで確認済み。[公式CLIの通知仕様](https://docs.stripe.com/cli/listen)、[環境変数による認証](https://docs.stripe.com/cli/api_keys)。

通知だけの検証では、既存の本人アカウントにテスト注文を1件用意した。元の購入サービス・固定価格・購入内容の照合はそのまま使い、このテストの成功URLだけを確認処理のないトップページへ設定する。通常の購入API・画面・OpenAPI契約は変更しない。実行前は確認用残高10枚、実生成枠0枚、画像API使用2/15。支払いは本人が行い、戻ったトップページを閉じる。照合用スクリプトは読み取りだけで、Stripeの実イベント、CLIの200応答、注文とイベントの結合、付与台帳1件、残高20枚、実生成枠・画像API使用の維持を確認する。11月24日は接続と未払いSessionの準備までで、後述の11月26日に完了した。

この通知転送はこのPC上のCLIが動いている間のローカル検証用である。公開サービスの常時稼働するHTTPS通知先の確認は別途必要。

2026-11-26：11月24日の通知用Sessionは、Stripe照会で`expired`・`unpaid`を確認した。有効期限は11月25日13:07（日本時間）。残高を変更せず旧注文を`expired`へ照合し、履歴を保持した。プロセスの実行ファイルと転送先を確認してCLIを再接続し、11月26日用の新しいテスト受付を1件準備した。新Sessionの期限は11月27日07:07（日本時間）、実行前の残高は10枚、期待値は20枚。通常APIや画面の変更はない。旧画面が期限切れになったことは、通知による支払完了の成功確認には含めない。

同日07:10（日本時間）、本人の完了連絡後に `work/check-notification-only-test-2026-11-26.mjs` で通知による反映の成功を確認した。Stripeの実際の`checkout.session.completed`イベントを取得して注文・Session・テストモードを照合し、CLIの転送ログのHTTP 200とDBの処理済みイベントが一致した。当該注文の付与台帳は1件・10枚だけで、確認用残高は10枚から20枚へ増加。実生成枠0枚と画像API使用2/15は維持した。戻り先は確認処理を呼ばないトップページのままで、照合スクリプトも付与処理を呼ばない。記録は `work/notification-test-completed-proof-2026-11-26.json`。この結果はローカル通知転送での1回の検証であり、公開先の通知運用の確認は残る。

## 反映の方式

- サーバー内の固定カタログだけから金額・枚数・通貨を決める。ブラウザーから価格や枚数を追加すると拒否する。カード入力はStripeのホスト画面で行う。
- 購入前にログイン・Origin・CSRF・現在のアカウントID・確認欄を照合する。注文は本人だけが取得できる。
- 購入受付を先にSQLiteへ保存し、本人のIdempotency-Keyと、注文から決まるStripe側のIdempotency-Keyを再利用する。応答を失っても同じ受付を確認し直す。未結合の受付が23時間を超えたら自動で新しい決済を作らず照合待ちにする。
- Checkout作成だけでは加算しない。戻りURLの`checkout`や`order`だけでも加算しない。StripeからSession・明細・PaymentIntent・Chargeを取得し、テストモード、金額、通貨、数量、支払完了、注文、購入者を照合する。
- 通知は生の本文（上限256KiB）を公式SDKで署名・時刻検証する。イベントIDと注文の台帳で重複排除し、残高更新も同じDBトランザクションで行う。通知がCheckout作成応答より先に届いた場合も注文を照合する。
- 返金・異議申し立ては現在のStripe APIで確認してから、当該テスト分を1回だけ取り消し`review`にする。古い支払完了通知では復活させない。変更がまだAPIへ反映されていなければ503で再送を求める。サービスから返金を実行するAPIは追加していない。
- `billing_test_*` の注文・残高・台帳・イベントは既存の生成残高と別。`accounts.available` や実生成の `credit_ledger` へ書かない。テスト残高で有料画像APIを呼ぶことはできない。
- DBには必要な注文情報・Stripe IDだけを保存し、カード番号、CVC、通知本文、キーは保存しない。設定ファイルとDBはGit対象外で、静的配信も行わない。

## 契約・依存・確認範囲

OpenAPI 0.3.16に `account/billing/status`、`orders`、`checkout`、`orders/{id}/confirm` と `billing/stripe/webhook` を追加。人工fixtureは `docs/fixtures/billing-test.json`。既存の生成要求・応答・採点契約は維持する。

公式 `stripe` **23.2.0** をexact追加した。Checkout、API照会、署名検証を公式SDKで行うためで、カード情報を独自処理する依存ではない。導入は `npm ci`（Node 22.13以上、lockfile同梱）。既存のNode最低版は変更しない。

server、accountsのDB初期化、shared/OpenAPI、依存・lockfile、A固定ソース一覧の追加は相互レビュー対象。生成プロンプト・モデル・生成版・採点コード・旧比較記録・開発用画面・生成上限は変更しない。serverとlockfileを含むA固定ハッシュは更新されるため、古い固定IDは通常どおり新しい条件で固定し直す。

人工のSDK境界・署名付き通知・HTTP・DOMテストで、未設定、金額改変、認証・CSRF、別人注文、応答喪失、重複・順序逆転、未払い・失効、署名偽造・時刻超過、本番モード拒否、返金・異議、DB再起動、実生成枠との分離を確認する。実際のStripeサンドボックス決済とブラウザーの目視確認は別途。

実行結果：初回の人工テスト405件は成功したが、実際のCheckout作成で下記の問題が見つかった。修正後の `npm test` は408件成功、失敗0・スキップ0。決済関連17件には公式SDKのHTTP送信境界で現行パラメーターを検査するテストも追加した。ローカルHTTPとDBの読み取り確認で、購入用モジュールの配信、未認証の拒否、非公開設定・DBの配信拒否、既存Google連携・ログインの保持を確認した。修正と復旧では新規注文・残高加算・支払い実行・画像生成を行っていない。確認ログは作業フォルダーの `work/billing-recovery-full-tests-2026-11-24.log`、`work/stripe-connection-proof-2026-11-24.json`、`work/stripe-checkout-repaired-proof-2026-11-24.json`。

## 2026-11-24のCheckout作成エラー修正

SDK 23.2.0のAPI版 `2026-11-18.endive` に対して、旧 `payment_method_types` を送っていたためStripeが400で拒否していた。`allowed_payment_method_types: ['card']` へ変更した。[公式の移行説明](https://docs.stripe.com/payments/payment-methods/integration-options)。自社APIの要求・応答、カタログ、残高の方式、依存・生成・採点契約は変更しない。

Session未作成の`creating`注文では「支払い状況を確認」を出さず、確認欄にチェックして「決済画面を開き直す」から元の受付キーで再開する。接続エラー時も注文一覧を更新し、保存された受付を表示する。

既に失敗していた1件は、同一キー・修正後パラメーターへの変更をStripeがIdempotencyErrorで拒否した。一般の再試行でキーを自動変更する処理は追加していない。当該注文だけ、StripeのSession一覧を最後まで読み、同じ注文のSessionが0件であることを照合してから、専用の復旧キーでテストSessionを作り元の注文へ結び付けた。復旧時点では新規注文0件、支払実行0件、テスト残高・実生成枠は変わらず、Stripeの状態は`open`・`unpaid`・JPY 1000。その後、本人のテストカード操作で支払い済みになり、上記の10枚反映を確認した。

本番販売へ進む前に、[実測原価と正式価格](PRICING.md)、本番向けの残高・通知運用・返金方針を決める。本実装にはライブキーを有効にする切替を設けていない。
