# 公開環境と、後からサーバーを移す準備（2026-11-26）

現在の構成は常駐するNode.js＋SQLiteである。**さくらのレンタルサーバ単体へ、そのままアプリ本体を設置することはできない。** 同サービスは常駐プログラムを禁止している。[公式FAQ](https://faq.sakura.ad.jp/s/article/000001892)。紹介ページだけなら静的ファイルを置けるが、生成・ログイン・決済通知には、VPSやクラウドなどNode.jsを常時動かせる別の実行環境が必要になる。

将来、より大きい1台のサーバーや他社のVPSへ移すための配置・保存・バックアップ手順を追加した。最初の公開テスト先にはRenderを選び、専用の配置設定を用意した。契約と実環境での検証は次の段階。 [Renderでの起動手順](RENDER-PREVIEW.md)

## 今回用意したもの

- `THUMBNAIL_DATA_DIR` で、アカウントDB、Google設定、Stripeテスト設定、参考ライブラリの保存先をまとめて切り替える。未指定のローカル保存先は従来の `data/private` のまま。
- `Dockerfile` と `deploy/compose.preview.yaml` は、Node.js 26の単一コンテナー向け。アプリのソースと永続データを別にし、非rootで起動する。私用画像、ローカルDB、キー、`.env`、作業フォルダーはビルド対象外。
- `npm run deploy:check` は環境設定の形式を確認する。HTTPSの正確なorigin、アカウント有効、開発アクセス無効、絶対パスの保存先、Google設定、Stripeのテストキーと通知シークレットをチェックする。連携の接続確認は公開URLで行う。Renderの初回起動は、GoogleとStripeを設定する前でも可能。
- `npm run start:preview` は外部からルーティングできる待受アドレスで起動する。初期の公開準備環境では**有料画像生成と本番決済を無効**にし、その設定を拒否チェックする。正式な販売環境の起動手順ではない。
- `scripts/account-backup.mjs` で稼働中のSQLiteを整合したスナップショットにし、新しい保存先へ復元できる。既存ディレクトリーやDBは上書きしない。

SitesのホスティングはWorkersを使うため、現在のNode.js＋SQLiteをそのまま置く方法とは異なる。今回は保存処理を全面的に作り直さず、既存リポジトリで移転可能な準備を行った。NodeのLTS利用、非rootのコンテナー、データ用の永続領域を前提にする。[Nodeリリース方針](https://nodejs.org/en/about/previous-releases)、[Node公式Docker運用](https://github.com/nodejs/docker-node/blob/main/docs/BestPractices.md)、[Dockerの永続ボリューム](https://docs.docker.com/engine/storage/volumes/)。

## 設置時の順序

1. アプリを動かすVPS等と、公開originを決める。レンタルサーバで紹介ページを運営する場合、アプリをサブドメイン等へ分ける方法がある。契約やDNS変更は今回していない。
2. サーバーにDockerとHTTPSの入口を用意する。Composeのアプリポートはホストの `127.0.0.1:8080` だけへ公開する。HTTPS側で正確なHostを保ってアプリへ転送する。アプリのHost/Origin照合を緩めて解決しない。
3. サーバー上に非公開の永続データディレクトリーを用意し、コンテナーのuid 1000が書き込めるようにする。`/var/lib/samune-kobo` にマウントし、アプリの入れ替え時も消さない。1つのSQLiteを複数台のアプリで共有しない。
4. `deploy/preview.env.example` を参考に、Gitの外側またはホスティングのシークレット設定へ実値を入れる。`THUMBNAIL_ACCOUNT_ORIGIN` は公開URLと完全に一致させる。
5. Googleの同じWeb OAuthクライアントに、`https://公開ドメイン/api/v1/account/google/callback` を追加する。IDとシークレットは公開側の環境変数へ設定する。YouTube用キーとは別。[Google公式のWeb OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)。
6. 同じStripeサンドボックスに `https://公開ドメイン/api/v1/billing/stripe/webhook` の通知先を作る。ローカルCLIの `whsec_` を流用せず、その公開通知先の署名シークレットを環境変数へ設定する。[Stripeの通知設定](https://docs.stripe.com/webhooks)。
7. サーバーで環境ファイルを指定して `npm run deploy:check`、またはコンテナー内で同じチェックを実行する。Dockerは環境変数でシークレットを渡し、ビルド引数に入れない。
8. サーバーのシェルで `SAMUNE_ENV_FILE` と `SAMUNE_DATA_DIR` に非公開の絶対パスを設定し、`docker compose -f deploy/compose.preview.yaml up -d --build`。健康確認は `/api/v1/health`。
9. 公開URLからGoogleログイン、他人の履歴へのアクセス拒否、再起動後のデータ保持、Stripeのテスト通知を確認する。現在のPCでの成功を公開先の成功と扱わない。

画像生成を有効にする前に、参考ライブラリの準備、API原価、再起動しても失われない運営側の費用上限、生成完了までの入口の待ち時間を確認する。現在のプロバイダー上限はプロセス単位で、再起動でリセットされる。本番決済、正式価格、メール確認・パスワード再設定、規約、保持・削除、アカウント閉鎖の対応も残っている。公開準備用の起動からこれらを自動的に有効にしない。

## バックアップと復元

Node.js 22.13以上。追加のnpm依存はない。接続中DBのファイルを単純コピーせず、SQLiteの `VACUUM INTO` で一貫したスナップショットを作り、整合性・外部キー・SHA-256を確認する。[SQLite公式仕様](https://www.sqlite.org/lang_vacuum.html)。バックアップは個人情報・画像を含むので、非公開領域で管理する。

```text
node scripts/account-backup.mjs backup --to /private/backups/backup-2026-11-26
node scripts/account-backup.mjs restore --from /private/backups/backup-2026-11-26 --to /private/data-moved --journal /private/current-data/accounts/app.sqlite.closures.sqlite
```

`backup --database /元の絶対パス/app.sqlite` で元DBを明示できる。指定がなければ実行環境の `THUMBNAIL_DATA_DIR`、未指定ならローカルの従来DBを使う。出力先の親ディレクトリーは事前に作り、出力先そのものは新しい名前にする。復元先も新しいデータルートでなければ拒否する。復元後は `THUMBNAIL_DATA_DIR=/private/data-moved` に切り替える。

保存されるのは、アカウントID、Googleとの結び付き、ハッシュ化されたパスワード・セッション、実生成枠と台帳、生成受付、完成PNG、テスト注文・残高・通知台帳である。キー・Googleシークレット・参考ライブラリ・ブラウザー内の下書きや従来の比較アーカイブは含まれない。元写真は従来どおりDBに保存していない。参考ライブラリは別に、収集・保持・利用許諾の条件を確認して配置する。ブラウザーの下書きはoriginに結び付くため、別ドメインへ自動移転しない。

公開テスト用の起動では、`THUMBNAIL_DATA_DIR/account-backups` にUTC日単位で整合したSQLiteバックアップを作る。起動時と1時間ごとの処理で確認し、作成から30日以上経過した自動バックアップを削除する。別途作る手動バックアップにも、保管先で同じ有効期限を適用する。現行のRender設定では、バックアップも同じ永続ディスクに保存する。ディスク全体の喪失に備える別の保管先は未設定。 [Renderの永続ディスク](https://render.com/docs/disks#disk-snapshots)

完了した退会は、照合用IDと時刻をデータベースとは別の `accounts/app.sqlite.closures.sqlite` に記録する。移行・復元時は元サービスの書き込みを停止し、**最新の退会照合ファイル**を `--journal` で指定する。復元先には照合ファイルを複製し、退会済みのデータを消去してから整合性を確認する。30日より古いバックアップは復元できない。この運用を守るため、DB復旧にはRenderディスク全体の巻き戻しを使わない。

退会画面はログイン中のアカウントに表示する。確認語を送信し、生成やテスト決済の受付が確定済みなら、アカウント、連携情報、セッション、制作データとテスト取引データを同じDB操作で消去する。取引記録を保存する本番販売への対応は、本番の注文台帳と正式な販売条件が決まってから行う。

**実際に切り替える時**は、旧アプリへの新しい生成・購入を止め、処理中の受付を照合してから最終バックアップを取る。新サーバーへ復元し、キー・Google設定・Stripe通知先を確認した後、DNSまたはルーティングを切り替える。短い停止時間を設け、両方で書き込まない。旧サーバーは確認が終わるまで保持する。同じドメインを使えば利用者のURL変更を避けやすい。複数台での同時稼働へ拡大する場合は、共有DBと画像保存の設計変更が別途必要になる。

## 契約と確認範囲

OpenAPI 0.3.16と既存の要求・応答は維持。保存先設定、起動コード、accounts/Google/Stripe/reference storeの既定パス、A固定ソース一覧、Docker関連ファイルは相互レビュー対象。採点、生成指示・モデル・生成版、既存画像・比較記録・残高は変更しない。依存追加なし。Docker配置を用意したことは、コンテナーのビルド成功や公開完了を意味しない。

2026-11-26の確認：`npm test` は413件成功、失敗・スキップ0。新しい5件で保存先の切り替え、危険な起動設定の拒否、HTTPS用cookieと認証・開発経路の制限、有料生成の拒否、人工PNGを含む稼働中WAL DBのバックアップ・復元、既存復元先と破損データの拒否を確認した。

現在の実DBでも非公開領域にバックアップを取り、別の非公開フォルダーへ復元して、全テーブルの論理データが一致することを確認した。元DB、アカウント1件、確認用残高20枚、実生成枠0枚、画像API使用2/15はそのまま。実アカウント側のサーバー保存画像は現時点で0件で、画像の保持は人工PNGでも検証している。従来のブラウザー内の画像・下書き・比較資料を移したという意味ではない。キーのコピー、外部転送、課金・有料生成は0件。

確認ログは作業フォルダーの `work/deployment-migration-full-tests-2026-11-26.log`、`work/migration-backup-proof-2026-11-26.json`。このPCにDockerがないため、コンテナーの実ビルド、Linux上での起動、公開URLからの接続は未確認。次に本体を配置するVPS等とドメインを決め、配置先で確認する。
