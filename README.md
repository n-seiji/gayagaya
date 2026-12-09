# nico-dou

画面の上をコメントが流れるアプリ。参加者は Web から Google でログインして投稿し、
ホストの Mac では Electron アプリが透明なウィンドウにコメントを流す。

設計は [docs/design.md](docs/design.md) を参照。

## 本人の準備 (Google ログイン)

Google ログインには OAuth クライアントが要る。コードやリポジトリには secret の値を書かないので、
下記の手順は本人が一度だけ行う。

### 1. Google Cloud で OAuth クライアントを作る

1. Google Cloud Console でプロジェクトを作る (または既存のものを選ぶ)。
2. 「API とサービス」→「OAuth クライアント ID」→「クライアント ID を作成」→「ウェブアプリケーション」を選ぶ。
3. 「承認済みのリダイレクト URI」に次をそのまま登録する (ポートとパスまで完全に一致させること)。
   - `https://<本番ホスト>/auth/google/callback`
   - `http://localhost:5173/auth/google/callback`
4. 作成後に表示されるクライアント ID とクライアント シークレットを控える。次で使う。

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

### 3. 本番用の secret を入れる

`GOOGLE_CLIENT_ID` は var として置くので、`apps/server/wrangler.jsonc` の `vars.GOOGLE_CLIENT_ID`
にクライアント ID を入れる (空文字のプレースホルダーを置き換える)。残りは secret で入れる。

```sh
cd apps/server
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET
pnpm exec wrangler secret put SESSION_SECRET
pnpm exec wrangler secret put HOST_TOKEN
```

各コマンドで値を聞かれるので、手順 1 と 2 で用意した値を貼る。
`secrets.required` に並べてあるため、入れ忘れると Worker が起動しない。

本番デプロイ自体はこのフェーズでは行わない。デプロイの手順は後で追記する。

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
