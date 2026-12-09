# gayagaya

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/gaya-dark.gif"><img src="docs/assets/gaya-light.gif" alt="gayagaya" width="120"></picture>

[English](README.md) | **日本語**

Probably, definitely gets loud.

観客のコメントとリアクションが、ホストの画面の上を流れるアプリです。
ホストがデスクトップアプリで 24 時間のルームを作り、参加者は URL か QR コードからニックネームだけで入って投稿します。
サーバーは中継するだけで、コメントはホストの Mac に残ります。

## 仕組み

- **ルーム。** デスクトップアプリがサーバーにルームを作らせます。ルームは 24 時間で終わり、サーバーのデータはそこで全部消えます。
  アカウントは無く、参加者はニックネームを入れるだけです。
- **中継と受け取り確認とローカルのファイル。** コメントは参加者のスマホからサーバーを通ってホストのアプリに届きます。
  アプリは Mac のファイルに書いてから「受け取った」とサーバーに返し、サーバーはその分を消します。
  アプリが繋がっていないあいだは、サーバーが 2,000 件まで預かります。
- **サーバーが持つもの。** ルームの作成時刻、ホスト用の鍵のハッシュ、まだ受け取り確認が無いコメント。
  上限の判定のために、ネットワークのアドレスの鍵付きハッシュごとのルーム作成時刻も持ちます。アドレスそのものは持ちません。
- **上限。** 1 人あたり 1 秒に 1 件。ネットワーク (IP アドレス) ごとに、24 時間に 3 ルームまで、
  ルームごとのコメント・リアクション・参加の上限もあります (1 つの Wi-Fi に 100〜200 人いる会場を想定した数)。
  `localhost` でのローカル開発には、ネットワークごとの上限は掛かりません。
- **スパチャの金額。** コメントに金額 (100〜10,000) を付けると色付きで流れます。単位は ｶﾞﾔ で、お金ではなく、課金もしません。
- **演出。** 短いコメントほど大きく出ます。同じ文面が重なると 弾幕 になり、画面が埋まります。
  盛り上がると FEVER になり、画面の縁が光ります。リアクションも、たくさん集まると演出が出ます。

## 使い方

ホスト (macOS のアプリ):

1. 操作窓の「Create room」を押すと、参加用の URL と QR コードが出ます。
2. URL を送るか、QR コードを見せます。
3. 「Show overlay」で、コメントを流す透明なウィンドウを出し入れします。クリックは下のウィンドウに通ります。
4. 「Comments」と「People」(参加者ごとのスパチャの合計) を見ます。「Delete」でこの Mac の記録からコメントを消せます。
5. 「Export (JSON)」でルームのコメントを書き出します。「End room」はアプリがルームを手放すだけで、サーバーのコピーは期限で消えます。

コメントはアプリのデータフォルダ (通常 `~/Library/Application Support/gayagaya`) の `rooms/<ルーム ID>.ndjson` に保存されます。
アプリはこれを消しません。

参加者 (スマホのブラウザ):

1. URL を開くか、QR コードを読みます。
2. ニックネーム (20 文字まで) を入れて「Join」を押します。
3. コメント (140 文字まで) を入れ、「Flow settings」で向きと速度を選び、必要なら ｶﾞﾔ の金額を選んで「Send」を押します。
4. 画面下のリアクションのボタンを押すと、リアクションを送れます。

## ローカルで動かす

Node.js と pnpm が要ります。リポジトリ直下で次を実行します。

```sh
pnpm install
cp apps/server/.dev.vars.example apps/server/.dev.vars
```

`apps/server/.dev.vars` の `SESSION_SECRET` に、`openssl rand -base64 32` で作ったランダムな値を入れます。secret はこの 1 つだけで、ファイルは gitignore 済みです。

サーバーを <http://localhost:5180> で起動します。

```sh
pnpm --filter @gayagaya/server run dev
```

別のターミナルでアプリを起動します。パッケージしていない起動では、接続先は `http://localhost:5180` です。

```sh
pnpm --filter @gayagaya/desktop run start
```

「Create room」を押し、出てきた参加用 URL をブラウザで開きます。
スマホは `localhost` に繋がらないので、スマホで試すには下の手順でデプロイします。

チェックとテストは `pnpm run check` です。

## 自分でデプロイする

Cloudflare のアカウントが要ります。設計は Workers Free プランに収める前提です。

```sh
cd apps/server
pnpm exec wrangler login
cp .dev.vars.example .prod.vars   # SESSION_SECRET を新しいランダムな値にする。secret はこの 1 つだけ
pnpm run deploy
```

`pnpm run deploy` は投稿ページをビルドし、Worker と secret を送ります。終わると `https://gayagaya.<サブドメイン>.workers.dev` のような URL が出ます。
その URL を指定して、リポジトリ直下でアプリをビルドします。

```sh
GAYAGAYA_SERVER_URL=https://gayagaya.<サブドメイン>.workers.dev pnpm --filter @gayagaya/desktop run make
```

zip は `apps/desktop/out/make/zip/darwin/arm64/` にできます。
パッケージしたアプリは `https://` の接続先しか受け付けません (ホスト用の鍵が暗号化されずに流れるため)。
`GAYAGAYA_SERVER_URL` を付けずにビルドしたアプリは、起動時にエラーを出し、ルームを作れません。

確かめていないこと: 実際の Cloudflare へのデプロイ、スマホで QR コードを読んで参加すること。

## リポジトリの構成

- `packages/shared`: サーバーとアプリで共有する型、検証スキーマ、定数
- `apps/server`: Cloudflare Worker (中継と Durable Object) と、参加者の投稿ページ
- `apps/desktop`: ホストの Electron アプリ (操作窓とオーバーレイ)

設計は [docs/design.md](docs/design.md) にあります (日本語)。

## 現状

リリース前です。macOS のみ。アプリは署名・公証していないので、使う Mac でビルドします。
予定: ルームごとの任意の Google ログイン (ドメインの許可リスト付き)。
容量: 見るべきは無料枠の 1 日の上限です。100 人が 10 秒に 1 件ずつ投稿すると、1 日 10 万行の書き込みを約 80 分で使い切ります。ネットワークごとの上限は、この枠を守りません (詳しくは設計書)。
