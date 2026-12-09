# nico-dou

画面の上をコメントが流れるアプリ。参加者は Web から Google でログインして投稿し、
ホストの Mac では Electron アプリが透明なウィンドウにコメントを流す。

設計は [docs/design.md](docs/design.md) を参照。

## 本人の準備 (Google ログイン)

Google ログインには OAuth クライアントが要る。コードやリポジトリには secret の値を書かないので、
下記の手順は本人が一度だけ行う。

### 1. Google Cloud で OAuth クライアントを作る

OAuth クライアントは Google Cloud のプロジェクトの中に作る。無料で、請求先アカウントの登録も API の有効化も要らない。

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを作る (または既存のものを選ぶ)。
2. 「Google Auth Platform」を開き、「開始」からアプリ名とサポート用メールを入れる。
   対象 (Audience) は「外部」を選ぶ。公開ステータスは「テスト中」のままでよい。
   このアプリが求めるのは名前とメール (`openid email profile`) だけなので、テストユーザーの登録も Google の審査も要らず、
   Google アカウントを持つ人は誰でもログインできる。
3. 「クライアント」→「クライアントを作成」→「ウェブ アプリケーション」を選ぶ。
4. 「承認済みのリダイレクト URI」に次をそのまま登録する (ポートとパスまで完全に一致させること)。
   - `http://localhost:5173/auth/google/callback`
   - `https://<本番ホスト>/auth/google/callback` (本番ホストはデプロイ後に分かるので、後で足す。→「Cloudflare にデプロイする」の手順 4)
5. 作成後に表示されるクライアント ID とクライアント シークレットを控える。シークレットはこの画面を閉じると再表示できないことがある。

### 2. ローカル開発の値を入れる

`apps/server/.dev.vars.example` を `apps/server/.dev.vars` にコピーし、値を入れる
(`.dev.vars` は gitignore 済みなのでコミットされない)。

```sh
cp apps/server/.dev.vars.example apps/server/.dev.vars
```

- `GOOGLE_CLIENT_ID`: 上で作ったクライアント ID
- `GOOGLE_CLIENT_SECRET`: 上で作ったクライアント シークレット
- `SESSION_SECRET`: `openssl rand -base64 32` で生成した値
- `HOST_TOKEN`: 長い乱数。例: `openssl rand -hex 32` で生成した値

その後、リポジトリ直下で依存を入れて開発サーバーを起動し、<http://localhost:5173> を開く。

```sh
pnpm install
pnpm --filter @nico-dou/server run dev
```

`http://localhost:5173` で「Google でログイン」を押すと Google の画面へ進み、
ログイン後に投稿ページへ戻る。リダイレクト URI が登録と違うと Google がエラーを出すので、
その場合は登録した URI を見直す。

投稿ページは上から、上部のバー (ユーザー名とログアウト)、流れの設定、コメントの入力、画面下のリアクションの順に並ぶ。

- 流れの設定: 折り畳みのカード。閉じていても今の向きと速度が見える。向きは 8 種類の矢印アイコン、
  速度は 🐢 亀 9 秒 / 🐇 うさぎ 6 秒 / 🐆 豹 4 秒 (既定はうさぎ) をチップで選ぶ。選んだ値はブラウザに保存され、次回も引き継がれる
- コメントの入力: 140 文字まで。入力欄の下の帯に、選んだ向き・速度・スパチャの色で文字が流れる様子が繰り返し出る。
  スパチャは「なし」か 5 段階の金額を色付きのチップで選ぶ。本文が空のあいだは送信ボタンが押せない。
  送信は Cmd/Ctrl + Enter でもできる。送れると文字が入力欄から選んだ向きへ飛んでいき、失敗するとカードが揺れてエラーが出る
- リアクション: 画面の下の 7 つのボタン (👏 😂 🎉 ❤️ 😮 👍 🚀)。押したぶんは 1 秒ごとにまとめて送る。
  1 秒に送れるのは合計 10 回までで、超えると「連打しすぎです。少し待ってね」と出て、超えた分は送られない

## Cloudflare にデプロイする

デプロイは手元の端末から行う (CI からは行わない)。secret はリポジトリにも GitHub にも置かず、
gitignore 済みの `apps/server/.prod.vars` から Cloudflare へ直接送る。
`wrangler.jsonc` にデプロイ先ごとの値は無いので、そのまま誰でも自分のアカウントへ出せる。

必要なもの: Cloudflare のアカウント (Workers Free プランで足りる) と、上の手順 1 で作った Google の OAuth クライアント。

### 1. Cloudflare にログインする

```sh
cd apps/server
pnpm exec wrangler login
```

ブラウザが開くので許可する。`pnpm exec wrangler whoami` でログイン先のアカウントを確かめられる。

### 2. 本番用の secret を用意する

```sh
cp .dev.vars.example .prod.vars
```

`.prod.vars` に 4 つの値を入れる。ローカル開発用の `.dev.vars` とは別の値にする。

- `GOOGLE_CLIENT_ID`: OAuth クライアントのクライアント ID
- `GOOGLE_CLIENT_SECRET`: OAuth クライアントのクライアント シークレット
- `SESSION_SECRET`: `openssl rand -base64 32` で新しく生成した値
- `HOST_TOKEN`: `openssl rand -hex 32` で新しく生成した値。デスクトップアプリの「ホストトークン」に入れる

`.prod.vars` は gitignore 済み。`git status` に出ないことを確かめてから進む。

### 3. デプロイする

```sh
pnpm run deploy
```

投稿ページをビルドし、Worker と secret をまとめて送る (`vite build && wrangler deploy --secrets-file .prod.vars`)。
終わると `https://nico-dou.<サブドメイン>.workers.dev` の URL が表示される。これが本番ホスト。
4 つの値は `secrets.required` に並べてあるので、入れ忘れると Worker が起動しない。

### 4. Google にリダイレクト URI を登録する

Google Cloud Console の OAuth クライアントを開き、「承認済みのリダイレクト URI」に
`https://nico-dou.<サブドメイン>.workers.dev/auth/google/callback` を足す (手順 3 で表示された URL に合わせる)。
登録が反映されるまで数分かかることがある。

### 5. 動作を確かめる

1. スマホかブラウザで本番ホストを開き、「Google でログイン」を押す。Google の画面を経て投稿ページに戻れば OK。
   `redirect_uri_mismatch` と出たら手順 4 の URI を見直す。「The OAuth client was not found」と出たら `GOOGLE_CLIENT_ID` が違う
2. デスクトップアプリの操作窓で、サーバーの URL に本番ホスト、ホストトークンに `HOST_TOKEN` の値を入れて「保存して接続」を押す。「接続済み」になれば OK
3. 投稿ページからコメントを送り、ホストの画面に流れることを確かめる

うまくいかないときは `pnpm exec wrangler tail` で Worker のログを見る。

### 値を変える・消す

- secret を 1 つだけ変える: `pnpm exec wrangler secret put HOST_TOKEN` (値を聞かれる)。`.prod.vars` を直して `pnpm run deploy` し直してもよい
- コードを更新する: `git pull` して `pnpm run deploy`。secret はデプロイで消えない
- 公開をやめる: `pnpm exec wrangler delete`。Worker と、コメントやスパチャ合計のデータが消える (元に戻せない)

## デスクトップアプリを使う (ホスト用)

ホストの Mac では Electron アプリの操作窓から、コメント一覧・ユーザーごとのスパチャ合計金額を見て、
コメントを削除できる。オーバーレイの表示/非表示は操作窓の「オーバーレイを表示」チェックボックスで切り替える。
コメントの速度は投稿ページで選ぶ (上の説明参照)。操作窓には速度設定は無い。
アプリは署名・公証なしなので、使う Mac でビルドして使う。

オーバーレイ (コメントを流す透明な窓) は、コメントに合わせて次のように見せる。

- 文字の大きさは本文の長さで変わる。短いほど大きく、長いものは小さく流れて画面を覆わない
- 「草」「w」だけは緑、「888」(8 が 3 つ以上) だけは黄色になる。スパチャは金額の色が優先する
- 同じ文面が 10 秒の間に 4 回重なると「弾幕！」になり、その文面で画面が埋まる
- コメントとリアクションが勢いづくと FEVER になる。画面の縁が細く光り、左上に「🔥 FEVER」が出る。勢いが落ちると戻る
- 5,000 円以上のスパチャは画面の上に 5 秒、金額を大きく出す

### 1. サーバーを起動する

リポジトリ直下で依存を入れてから、開発サーバーを起動する (上の「本人の準備」と同じ)。

```sh
pnpm install
pnpm --filter @nico-dou/server run dev
```

サーバーは `http://localhost:5173` で待ち受ける。

### 2. アプリを起動する

別のターミナルで次を実行する。

```sh
pnpm --filter @nico-dou/desktop run start
```

操作窓が開いたら、接続設定に次を入れて「保存して接続」を押す。

- サーバーの URL: `http://localhost:5173` (本番のサーバーを使うときはその URL)
- ホストトークン: サーバーの `HOST_TOKEN` と同じ値

接続状態は操作窓の上に表示される。トークンが違うと「トークンが違います」と出て、再接続しない。
サーバーが止まったときは切断と表示され、最大 30 秒の間隔で再接続を試みる。

トークンは safeStorage (macOS ではキーチェーンの鍵) で暗号化して保存され、renderer には渡らない。
通信とトークンの扱いはすべて main プロセスが行う。トークンを変えたいときは、
操作窓のホストトークンの欄に入力し直して保存する。空のまま保存すると、保存済みの値がそのまま使われる。

### 3. 署名なしで使う Mac でビルドする

```sh
pnpm --filter @nico-dou/desktop run make
```

`apps/desktop/out/make/zip/darwin/arm64/` に zip ができる。これを対象の Mac に移して展開すると、
`nico-dou.app` が得られる。署名・公証はしていないので、初回起動時に macOS の警告が出る場合がある。
