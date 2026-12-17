# Renderでサムネ工房を試す

最初の公開テストには、Renderのシンガポール拠点でNode.jsのWebサービス1台を使う。Hobbyワークスペースで `starter`（512 MB）と1 GBの永続ディスクを使う場合、基本料金は月7.25米ドル（2026年11月26日確認）。通信量などによって追加料金が発生する。画像生成の負荷はこの段階では計測していないため、プランの判断はログイン、テスト決済、通知の検証に限る。 [Renderの料金](https://render.com/pricing)・[永続ディスクの仕様](https://render.com/docs/disks)

## 最初の起動

1. 現在のソースを反映したデプロイ用ブランチを用意し、RenderでそのGitHubリポジトリとブランチを選ぶ。Blueprintはルートの `render.yaml`。サービス作成画面で拠点、料金、ディスクが指定どおりか確認する。 [Blueprintの設定手順](https://render.com/docs/infrastructure-as-code)
2. 最初のデプロイが成功したら、Renderの画面に表示されたHTTPS URLで紹介ページと `/api/v1/health` を開く。起動時に `RENDER_EXTERNAL_URL` を読み取るため、サービス名からURLを推測する必要はない。初回は空のDBを永続ディスクの `/var/data/accounts/app.sqlite` に作る。 [RenderのURL設定](https://render.com/docs/environment-variables)
3. Google CloudのWeb OAuthクライアントに、表示されたホストの `/api/v1/account/google/callback` を承認済みリダイレクトURIとして追加する。RenderのEnvironmentに `GOOGLE_OAUTH_CLIENT_ID` と `GOOGLE_OAUTH_CLIENT_SECRET` をセットで保存する。 [Googleの設定手順](https://developers.google.com/identity/protocols/oauth2/web-server)
4. Stripeのサンドボックスで、表示されたホストの `/api/v1/billing/stripe/webhook` に、このアカウントの通知を送る宛先を作る。Checkoutと返金・異議申し立てのイベントを選び、RenderのEnvironmentに `STRIPE_TEST_SECRET_KEY` と、この宛先の `STRIPE_TEST_WEBHOOK_SECRET` をセットで保存する。CLI転送用の署名キーはローカル検証専用。 [Stripeの通知設定](https://docs.stripe.com/webhooks)
5. 設定を適用してデプロイし、Render Shellで `npm run deploy:check` を実行する。公開URLでGoogleログイン、[前払いプランのテスト決済](BILLING.md)、Stripeからの通知による反映、再起動後の残高保持を確認する。

通知のイベントは `checkout.session.completed`、`checkout.session.async_payment_succeeded`、`checkout.session.async_payment_failed`、`checkout.session.expired`、`charge.refunded`、`charge.dispute.created`。署名付き通知とStripe APIでの照合ができてから、テスト用の枠を加算する。

初回はログインと決済の連携設定を空にして起動できる。GoogleログインはOAuth設定がそろった時点で、テスト決済はテストキーと通知の署名シークレットの両方がそろった時点で使える。一般利用者の有料画像生成と本番決済は無効。自動デプロイをオフにしているため、更新の適用時点は手動で選べる。

公開する問い合わせ先が決まったら、Renderの環境変数に `THUMBNAIL_PUBLIC_OPERATOR` と `THUMBNAIL_SUPPORT_EMAIL` を設定し、日英のヘルプに表示されることを確認する。[問い合わせ窓口の設定](PUBLIC-LAUNCH.md#問い合わせ窓口の設定)

## 運営者の画像生成を確認する

1. 公開URLでGoogleログインを済ませ、アカウント画面に表示されたメールアドレスを Render の `THUMBNAIL_PREVIEW_OPERATOR_EMAIL` に設定する。専用の画像APIキーは `THUMBNAIL_PREVIEW_IMAGE_API_KEY` に設定する。キーは Render の Environment に入力する。
2. **Save and deploy** で適用する。起動ログの `Operator image preview: enabled` を確認する。不一致のアドレスや未連携のアカウントは有効にならない。
3. そのアカウントでエディターを開き、使用許可のある写真を1枚、動画タイトルと仕上がりのイメージを入力する。送信への同意を確認し、試験画像を1枚生成する。公開プレビューでは参考ライブラリを使わない。
4. 制作履歴から1536×864のPNGを保存できること、生成枠1枚の消費、画像APIの利用記録を確認する。
5. 作り直すときは完成画像の「この画像を作り直す」、または制作履歴の「作り直す」を開く。修正コメントを入力し、元写真が表示されない過去作品では使った元写真を選ぶ。送信と料金を確認し、同じ画面の「修正版を1枚生成（有料）」を押す。試験枠を1回分使い、元の完成画像も履歴に残る。

運営者の試験枠は通算10回。従来の初回枠に加えて9回分を対象アカウントに一度付与する。画像APIへの送信直前に永続ディスクへ受付を記録するため、再起動しても使用回数を引き継ぐ。送信後の失敗も1回として数え、費用が発生する場合がある。アカウントDBを復元するときは、永続領域の `operator-image-preview-attempt` と末尾に `-2` から `-10` を付けた受付記録をすべて保持する。試験を終えたら2つの環境変数を削除して再デプロイする。

## 後から移すとき

この構成ではアプリのソースとSQLiteを別に置く。容量を増やす場合はRenderでディスクのサイズやサービスのプランを上げられる。別のサーバーへ移す場合は、[バックアップ・復元手順](DEPLOYMENT-MIGRATION.md#バックアップと復元)に従い、アプリのソースと整合性を確認したSQLiteのコピーを移す。独自ドメインを設定した後は `THUMBNAIL_ACCOUNT_ORIGIN` にそのHTTPS URLを指定し、GoogleとStripeのURL設定を合わせる。ドメインを保って移転する場合も、切り替え前に通知の到達を確認する。 [独自ドメインの設定](https://render.com/docs/custom-domains)

SQLiteに永続ディスクを付けた構成は単一インスタンスで運用する。複数台で同時に処理する段階では、データベースと画像保存の移行が必要になる。 [Renderのディスク制約](https://render.com/docs/disks)

## 検証記録

Renderの公式JSONスキーマで `render.yaml` を検証した。全414件のテストが成功。Windows上の空の作業フォルダーで、Blueprintのビルドと同じ方法で依存を入れ、起動スクリプトで紹介ページとヘルスチェックが応答すること、永続領域に相当する別ディレクトリーへSQLiteを作ることを確認した。Render上での作成、継続運用と通信、GoogleとStripeの実接続は、アカウント連携後に確認する。 [Renderのスキーマ検証](https://render.com/docs/blueprint-spec#validating-blueprints)
