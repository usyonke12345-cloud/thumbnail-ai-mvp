# Googleで登録・ログインする

2026-11-23。Googleログインの実装と人工の接続テストを追加した。Google Cloudのクライアント設定は本人が作成する。現在は設定未登録のためボタンを「準備中」として無効にする。実際のGoogleアカウントでの認証は、設定を取り込んだあとに確認する。

## 今のPCで行う設定

1. [Google Auth Platformのクライアント画面](https://console.cloud.google.com/auth/clients)を開く。以前YouTube API用に作成したプロジェクトを使ってもよい。APIキーと今回のOAuthクライアントは別のもの。
2. 初回設定を求められたら、アプリ名を「サムネ工房」、連絡先を本人のメールにする。公開対象は外部、検証中はテスト状態で本人をテストユーザーに追加する。要求するのは`openid`と`email`だけ。YouTube・Drive等の権限は追加しない。
3. 「クライアントを作成」で種類を**ウェブアプリケーション**にする。承認済みリダイレクトURIに、次の1行をそのまま登録する。末尾のスラッシュを加えたり、`127.0.0.1`を`localhost`へ置き換えたりしない。

```text
http://127.0.0.1:3004/api/v1/account/google/callback
```

4. 作成したクライアントの**JSONをダウンロード**する。サーバー側の認可コード方式のため、JavaScript生成元の登録はこの実装では不要。Googleからダウンロードした元ファイルを使い、クライアントIDや秘密鍵を手入力したJSONは使わない。
5. ワークスペースの`work/setup-google-login.cmd`をダブルクリックし、ファイル選択画面でそのJSONを選ぶ。「Google login settings saved privately」と出たら完了。チャットへJSONや秘密情報を貼らない。
6. [アカウント画面](http://127.0.0.1:3004/account)を再読み込みする。「Googleで続ける」が有効になる。Google側の設定だけを取り込むため、サーバー再起動や生成枠リセットは不要。

Googleのログイン画面は通常のChromeまたはEdgeで確認する。Google側で埋め込みブラウザが拒否された場合も同じローカルURLを通常ブラウザで開く。Googleへの同意・アカウント選択は本人が行う。画像生成はログインに不要で、生成枠も使わない。

設定ファイルの取り込みは`node scripts/import-google-oauth.mjs --file ダウンロードしたJSONの絶対パス --origin http://127.0.0.1:3004`でも実行できる。引数に秘密情報そのものを渡さない。

## 既存アカウントとの連携

メールとパスワードで作成済みのアカウントがある場合は、そちらへ先にログインする。アカウント画面の「Googleアカウントとの連携」で現在のパスワードを確認し、Google側で連携するアカウントを選ぶ。元のサービス内ID・制作履歴・残高・台帳をそのまま使う。Google側のメールが異なっていても、明示した本人連携として扱う。

同じメールという理由だけで既存アカウントへ自動ログイン・自動統合しない。Googleから新規登録しようとしてメールが既存のものと一致した場合は、パスワードでログインしてからの連携を案内する。Google識別子が別アカウントに連携済みなら移動しない。1アカウントに連携できるGoogleアカウントは1つ。連携解除・Google専用アカウントへのパスワード追加は今回含めない。

Googleだけで新規登録したアカウントは0枚開始。新しい生成枠を自動付与しない。Googleの安定した`sub`を識別子として保存し、メールが後で変わっても同じサービス内IDへ戻す。Googleの現在のメールは連携表示用に更新するが、元のサービス内メールを勝手に置き換えない。

## 実装と秘密情報

Google公式`google-auth-library` **11.3.4**を完全固定で追加。理由は、署名・鍵の更新・issuer/audience・時刻の検証と認可コード交換を、既存のNodeサーバーで公式実装へ委ねるため。追加は`npm install --save-exact --ignore-scripts google-auth-library@11.3.4`、再取得は`npm ci`。lockfileを更新。導入時のnpm auditは問題0件。Node最低版は既存の22.13以上を維持する。

Googleへ移動する直前に、5分・一度限りのstate、ブラウザ結合cookie、nonce、PKCE S256を作る。stateとブラウザcookieはハッシュだけをDBへ保存し、nonce/verifierは期限付きの内部記録。state消費はSQLiteトランザクションで行い、同じ応答を再利用しない。別ブラウザや期限切れではコード交換へ進まない。

Googleからのtop-level GETで必要な一時cookieだけSameSite=Laxとし、通常のアプリセッションcookieはStrict・HttpOnlyのまま。HTTPSでは双方ともSecureと`__Host-`接頭辞。戻り先は固定のローカル`/account`だけで、任意のnext/return URLを受け付けない。callbackにはno-storeとno-referrerを設定する。

認可コードはサーバーで交換し、IDトークンを公式ライブラリで検証したあと、nonce・`sub`・確認済みemail・azp・時刻を照合する。scopeは`openid email`、access_typeはonline。追加のGoogle API権限、offline access、refresh tokenは要求しない。アクセストークン・IDトークン・コード・生のSDKエラーを保存・ログ・画面・移動先URLに出さない。Googleの秘密情報はサーバーだけに置く。認証用ネットワークは期限10秒・自動リトライなし。

連携はログイン済みセッション・CSRF・現在のパスワード確認を必須にし、Googleから戻った時点でも元のセッションが失効していないか確認する。連携後は元セッションを破棄して新しいセッションへ入れ替える。Googleログイン完了で新しいセッションを発行する。アプリのログアウトはアプリ側のセッションを終了するもので、Google全体のログアウトではない。

取り込んだJSONは`data/private/auth/google-oauth-client.json`へ必要な項目だけを原子的に保存し、`.env`・OpenAIキー・YouTube APIキー・生成枠を変更しない。誤った種類・壊れたJSON・戻り先不一致では既存設定を保つ。ファイルはGit対象外、HTTP静的配信にも含めない。設定を都度再確認するため、保存後に画面を再読み込みすれば有効になる。環境変数`GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`を両方設定する方法もあり、その場合はファイルより優先する。

## 契約と確認

OpenAPI **0.3.15**。追加APIは`GET /api/v1/account/google/status`、`POST /api/v1/account/google/start`、`GET /api/v1/account/google/callback`。statusは有効/連携済み/本人の連携メールだけ。startはGoogleへの認証URLを返し、callbackは固定ラベル付きの303でアカウント画面へ戻す。Googleの秘密情報はAPIに出さない。

SQLiteに`account_identities`と`google_login_flows`を追加する。既存アカウント・画像・残高・台帳を移行し直したり初期化したりしない。Google専用の新規アカウントはローカルパスワードを持たず、パスワードログインを成立させない。server・共有OpenAPI・依存とlockfile・A固定の実行コード一覧の変更は相互レビュー対象。生成プロンプト・モデル・生成版・採点は不変。

テストは人工のRSA署名JWTと人工アカウントを使い、Google公式ライブラリの実際の署名検証を通す。ネットワークによるコード交換とGoogle公開鍵の取得だけを置き換える。新規0枚・重複応答・別ブラウザ・期限切れ・署名/宛先/発行元/nonce/時刻の異常・メールだけの統合拒否・パスワード確認後の履歴/残高維持・別アカウントへの連携移動拒否・元セッション失効・エラーの秘匿・設定の取り込みを確認する。実Googleアカウントでの認証とブラウザ目視は、本人のGoogle設定がまだないため未確認。

実装の根拠：[Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)、[公式ライブラリによるトークン検証](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)、[リダイレクトURIの検証規則](https://developers.google.com/identity/protocols/oauth2/web-server#uri-validation)、[ブランド案内](https://developers.google.com/identity/branding-guidelines)。Google公式配布のG画像は`frontend/assets/auth/PROVENANCE.md`に出典とハッシュを記録する。
