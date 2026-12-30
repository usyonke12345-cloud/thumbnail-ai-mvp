# サムネ工房の本番決済と画像生成

## 切り替え

1. 既存の単一プロセス、永続ディスク、HTTPSの公開先、Google連携、開発画面の非公開設定を維持する。運営者名とメールを THUMBNAIL_PUBLIC_OPERATOR、THUMBNAIL_SUPPORT_EMAIL に設定し、/commerce の表示、販売条件、請求があった際の住所・電話番号の開示対応を確認する。
2. Stripe本番側で本人確認とカード決済を有効にし、公開URLの /api/v1/billing/stripe/webhook に送る本番イベント送信先を作成する。checkout.session.completed、checkout.session.expired、checkout.session.async_payment_succeeded、checkout.session.async_payment_failed、charge.refunded、charge.dispute.created の6種類を選択する。
3. ホストの非公開設定で STRIPE_LIVE_SECRET_KEY と STRIPE_LIVE_WEBHOOK_SECRET を登録する。テスト用設定を流用しない。APIキーには自アカウントとWebhookエンドポイント一覧の読み取り、Checkoutセッションの作成・照会・期限切れ操作、明細・PaymentIntent・Chargeの照会権限が必要。秘密はソース、ログ、チケットやチャットに貼らない。
4. 画像用は THUMBNAIL_LIVE_IMAGE_API_KEY を使う。省略時は稼働確認済みの THUMBNAIL_PREVIEW_IMAGE_API_KEY を使う。共通の OPENAI_IMAGE_ENABLED=false と GENERATION_PROVIDER=mock は維持し、認証付き完成画像の処理だけに画像キーを渡す。料金と使用上限を監視する。
5. THUMBNAIL_DEPLOY_PROFILE を live に設定し既存の start:preview コマンドで再起動する。既存の render.yaml は新規環境を preview で作るため、再同期時に設定を確認する。販売停止時は Stripe の新規受付を止め、未処理の取引を照合する。本番購入後に単純に preview に戻すと購入履歴と本番残高が表示されず、本番の決済通知も処理できない。
6. /commerce と日英の価格、ログイン後の決済status、Googleログイン、Stripeの本番通知配信を確認する。決済はカードのみ。実購入・返金の操作には本人の了承を得る。自動テストはすべて模擬データ。署名検証にはStripe公式SDKを使う。

## 受付停止の原因を確認する

ログイン後の GET /api/v1/account/billing/status で livePaymentsEnabled が false の場合は、同じ時刻のサーバーログで `[Samune billing]` を探す。公開の応答形式と購入可否の判定条件は変えず、運営者のログだけに固定の理由を記録する。Stripeの応答本文、キー、アカウントID、利用者情報は記録しない。変化のない停止理由は60秒間に1回までとする。

| ログの理由 | 確認する内容 |
| --- | --- |
| ACCOUNT_403 | APIキーのアカウント情報の読み取り権限。Stripeが connected_account_read を要求している場合は、その読み取り権限を付ける |
| WEBHOOK_403 | APIキーの webhook_read 権限 |
| ACCOUNT_401 / WEBHOOK_401 | Renderに登録した本番キーの有効性と、キーを作成したアカウント |
| CHARGES_DISABLED / CARD_NOT_ACTIVE | Stripeの本番決済・カード決済の有効化状況 |
| WEBHOOK_URL_NOT_FOUND | 本番に登録した通知先URLが、公開URLに /api/v1/billing/stripe/webhook を付けた値と一致するか |
| WEBHOOK_DISABLED | 通知先が有効になっているか |
| WEBHOOK_EVENTS_MISSING | 通知先に必要な決済完了・期限切れ・返金・異議申立てのイベントがあるか |
| ACCOUNT_429 / WEBHOOK_429 | Stripeのリクエスト制限。時間を空けて確認する |
| ACCOUNT_UNAVAILABLE / WEBHOOK_UNAVAILABLE / CHECK_UNAVAILABLE | Stripeとの通信や応答形式を運営側で確認する |
| STORAGE_UNAVAILABLE | 永続領域が読み取れるか、空き容量が128MiB以上あるか |
| READY | この確認時点で新規受付の条件を満たしている |

同じAPIキーの権限を更新した場合は、キーを貼り直さずに決済statusを再読み込みできる。READYは実購入、署名シークレットの一致、決済通知の受信、画像APIの動作を保証しない。これらは別に確認する。

## データと確認項目

- 本番の注文・台帳・通知・消費履歴は billing_live_ で分離。過去のテスト決済や運営者試験枠は本番に持ち込まない。通知と戻り画面で同じ注文が届いても付与は一度のみ。金額や購入者が異なる場合は付与しない。返金や異議申立ては対象注文を確認待ちに移し、残枠を凍結する。解消時は手動照合が必要。
- 期限のある月間枠から先に使う。利用中の月に予約を固定し、完成PNGを保存した枚数だけを同じ取引で確定。10分以上残った未保存ジョブは次の起動・生成受付で解除する。複数サーバーで同じファイルを使わない。
- 写真1〜4枚、1案または3案、本人の履歴からの修正に対応。仕上がりは必須。適格な実例が100件あれば従来の100件選定を使い、未満なら利用可能な実例を自動選定する。参考なしの場合も画像APIを重複呼び出ししない。
- 保存は通常7枚、追加で合計50枚、超過時は30日間のダウンロード猶予。バックアップを含む永続領域の残量を監視し、足りなくなる前に拡張する。空き128MiB未満では新規購入と画像API呼び出しを停止する。退会時にローカルの取引を含めアカウント情報を削除する。Stripeの取引記録は別管理。バックアップ復元時は販売再開前に復元日時以降の決済・使用履歴を照合する。
- 共有API、バックアップ、販売・生成処理の相互レビュー対象。Stripeテストキー混入、二重通知、返金、月末更新、途中失敗、生成枠の競合、修正元の本人確認、再起動後の復元と退会処理を確認する。

## 運営者の試作枠

本番の運営者が公開エディターで試す場合は、Renderの本番サービスのShellで `node scripts/grant-live-operator-test.mjs EMAIL REFERENCE` を実行する。Google連携済みの運営者アカウントに1枚を追加する。同じ参照名の再実行では追加しない。設定済みのプレビュー運営者メールがあれば一致を確認する。本番の購入履歴と初回購入条件に影響しない。既存の生成枠の予約と成功時の消費を使う。
