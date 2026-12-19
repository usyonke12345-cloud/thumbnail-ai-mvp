# サムネ工房の本番決済と画像生成

## 切り替え

1. 既存の単一プロセス、永続ディスク、HTTPSの公開先、Google連携、開発画面の非公開設定を維持する。運営者名とメールを THUMBNAIL_PUBLIC_OPERATOR、THUMBNAIL_SUPPORT_EMAIL に設定し、/commerce の表示、販売条件、請求があった際の住所・電話番号の開示対応を確認する。
2. Stripe本番側で本人確認とカード決済を有効にし、公開URLの /api/v1/billing/stripe/webhook に送る本番イベント送信先を作成する。checkout.session.completed、checkout.session.expired、checkout.session.async_payment_succeeded、checkout.session.async_payment_failed、charge.refunded、charge.dispute.created の6種類を選択する。
3. ホストの非公開設定で STRIPE_LIVE_SECRET_KEY と STRIPE_LIVE_WEBHOOK_SECRET を登録する。テスト用設定を流用しない。APIキーには自アカウントとWebhookエンドポイント一覧の読み取り、Checkoutセッションの作成・照会・期限切れ操作、明細・PaymentIntent・Chargeの照会権限が必要。秘密はソース、ログ、チケットやチャットに貼らない。
4. 画像用は THUMBNAIL_LIVE_IMAGE_API_KEY を使う。省略時は稼働確認済みの THUMBNAIL_PREVIEW_IMAGE_API_KEY を使う。共通の OPENAI_IMAGE_ENABLED=false と GENERATION_PROVIDER=mock は維持し、認証付き完成画像の処理だけに画像キーを渡す。料金と使用上限を監視する。
5. THUMBNAIL_DEPLOY_PROFILE を live に設定し既存の start:preview コマンドで再起動する。既存の render.yaml は新規環境を preview で作るため、再同期時に設定を確認する。販売停止時は Stripe の新規受付を止め、未処理の取引を照合する。本番購入後に単純に preview に戻すと購入履歴と本番残高が表示されず、本番の決済通知も処理できない。
6. /commerce と日英の価格、ログイン後の決済status、Googleログイン、Stripeの本番通知配信を確認する。決済はカードのみ。実購入・返金の操作には本人の了承を得る。自動テストはすべて模擬データ。署名検証にはStripe公式SDKを使う。

## データと確認項目

- 本番の注文・台帳・通知・消費履歴は billing_live_ で分離。過去のテスト決済や運営者試験枠は本番に持ち込まない。通知と戻り画面で同じ注文が届いても付与は一度のみ。金額や購入者が異なる場合は付与しない。返金や異議申立ては対象注文を確認待ちに移し、残枠を凍結する。解消時は手動照合が必要。
- 期限のある月間枠から先に使う。利用中の月に予約を固定し、完成PNGを保存した枚数だけを同じ取引で確定。10分以上残った未保存ジョブは次の起動・生成受付で解除する。複数サーバーで同じファイルを使わない。
- 写真1〜4枚、1案または3案、本人の履歴からの修正に対応。仕上がりは必須。適格な実例が100件あれば従来の100件選定を使い、未満なら利用可能な実例を自動選定する。参考なしの場合も画像APIを重複呼び出ししない。
- 保存は通常7枚、追加で合計50枚、超過時は30日間のダウンロード猶予。バックアップを含む永続領域の残量を監視し、足りなくなる前に拡張する。空き128MiB未満では新規購入と画像API呼び出しを停止する。退会時にローカルの取引を含めアカウント情報を削除する。Stripeの取引記録は別管理。バックアップ復元時は販売再開前に復元日時以降の決済・使用履歴を照合する。
- 共有API、バックアップ、販売・生成処理の相互レビュー対象。Stripeテストキー混入、二重通知、返金、月末更新、途中失敗、生成枠の競合、修正元の本人確認、再起動後の復元と退会処理を確認する。
