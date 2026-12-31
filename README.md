# gayagaya

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/gaya-dark.gif"><img src="docs/assets/gaya-light.gif" alt="gayagaya" width="120"></picture>

[English](README.en.md) | **日本語**

It's definitely gonna be a blast.

観客のコメントとリアクションが、ホストの画面の上を流れるアプリです。
ホストがデスクトップアプリで 24 時間のルームを作り、参加者は URL か QR コードからニックネームだけで入って投稿します。
サーバーは中継するだけで、コメントはホストの Mac に残ります。コメントは参加者のブラウザでホストのアプリあてに暗号化されるので、サーバーは読めません。

## 仕組み

- **ルーム。** デスクトップアプリがサーバーにルームを作らせます。ルームは 24 時間で終わり、サーバーのデータはそこで全部消えます。
  アカウントは無く、参加者はニックネームを入れるだけです。ルームごとに、先に Google ログインを必須にもできます (下の節)。
- **中継と受け取り確認とローカルのファイル。** コメントは参加者のスマホからサーバーを通ってホストのアプリに届きます。
  アプリは Mac のファイルに書いてから「受け取った」とサーバーに返し、サーバーはその分を消します。
  アプリが繋がっていないあいだは、サーバーが 2,000 件まで預かります。
- **暗号化したコメント。** アプリはルームを作るときに鍵のペアを作り、秘密鍵を Mac の中に (OS の鍵束で暗号化して) 残します。
  サーバーに渡すのは公開鍵だけです。参加者のページは、その鍵あてにコメントを暗号化してから送ります (ECDH P-256、HKDF-SHA-256、AES-256-GCM)。
  開けるのはホストのアプリだけで、開けなかったコメントは捨てます。
- **サーバーが持つもの。** ルームの作成時刻、ホスト用の鍵のハッシュ、ホストの公開鍵、まだ受け取り確認が無いコメント (暗号化したまま)。
  上限の判定のために、ネットワークのアドレスの鍵付きハッシュごとのルーム作成時刻も持ちます。アドレスそのものは持ちません。
- **サーバーに見えるもの。** ニックネーム、向き、速度、文字の大きさ、スパチャの金額、リアクション、コメントを送った時刻、暗号文の長さ、(クイズ中は) 誰がどの文字をいつ選んだか。暗号化するのはコメントの本文だけです。
- **この保護の限界。** 参加者のページの JavaScript は同じサーバーが配ります。悪意のある JavaScript を配るサーバーは、暗号化する前のコメントを読めます。
  この暗号化が防ぐのは、サーバーの保存・ログ・通信経路からコメントが漏れることで、自分の利用者を攻撃するサーバーではありません。
  守るのは中身を読まれないことだけで、誰が書いたかは保証しません。公開鍵を持つ人 (サーバーを含む) は、暗号化したコメントを作れます。
  同じ理由で、公開鍵はサーバーが持ち、リンクや QR コードには載せません。
  ブラウザが暗号化の機能を出すのは HTTPS (または `localhost`) のページだけなので、ページには HTTPS が要ります。
- **上限。** 1 人あたり 3 秒に 1 件。ネットワーク (IP アドレス) ごとに、24 時間に 3 ルームまで、
  ルームごとのコメント・リアクション・参加の上限もあります (1 つの Wi-Fi に 100〜200 人いる会場を想定した数)。
  `localhost` でのローカル開発には、ネットワークごとの上限は掛かりません。
- **スパチャの金額。** コメントに金額 (100〜10,000) を付けると色付きで流れます。金額は 💰 を付けて表示し、お金ではなく、課金もしません。
- **演出。** 短いコメントほど大きく出ます (投稿者は、さらに小・中・大を選べます)。同じ文面が重なると 弾幕 になり、画面が埋まります。
  盛り上がると FEVER になります。リアクションも、たくさん集まると演出が出ます。
- **効果音。** 高額スパチャ、弾幕、FEVER、合計金額の節目、クイズの各場面では、短い効果音も鳴ります。鳴るのはホストの Mac だけです。高額スパチャ、FEVER、合計金額の節目、クイズの順位は録音、ほかは合成の音です。操作窓の「Sound」で消せます。
- **クイズ。** ホストはデスクトップアプリから 2〜4 択の問題を出せます。問題文と選択肢はホストの画面に出て、
  参加者はスマホで、選択肢の数だけ並ぶ文字 (A から最大 D まで) のボタンを押します (制限時間は問題ごとにホストが 5〜60 秒で決め、既定は 30 秒です。締め切りまでは何度でも選び直せて、最後の答えで採点します)。画面には、答えた人が小さな観客として選んだ選択肢の枠に立ち (選び直すと別の枠へ歩きます。まだ答えていない人は下の帯に並びます)、人数、正解、正解した人 (速い順)、順位が出ます。
  正解した人のスマホには、順位と連続正解数つきの「Correct!」が出ます。
  問題文・選択肢・正解は、発表までホストの Mac の外へ出ません。サーバーが知るのは、選択肢の数と、誰がどの文字をいつ選んだかと、最後の正解の 1 文字だけです。
  成績は、いまのルームのあいだアプリのメモリにだけあり、ルームが終わるかアプリを終えると消えます。

## 使い方

ホスト (macOS のアプリ):

1. 操作窓の「Create room」を押すと、参加用の URL と QR コードが出ます。
2. URL を送るか、QR コードを見せます。
3. 「Show overlay」で、コメントを流す透明なウィンドウを出し入れします。クリックは下のウィンドウに通ります。「Sound」で効果音を入れたり切ったりします。
4. 「Comments」と「People」(参加者ごとのスパチャの合計) を見ます。「Delete」でこの Mac の記録からコメントを消せます。
5. 「Export (JSON)」でルームのコメントを書き出します。「End room」はアプリがルームを手放すだけで、サーバーのコピーは期限で消えます。

コメントはアプリのデータフォルダ (通常 `~/Library/Application Support/gayagaya`) の `rooms/<ルーム ID>.ndjson` に保存されます。
アプリはこれを消しません。

参加者 (スマホのブラウザ):

1. URL を開くか、QR コードを読みます。
2. ニックネーム (20 文字まで) を入れて「Join」を押します。
3. コメント (140 文字まで) を入れ、「Flow settings」で向き・速度・文字の大きさ (小・中・大) を選び、必要なら「Tip」で金額を選んで「Send」を押します。
4. 画面下のリアクションのボタンを押すと、リアクションを送れます。

## ローカルで動かす

Node.js と pnpm が要ります。リポジトリ直下で次を実行します。

```sh
pnpm install
cp apps/server/.dev.vars.example apps/server/.dev.vars
```

`apps/server/.dev.vars` の `SESSION_SECRET` に、`openssl rand -base64 32` で作ったランダムな値を入れます。必須の secret はこの 1 つだけで、ファイルは gitignore 済みです。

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
# 最初の 1 回だけ: 必須の secret (SESSION_SECRET の 1 つだけ) をファイルで一緒に送り、送ったら消す
(umask 077; printf 'SESSION_SECRET=%s\n' "$(openssl rand -base64 32)" > .prod.vars)
pnpm run build && pnpm exec wrangler deploy --secrets-file .prod.vars
rm .prod.vars
```

終わると `https://gayagaya.<サブドメイン>.workers.dev` のような URL が出ます。
secret は Cloudflare に残るので、2 回目からは `pnpm run deploy` だけで済みます (投稿ページをビルドして Worker を送ります)。手元に secret のファイルは要りません。
まだ無い Worker へ必須の secret 無しでデプロイすると断られるため、最初だけファイルで一緒に送ります。
その URL を指定して、リポジトリ直下でアプリをビルドします。

```sh
GAYAGAYA_SERVER_URL=https://gayagaya.<サブドメイン>.workers.dev pnpm --filter @gayagaya/desktop run make
```

dmg は `apps/desktop/out/make/dmg/arm64/` にできます。
パッケージしたアプリは `https://` の接続先しか受け付けません (ホスト用の鍵が暗号化されずに流れるため)。
`GAYAGAYA_SERVER_URL` を付けずにビルドしたアプリは、起動時にエラーを出し、ルームを作れません。

確かめていないこと: 実際の Cloudflare へのデプロイ、スマホで QR コードを読んで参加すること。

## 任意: ルームごとの Google ログイン

ホストは、ルームに Google ログインを必須にできます。メールのドメインの許可リストも付けられます (例: 1 つの組織の中だけで使う)。
この選択肢は、サーバーに Google の資格情報があるときだけアプリに出ます。無ければ何も変わりません。

1. [Google Cloud Console](https://console.cloud.google.com/apis/credentials) で、種類が **ウェブ アプリケーション** の OAuth クライアント ID を作ります。
2. 承認済みのリダイレクト URI に `<サーバーのオリジン>/api/auth/google/callback` を入れます。例: `https://gayagaya.<サブドメイン>.workers.dev/api/auth/google/callback`。
   ローカルの開発では `http://localhost:5180/api/auth/google/callback` です。
3. クライアント ID と secret を、`apps/server` で Cloudflare に登録します。値は聞かれたときに貼ります。登録するとすぐに効き、デプロイし直す必要はありません。

   ```sh
   pnpm exec wrangler secret put GOOGLE_CLIENT_ID
   pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET
   ```

   登録した secret は、そのあとのデプロイでも残ります。`wrangler.jsonc` は両方を宣言していないので、デプロイで空の値に置き換わることはありません。ローカルの開発では `apps/server/.dev.vars` に `GOOGLE_CLIENT_ID=` と `GOOGLE_CLIENT_SECRET=` の 2 行で入れます (`vite.config.ts` が開発サーバーのときだけ宣言し、`.dev.vars` から読みます)。
4. アプリで「Create room」の前に **Require Google sign-in** をチェックし、必要なら許可するドメインをカンマ区切りで入れます。

参加者は Google でログインしてから、いつもどおりニックネームを決めます。サーバーは Google アカウントの検証済みのメールのドメインを確かめ、そのあとでメールアドレスを捨てます。
アドレスも Google のアカウント ID も保存せず、ニックネームはアカウントと結びつきません。
ログインで求める scope は `openid email` だけです。

確かめていないこと: 本物の Google の資格情報でのログイン (流れは、Google の通信を偽物にしたテストで確かめています)。

## リポジトリの構成

- `packages/shared`: サーバーとアプリで共有する型、検証スキーマ、定数
- `apps/server`: Cloudflare Worker (中継と Durable Object) と、参加者の投稿ページ
- `apps/desktop`: ホストの Electron アプリ (操作窓とオーバーレイ)

設計は [docs/design.md](docs/design.md) にあります (日本語)。

効果音の録音は CC0 です。出典と作者は [apps/desktop/src/overlay/sound/assets/CREDITS.md](apps/desktop/src/overlay/sound/assets/CREDITS.md) にあります。

名前のロゴの字形は、フォント Lilita One (Copyright (c) 2011 Juan Montoreano、Reserved Font Name "Lilita") の輪郭で、[SIL Open Font License 1.1](https://openfontlicense.org/) のもとで使っています。フォントのファイルは含みません。

## 現状

リリース前です。macOS のみ。リリースは Developer ID で署名して Apple の公証を受けています (「リリース」を参照)。使う Mac で署名なしでビルドすることもできます。
容量: 見るべきは無料枠の 1 日の上限です。100 人が 10 秒に 1 件ずつ投稿すると、1 日 10 万行の書き込みを約 80 分で使い切ります。ネットワークごとの上限は、この枠を守りません (詳しくは設計書)。

## リリース

リリースは GitHub Actions (`.github/workflows/release.yml`) がビルド・署名・公証・公開します。dmg は 2 つ (Apple シリコン用と Intel 用) で、チェックサムが付きます。

1. リポジトリごとに 1 回: `scripts/setup-release-env.sh` を実行します。`signing` と `release` の environment (どちらも `main` からだけデプロイできる) を作ります。そのあと、スクリプトが表示する secret と variable を設定します。Developer ID の証明書と App Store Connect の API キー (`signing` の secret)、`GAYAGAYA_SERVER_URL` (アプリに埋め込まれるので secret ではなく repository variable) です。
2. `apps/desktop/package.json` の `version` を上げて、`main` に push します。`v<version>` の release・draft・tag が既にあれば何もしません。その version の tag がまだ無いあいだは、このファイルを変える push ならどれでもリリースが始まります (初回は今の version がそのまま出ます)。
3. ワークフローがそのコミットで CI と同じ検査を通してから、draft の release を作り、`release` environment の承認を待ちます。
4. 承認すると、ビルドのチェックサムと draft を照合し、attestation を付けて公開します。承認しなかったときは draft を消してください。残っているあいだ、その version は以後も skip されます。
