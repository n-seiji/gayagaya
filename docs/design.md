# gayagaya 設計書

> このプロジェクトは 2026-12-09 に nico-dou から gaya に、2026-12-10 に gaya から gayagaya に改名した。古いコミットメッセージの nico-dou と gaya は同じものを指す。

画面の上をコメントが流れるアプリ。ホスト (画面を映している人) が Mac のデスクトップアプリで 24 時間のルームを作り、
参加者はそのルームの URL からニックネームだけで入って投稿する。コメントはホストの Mac の Electron アプリが透明なウィンドウに流す。
サーバーはコメントを中継するだけで、データの置き場所はホストのアプリ。コメントの本文は、参加者のブラウザでホストのアプリの公開鍵あてに暗号化してから送るので、サーバーは平文を持たない (→ 4.7)。

この文書は実装者向け。会話の経緯を知らない前提で、決めたことと、決めた理由、採らなかった案を書く。
この文書のとおりに実装する。書いてあることは、コミット 14ea624 の時点のコードに合わせてある。

- 参考にする既存リポジトリ
  - バックエンド: <https://github.com/n-seiji/conf-board> (Cloudflare Workers + Durable Object + 静的ページ)
  - Electron: <https://github.com/n-seiji/twin> (Electron Forge + Vite、preload、secret の保存)
- 対象 OS: macOS のみ (twin と同じ)
- 作業ブランチ: `main` に直接コミットする (本人の指示。ブランチを切らない)

まだ実装していないものは「これから入れるもの」(→ 10.2) にまとめた。この文書の他の場所では、実装済みのことだけを書く。

## 1. 全体像

```
参加者のブラウザ ──HTTPS / WebSocket──▶ Worker ──▶ Durable Object "Room" (1 ルーム = 1 つ、SQLite)
  (ニックネームで参加して投稿)   │ cookie の検証、Origin の確認   │ 設定 (作成時刻、鍵のハッシュ)
                              │                          │ 受け取り確認 (ack) の前のコメントだけ
ホストの Mac (Electron) ◀──WebSocket (短命のチケットで接続)──┘
  ├─ main: 鍵の保存、接続、コメントの封を開ける、コメントの記録 (ファイル)、ack
  ├─ オーバーレイ窓: 透明・クリック透過・最前面。コメントを流す
  └─ 操作窓: 参加用 URL と QR、コメント一覧、ユーザーごとのスパチャ合計金額、削除、書き出し
```

データの流れ:

1. アプリがコメントの鍵ペア (ECDH P-256) を作り、公開鍵を添えて `POST /api/rooms` を呼ぶ。Worker がルーム ID とホスト用の鍵を乱数で作り、Durable Object に鍵のハッシュと公開鍵を渡す。
   Durable Object は設定を保存し、作成の 24 時間後にアラームを 1 つ仕掛ける。応答 (`roomId`、`hostKey`、`joinUrl`、`expiresAt`) に鍵が載るのはこの 1 回だけ。アプリは `joinUrl` を使わず、参加用 URL を接続先と `roomId` から自分で組み立てる (→ 6.1)
2. アプリはホスト用の鍵と秘密鍵を暗号化して保存し、`ws-ticket` で取ったチケットで WebSocket をつなぐ。つなぐとすぐ、ack されていないコメントが `snapshot` で届く
3. 参加者が参加用 URL を開き、ニックネームを入れて参加する。Worker がルームごとの署名付き cookie を発行する
4. 参加者のブラウザが、ルーム情報から公開鍵を読み、本文を検証して封をしてから投稿する。Worker が cookie と入力の形を検証し、Durable Object が封をしたままキュー (SQLite) に入れて、接続中のアプリへ `comment` を送る
5. アプリは封を開け、平文を検証し、手元のファイルに書き、書き終えてから `{ type: "ack", seq }` を送る。サーバーは `seq` 以下をキューから消す。画面に流すのは、その後
6. 参加者のブラウザは、投稿ページを出すと参加者の WebSocket (`/participant/ws`) をつなぎ、リアクションを 1 秒ぶんまとめてそこで送る。Durable Object は上限を見て、保存せず、ホストの接続だけへ転送する。参加者の接続には、何も送り返さない (→ 4.5、5.5)
7. 作成から 24 時間でアラームが鳴り、サーバーは接続を閉じて、保存しているものを全部消す。アプリの手元のコメントは残る

| 構成要素 | 役割 | 技術 |
| --- | --- | --- |
| Worker | 静的ページの配信、ルームの作成、参加者の cookie と Origin の検証、ホストのチケットの発行、Durable Object への中継 (WebSocket には接続した人の素性を付ける) | Cloudflare Workers |
| Durable Object `Room` | 1 ルームぶんの設定と、ack 前のコメントの保持。ホストの WebSocket への配信と、参加者の WebSocket からのリアクションの受け取り (役割を分ける)。期限のアラーム | SQLite storage、Hibernatable WebSocket |
| 投稿ページ | ルームの確認、ニックネームでの参加、コメントの封と投稿 | Vite、素の TypeScript (フレームワークなし) |
| デスクトップアプリ | ルームを作る、コメントを受け取って保存する、流す、一覧を見る、書き出す | Electron Forge + Vite |

Durable Object のインスタンスはルームごとに 1 つ (`env.ROOM.getByName(roomId)`)。ルームの間で状態は共有しない。

## 2. やること / やらないこと

やること:

1. ホストがアプリからルームを作る。ルームは作成から 24 時間で終わり、サーバーのデータは全部消える。複数のルームを同時に開ける (ルームごとに別の Durable Object)
2. 参加者は参加用 URL を開き、ニックネームだけで入ってコメントを投稿する
3. 投稿ごとに流れる向きを 8 種類から選ぶ
4. スパチャ: 金額を選ぶと文字に色が付く投稿。回数や残高の制限は無い。課金はしない。ユーザーごとの合計金額はアプリが手元のコメントから数える
5. ホストの Mac の画面全体に、クリックを邪魔しない透明な窓でコメントを流す
6. アプリで参加用 URL と QR コードを見せる、コメント一覧とユーザーごとのスパチャ合計金額を見る、コメントを消す、ルームのコメントを JSON で書き出す
7. コメントの正本はホストのアプリ。手元のファイルに書いてから ack を送り、サーバーはその分を消す (→ 8.4)
8. コメントの本文は、ホストのアプリの公開鍵あてに暗号化して送る。サーバーは平文を持たない (→ 4.7)
9. リアクション: Google Meet のように絵文字をワンタップで飛ばす。同じリアクションが短時間に集まると、種類ごとの演出が出る (→ 4.5、8.5)
10. スパチャの演出: 高額スパチャの表示、合計金額の節目のお祝い (→ 8.6)

やらないこと (頼まれていないので作らない。または、採らないと決めた):

- 課金、決済、チャージ、スパチャの回数や残高の制限
- ウェブからのルーム作成 (ルームはアプリからだけ作る。→ 11 の 6)
- ルームの期限の延長や変更。ルームを期限より前にサーバーから消すこと (アプリの「End room」は、アプリがルームを手放すだけ。→ 8.3)
- サーバーがコメントを期限まで持ち続けること (→ 11 の 8)
- 悪意のある JavaScript を配るサーバーへの対策 (投稿ページの JavaScript は同じサーバーが配る。コメントの暗号化はこれを防がない。→ 4.7)
- ニックネーム、向き、速度、スパチャの金額、リアクションの暗号化 (サーバーが見える。→ 4.7)
- メールアドレスや参加者の一覧のサーバーでの保存 (→ 5.1、5.4)。ニックネームの重複の禁止や、なりすましの対策
- 表示するディスプレイの選択 (プライマリディスプレイ固定)
- 投稿ページでのコメント一覧表示 (一覧はアプリだけで見る)
- NG ワード、通報、BAN
- Windows / Linux 対応、アプリの自動更新

## 2.5 無料で運用する

全体を無料の範囲で動かす (本人の指示)。有料のプラン、有料の機能、有料の外部サービスを足さない。

| 対象 | 無料で使うもの | 設計への影響 |
| --- | --- | --- |
| Cloudflare | Workers Free プラン、`workers.dev` のドメイン | 下の上限に収める。独自ドメインは使わない |
| アプリの配布 | Developer ID で署名し、Apple の公証を受ける (Apple Developer Program は有料。この表で唯一、本人の指示で無料の範囲の外に出る。→ 11 の 24) | GitHub Actions がビルドして GitHub Releases に出す (→ 11 の 24)。自分でビルドするときは `pnpm --filter @gayagaya/desktop run make` (署名なし) |
| CI | GitHub Actions の `ubuntu-latest` | 検査 (`ci.yml`) は macOS の runner を使わない。アプリのテストは純粋関数と Node だけで動くので Linux で動く。macOS の runner を使うのはリリースのビルドだけ (public リポジトリでは無料。private にすると消費が 10 倍になる) |

Workers Free プランの Durable Objects の上限 (1 日あたり、UTC 0 時にリセット。設計時に 2026-12 に確認した値で、この改訂では確かめ直していない):

| 項目 | 上限 |
| --- | --- |
| リクエスト (HTTP、RPC、WebSocket の受信メッセージ。メッセージは 20 件で 1 リクエスト) | 100,000 |
| 実行時間 | 13,000 GB 秒 |
| SQLite の行の書き込み (削除を含む) | 100,000 |
| SQLite の行の読み取り | 5,000,000 |
| 保存容量 | 5 GB |

ルームごとに Durable Object を分けても、この上限はルームごとには増えない。数えるのはアカウント全体 (Cloudflare の料金の文書による。実測はしていない)。
上限を超えると課金はされず、その種類の操作がエラーになる。つまり超えるとイベントの途中で投稿できなくなる。
そのため次を守る:

- **リアクションは 1 回ずつ送らず、WebSocket で送る。** 投稿ページが 1 秒ぶんをまとめて 1 メッセージにし、参加者の WebSocket で送る (→ 4.5)。
  WebSocket のメッセージは Worker のリクエストに数えない。Durable Object は受信 20 メッセージを 1 リクエストと数える。
  HTTP で 1 秒に 1 リクエストずつ送っていた間は、100 人が連打し続けると約 17 分で 1 日の上限に届いた
- **リアクションを保存しない。** キューにも入れない。行の書き込みの上限を連打で使い切らないため
- **Durable Object を起こしたままにしない。** Hibernatable WebSocket を使い、`setInterval` と定期的な ping を Durable Object に置かない。
  ルームのアラームは作成時に 1 つだけ仕掛け、鳴るのは期限の 1 回だけ。投稿の間隔と、IP ごとの投稿・参加の制限はメモリだけで持つ (休止して忘れても制限が緩むだけ)。
  ルーム作成の回数だけは、緩むと困るので Durable Object に書く (→ 4.6)。そのアラームは IP ごとに、窓 (24 時間) の中の作成の数だけ、多くて 3 回鳴る
- **静的ファイルを Worker に通さない。** `run_worker_first` は `/api/*` と `/r/*` だけにする。
  `/r/*` は、どのルーム ID にも同じ HTML を返すために Worker を通す。つまり参加用 URL を開くたびに Worker が 1 回動く
- **snapshot は預かっている全部を返す。** 預かるのは 2,000 件までなので (→ 4.4)、読み取りはアプリの接続 1 回につき最大 2,000 行
- Durable Object が上限のエラーを返したら、Worker は 503 と「Today's limit has been reached. Try again tomorrow.」を返す。握りつぶさない

目安: 1 件のコメントは Worker 1 リクエスト + Durable Object 1 リクエスト + アプリからの ack 1 メッセージ。
行の書き込みは、追加で 1 行、ack での削除で 1 行 (`client_id` の一意インデックスの分は数えていない)。
参加者の WebSocket は、つなぐたびに Worker 1 リクエスト + Durable Object 1 リクエスト。1 人が 1 回つなぎ、切れたときだけ増える
(再接続は間隔を空けて回数も限る。→ 4.4、7)。つないだあとのリアクションは Worker のリクエストにならない。

**20 メッセージを 1 リクエストと数えることについて。** この数え方は、2026-12-11 に、このアカウントで 150,000 メッセージを送り、
1 日の上限 100,000 に当たらなかったことを確かめた (実測)。Cloudflare の料金のページ (→ 12) は 20:1 を「課金のため」と書いているだけで、
無料枠の上限に同じ数え方を使うとは書いていない。実測はいまの挙動を示すだけで、Cloudflare が約束しているものではない。外れたときは、
リアクションの送信が 20 倍のリクエストとして数えられ (100 人の連打で 10 万に届くまで約 17 分)、使い切ると、その日はコメントも止まる。

**容量の見積もり (正直なところ)。** 100 人が 10 秒に 1 件ずつ投稿すると 1 秒に 10 件。1 件のコメントは Durable Object のリクエスト 1 回と
行の書き込み 2 行 (追加と、ack での削除) なので、1 秒に 20 行で、1 日 10 万行の書き込みを約 80 分 (100,000 ÷ 20 = 5,000 秒) で使い切る。
100 人が 1 秒に 1 メッセージでリアクションを連打し続けると、1 秒に 100 メッセージで、Durable Object のリクエストは 1 秒に 5 回 (100 ÷ 20)、
Worker のリクエストは 0。1 日 10 万リクエストに届くまで約 5.5 時間 (100,000 ÷ 5 = 20,000 秒)。HTTP で送っていた頃は約 17 分 (100,000 ÷ 100 = 1,000 秒) だった。
1 つの接続が上限を無視して連投しても、ユーザーごとの間隔で 10 秒に 20 回断られた時点で接続を閉じる (→ 4.4)。閉じられるまでに使うのは、1 つの接続あたり受信数十メッセージ (Durable Object のリクエスト 2 回ほど) で、
閉じられたあとはつなぎ直さないと送れず、つなぎ直しは IP ごとの接続の上限 (→ 4.6) と、参加し直しの上限 (1 分に 300 回) に当たる。
IP ごとの上限 (→ 4.6) は一時的な殺到を抑えるだけで、1 日の無料枠を守るものではない。
入れていない対策: ホストが接続している間はコメントを行に書かずメモリに置く、有料プランにする。

ルーム ID の形式が正しければ、存在しないルームへの問い合わせでも、その名前の Durable Object に `getInfo` を呼ぶ。
保存は何も作らない (テーブルはルームを作ったときにだけ作る) が、リクエストとしては数える。

ルームを 1 つ作るたびに、Durable Object の呼び出しが 1 回 (制限の確認と記録)、行の書き込みが 1 行、IP の最初の作成ではアラームの設定が 1 回、増える。
作成に失敗したときは、記録を取り消す呼び出しがもう 1 回。IP ごとの制限は、断るときも Durable Object を 1 回呼ぶ (Worker だけでは数えられない) ので、
**制限は 1 日のリクエスト上限を守る手段ではない**。同じ部屋に毎秒送り続ける相手は、断られてもリクエストとして数えられる。守れるのは、部屋を埋め尽くされること、ホストの画面に流れ込まれること、ルームとその書き込みを無制限に作られることまで。

## 3. リポジトリ構成

pnpm workspace にする。Worker とアプリで、検証スキーマ・型・定数 (向きの一覧、スパチャの金額と色) を共有するため。
`*.test.ts` は対象のファイルの隣に置き、下の一覧では省く。

```
package.json              ルート。scripts: check / lint / format / typecheck / test を全 workspace に流す
pnpm-workspace.yaml
pnpm-lock.yaml
tsconfig.json
.gitignore
.node-version
.oxlintrc.json / .oxfmtrc.json
.github/workflows/ci.yml
.github/workflows/release.yml   リリース (→ 11 の 24)
scripts/setup-release-env.sh   リリース用の GitHub environment を作る (最初に 1 回)
docs/design.md            この文書
docs/assets/              README 用の画像: `gaya-dark.gif` / `gaya-light.gif` (動くアイコン)、`icon-dark.svg` / `icon-light.svg` (その元の絵)
packages/shared/
  src/index.ts            全部をまとめて export する
  src/schemas.ts          valibot のスキーマ (API の入出力、WebSocket のイベントとメッセージ)
  src/types.ts            スキーマから導出した型
  src/sealedBody.ts       コメント本文の封 (`seal` / `open`、鍵ペアの生成、base64url、封の長さの定数。→ 4.7)
  src/publicKey.ts        ホストの公開鍵のスキーマ
  src/directions.ts       向きの定義
  src/flowShape.ts        向きごとの道の形 (まっすぐ・ジグザグ・カーブ) と、その波の計算 (オーバーレイと投稿ページで共通)
  src/superchat.ts        スパチャの金額と色の定義 (色は発表者の画面用の color と、画面部品用の uiColor)
  src/signature.ts        署名 (文字が点にほどけて流れる 2 本の列) の座標。SVG は操作窓と投稿ページがそれぞれ組む
  src/reactions.ts        リアクションの種類、コンボのしきい値
  src/constants.ts        文字数上限、ルームの寿命、預かる件数、流れる時間、演出のしきい値など
apps/server/              conf-board と同じ形
  wrangler.jsonc
  vite.config.ts
  vitest.config.ts
  index.html              投稿ページ
  public/favicon.svg      投稿ページの favicon (`index.html` から `/favicon.svg` で読む)
  .dev.vars.example       ローカルの secret の雛形 (SESSION_SECRET と、任意の Google の資格情報)
  worker-configuration.d.ts  `pnpm run types` が作る Env の型 (整形の対象外)
  src/worker/index.ts     ルーティング (パスとメソッドの表)
  src/worker/roomRoutes.ts  ルームの作成・情報・参加・me・退出・コメント・参加者の WebSocket の処理
  src/worker/hostRoutes.ts  ホストのチケットの発行と、WebSocket の中継
  src/worker/socketIdentity.ts  WebSocket の素性 (役割、参加者の ID、IP の鍵) の形と、Worker が付けるヘッダー (→ 5.5)
  src/worker/googleRoutes.ts  `GET /api/config`、Google ログインの開始と完了 (→ 5.4)
  src/worker/googleClient.ts  認可 URL の組み立て、コードの交換、ID トークンの検証。メールは検証の中だけで使う
  src/worker/googleFlow.ts  state の cookie と「確認済み」の cookie の発行・検証
  src/worker/googleConfig.ts  Google ログインの URL・cookie 名・用途 (`aud`) などの定数、資格情報の読み取り
  src/worker/emailDomain.ts  許可ドメインとメールのドメインの完全一致の判定
  src/worker/http.ts      応答の組み立て、Origin の確認、本文の検証 (サイズ上限つき)
  src/worker/session.ts   参加者の cookie の発行と検証
  src/worker/cookies.ts   `__Host-` の cookie の読み書きの共通部分
  src/worker/host-auth.ts ホストの Bearer の取り出しと、WebSocket 用チケットの発行・検証 (→ 5.3)
  src/worker/tokens.ts    乱数、SHA-256、HMAC-SHA-256、定数時間の比較
  src/worker/clientIp.ts  呼び出し元の IP から、上限の記録に使う鍵 (HMAC) を作る (→ 4.6)
  src/worker/limiter.ts   IP ごとの Durable Object `Limiter`。ルームの作成時刻を持つ (→ 4.6)
  src/worker/room.ts      Durable Object `Room`
  src/worker/roomConfig.ts  Durable Object に置く設定の型 (参加方法、許可ドメインを含む)と、期限の計算
  src/worker/commentQueue.ts  ack 前のコメントの待ち行列 (SQLite)
  src/worker/rateLimit.ts 同じ参加者の投稿間隔の制限と、IP ごとの窓の制限 (メモリだけ)
  src/worker/test-helpers.ts / test-env.d.ts  Worker のテスト用の道具
  src/web/                投稿ページ (フレームワークなし)
    main.ts               パスを見て、案内の画面かルームの画面かを選ぶ
    landing.ts            ルーム以外のパスの案内の画面
    entry.ts              入口の画面 (案内・参加・ログイン・行き止まり) の骨組み。上半分に署名、下にワードマークと一言
    trail.ts              署名 (文字が点にほどけて流れる 2 本の列) の SVG。座標は shared の signature.ts
    eggBurst.ts / eggPlay.ts  署名を触るとコメントが流れる隠し演出 (案内は出さない。連打すると 1 度だけ「弾幕！」)。決める部分と描く部分を分けてある
    roomFlow.ts           ルームの確認、参加の有無で参加画面と投稿ページを切り替える
    join.ts               ニックネームを入れて参加する画面
    signIn.ts / signInError.ts  Google ログイン必須のルームの、ログイン前の画面と、戻ったときの `?error=` の読み取り
    message.ts            行き止まりの画面 (ルームが無い、読み込めない)
    postingPage.ts        参加済みの画面の組み立て (上部のバー、設定、投稿、リアクション)
    texts.ts              共通の文言
    settingsCard.ts       向きと速度の折り畳みカード
    settings.ts           向き・速度・ニックネームの保存と読み込み (localStorage)
    postForm.ts           本文、スパチャ、送信
    firstPost.ts          最初の 1 通の一言の候補と、案内を出している間の状態 (テスト対象)
    flowPath.ts           向きごとの進行方向と経路の点列の計算 (形そのものは shared の flowShape.ts。テスト対象)
    flyOff.ts             送れたときに文字を飛ばす演出
    reactions.ts          リアクションのバーと 1 秒ごとの送信 (参加者の WebSocket へ)
    participantSocket.ts  参加者の WebSocket の接続と再接続 (URL、待ち時間、閉じたあとの判断は純粋関数でテスト対象)
    reactionBatch.ts      1 秒ぶんの押下の集計と上限 (テスト対象)
    chips.ts              チップ状の選択ボタン
    directions.ts         向きの矢印アイコン
    api.ts                fetch と応答の検証 (shared のスキーマ)
    dom.ts / motion.ts    DOM の小道具と、揺れなどの短い動き
    wordmark.ts           ブランド表示 (ワードマークと、上部のバーの署名)
    style.css
apps/desktop/             twin と同じ形
  forge.config.mts        Electron Forge の設定 (`packagerConfig.icon` は `./assets/icon`)
  assets/icon.icns        アプリのアイコン (macOS 用)。元の絵は `assets/appicon-1024.svg`
  vite.main.config.mts    main への GAYAGAYA_SERVER_URL の埋め込み (→ 9)
  vite.preload.config.mts / vite.renderer.config.mts
  src/main.ts             窓、IPC、RoomController の組み立て
  src/preload.ts          renderer に出す API (→ 8.1)
  src/declarations.d.ts   Forge Vite plugin と GAYAGAYA_SERVER_URL の定数の宣言
  src/shared/types.ts     main と renderer の間で共有する型 (ルームの状態、イベント、API)
  src/shared/canCreateRoom.ts  今の状態から新しいルームを作ってよいかの判定 (純粋関数。main の状態機械と操作窓のボタンが同じものを使う。→ 8.3)
  src/main/windows.ts     オーバーレイ窓と操作窓の生成
  src/main/roomController.ts  ルームの状態・記録・接続を持つ main の唯一の持ち主 (→ 8.3、8.4)
  src/main/roomState.ts   ルームの状態機械 (純粋関数、テスト対象。→ 8.3)
  src/main/roomApi.ts     `POST /api/rooms` の呼び出し (応答の `joinUrl` は読まない)
  src/main/roomStore.ts   今のルームと鍵 (ホスト用の鍵、コメントの秘密鍵) の保存 (safeStorage)
  src/main/roomKeys.ts    コメントの鍵ペアの生成と、保存した鍵の読み込み (秘密鍵は main の中だけ。→ 4.7)
  src/main/sealedComments.ts  届いたコメントの封を開け、平文を検証して `Comment` にする
  src/main/commentLog.ts  コメントの記録 (ndjson)、削除した id の記録 (`.deleted`)、ack する seq の決め方
  src/main/exportRoom.ts  JSON の書き出し
  src/main/connection.ts  チケットの取得、WebSocket 接続と再接続
  src/main/serverUrl.ts   接続先 (ビルド時の GAYAGAYA_SERVER_URL) の解決と、参加用 URL の組み立て (`joinUrlFor`)
  src/main/userFacingError.ts  利用者に見せてよいエラーの印
  src/overlay/            オーバーレイ窓の renderer
    main.ts               イベントを各層へ振り分ける
    comments.ts           コメントの描画と弾幕の複製
    reactions.ts          浮かぶ絵文字とコンボの接続
    gauges.ts             コンボのゲージ
    spotlight.ts          高額スパチャの上部表示
    centerText.ts         中央の大きな文字
    centerSlot.ts         中央の文字を置く縦位置の枠の選び方 (純粋関数、テスト対象)
    fever.ts              FEVER の縁の光とバッジ
    motion.ts             動きを減らす設定の判定 (共通)
    textStyle.ts          文字数による大きさと mood (純粋関数、テスト対象)
    lanes.ts / flow.ts    レーンの選択と向き → 開始位置と終了位置 (純粋関数、テスト対象)
    combo.ts              リアクションのコンボ判定 (純粋関数、テスト対象)
    capacity.ts           画面に同時に置ける数の上限の判定 (純粋関数、テスト対象)
    viewport.ts           窓のうち画面に見えている高さ (純粋関数、テスト対象)
    barrage.ts / heat.ts / milestones.ts  弾幕、盛り上がり、合計の節目の判定 (純粋関数、テスト対象)
    effects/              コンボとスパチャの canvas / DOM 演出 (index.ts と、種類ごとのファイル、共通の canvas.ts。救急車・パトカー・レーシングカー・カニは走る向きと速さだけが違うので runners.ts に 1 つにまとめた)
    index.html / style.css
  src/control/            操作窓の renderer
    main.ts               状態の保持と、ボタンの組み立て
    state.ts              イベントの適用と、ユーザーごとの合計の計算 (純粋関数、テスト対象)
    roomPanel.ts          ルーム欄 (状態ごとの表示、参加用 URL、期限、ボタン)
    qr.ts                 参加用 URL の QR コード (SVG)
    directions.ts         コメントの向きを一覧に出す矢印
    trail.ts              署名の SVG (参加ページの trail.ts と同じ。バンドルが別なので写して持つ)
    lists.ts              コメント一覧とユーザー一覧
    dom.ts                DOM の小道具と、金額・時刻の表示
    index.html / style.css
```

アイコン: アプリのアイコン (`apps/desktop/assets/icon.icns`) は静止画。macOS のアプリのアイコンは動かせないため。
動くのは README の GIF (`docs/assets/gaya-*.gif`) だけで、ダーク / ライトの配色に合わせて `<picture>` で切り替える。
投稿ページの favicon は `apps/server/public/favicon.svg`。

既存実装に合わせる点:

- パッケージマネージャ、lint、整形、テスト: pnpm、oxlint、oxfmt、vitest。設定は conf-board の `.oxlintrc.json` / `.oxfmtrc.json` / `tsconfig.json` を写す
- Worker のテスト: `@cloudflare/vitest-pool-workers` (フェーズ 2 時点で `@cloudflare/vitest-plugin` に改名済みで将来更新されない旨の警告が出る。移行は互換日の見直しとまとめて行う)
- 検証: valibot。セッションとチケットの署名: jose
- 依存の版: conf-board と twin の `package.json` に揃え、導入時に最新の安定版を確かめる。`compatibility_date` は実装日にする (ただしフェーズ 2 時点では `@cloudflare/vitest-pool-workers` の workerd が対応する最新日付 2026-08-22 に合わせた。ツール側が追いついたら実装日に上げる))
- `pnpm-workspace.yaml` に `nodeLinker: hoisted` を入れる。Electron Forge が平らな `node_modules` を前提にするため (twin の `pnpm-workspace.yaml` に同じ記述と理由がある)。`minimumReleaseAge` と `allowBuilds` も twin / conf-board に倣う
- QR コードのために、アプリに `qrcode-generator` 2.0.4 (MIT、依存なし) を足した。符号化を自前で書くと数百行になり、スマホからの参加にはほぼ必須のため

採らなかった案:

- リポジトリを 2 つに分ける: スキーマと定数を二重に持つことになり、向きや色を足すたびにずれる
- 1 つのパッケージに両方入れる: Electron Forge と `@cloudflare/vite-plugin` が Vite の設定を取り合う

## 4. データ

### 4.1 サーバーに置くもの (Durable Object)

ルームごとの Durable Object (`Room`) が持つのは次の 2 つだけ。IP ごとのルーム作成の記録は、別のクラス `Limiter` が持つ (→ 4.6)。ユーザーのテーブルも、スパチャの合計も、リアクションも置かない。

1. 設定: KV のキー `config` に `{ createdAt, hostKeyHash, publicKey }` (と、参加方法の `access`、`allowedDomains`)。`hostKeyHash` はホスト用の鍵の SHA-256 (hex)。鍵そのものは保存しない。
   `publicKey` はホストのアプリの公開鍵 (→ 4.7)。これが無い (公開鍵を渡さない旧版のアプリが作った) ルームは、本文に封をできないので、存在しないものとして扱う
2. コメントのキュー (SQLite のテーブル `comments`): ホストのアプリがまだ ack していないコメントだけ

```sql
CREATE TABLE comments (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,  -- ルームの中の通し番号。ack や上限で消えた番号も再利用しない
  id TEXT NOT NULL,
  client_id TEXT NOT NULL UNIQUE,         -- 二重送信の防止 (conf-board と同じ)
  user_id TEXT NOT NULL,                  -- 参加のたびに作る乱数 (→ 5.2)
  user_name TEXT NOT NULL,                -- ニックネーム
  body TEXT NOT NULL,                     -- 封をした本文 (→ 4.7)。サーバーは平文を持たない。列の名前は body のまま
  direction TEXT NOT NULL,
  superchat_amount INTEGER,               -- スパチャの金額 (表示は 💰 を付ける。通貨ではない)。NULL なら通常のコメント
  flow_speed TEXT NOT NULL,               -- 投稿ページで選んだ速度 (slow / normal / fast)
  created_at INTEGER NOT NULL
);
```

- テーブルはルームを作った (`create`) ときにだけ作る。ルームが無いのに問い合わせが来ても、テーブルは作らない
- `seq` を AUTOINCREMENT にするのは、アプリが「seq N まで受け取った」と言えば、それより後は必ず新しいコメントだと言えるようにするため
- 上限は 2,000 件。超えたら `seq` の小さい順に捨てる (→ 4.4)。ホストが長く不在のとき、古いものから失われる
- `client_id` が預かり中のコメントにあれば、保存済みのコメントをそのまま返し、配信し直さない。
  ack で消えた後の再送は新しいコメントになる (アプリが受け取り済みなので二重に表示されうるが、許容する)
- 作成から 24 時間のアラームで、キューも設定も全部消す (`deleteAll`)。期限を過ぎたら、アラームが遅れていても無いものとして扱う
- migration の仕組みは持たない。テーブルは `CREATE TABLE IF NOT EXISTS` でルームの作成時に作るだけで、`wrangler.jsonc` の migration は Durable Object のクラスの登録 (`Room` が `v1`、`Limiter` が `v2`) だけ

セッションは保存しない (→ 5.2)。

### 4.2 向き

`packages/shared/src/directions.ts` に 8 種類を定義する。サーバーはこの一覧にない値を含むメッセージを受け取ると、接続を 1008 で閉じる。

| 値 | 動き | 投稿ページのアイコン |
| --- | --- | --- |
| `rtl` | 右 → 左 (既定) | まっすぐ左の矢印 |
| `ltr` | 左 → 右 | まっすぐ右の矢印 |
| `ttb` | 上 → 下 | ジグザグの下向き矢印 |
| `btt` | 下 → 上 | 上昇カーブの矢印 |
| `tl-br` | 左上 → 右下 | カーブの矢印 |
| `tr-bl` | 右上 → 左下 | ジグザグの矢印 |
| `bl-tr` | 左下 → 右上 | カーブの矢印 |
| `br-tl` | 右下 → 左上 | まっすぐの矢印 |

向きは投稿者がコメントごとに選ぶ。文字は向きによらず横書きのまま、移動の向きだけが変わる。

投稿ページでは向きを矢印のアイコン (自作の SVG) で示し、方角をそのまま書かない (本人の希望)。
まっすぐ・ジグザグ・カーブを混ぜ、オーバーレイの動きも同じ形を使う (→ 8.2)。
読み上げ用の名前だけを `aria-label` に持たせる。値と動きの対応は変えない。

### 4.3 スパチャ

- スパチャは「金額を付けた色付きのコメント」。金額の単位は絵文字の 💰 (`packages/shared/src/superchat.ts` の `AMOUNT_UNIT`)で、通貨ではない。実際の課金はしない
- 金額の表示は `formatAmount` (同じファイル) の 1 つだけ。単位を数字の前に空白なしで置き、数字は桁区切りにする (例: `💰1,000`)。投稿ページ、オーバーレイ、アプリの一覧が同じ形を使う
- 金額は `packages/shared/src/superchat.ts` に固定で定義した 5 段階から選ぶ。色は金額で決まる

  | 金額 | 色 |
  | --- | --- |
  | 💰100 | 青 |
  | 💰500 | 緑 |
  | 💰1,000 | 黄 |
  | 💰5,000 | 橙 |
  | 💰10,000 | 赤 |

- 色の値は 2 つ持つ (`packages/shared` の `SUPERCHATS`)。`color` は発表者の画面に流れる色 (オーバーレイの文字と、送ったときに飛ぶ文字) でそのまま使い、
  `uiColor` は操作窓と参加ページの部品 (チップの点・枠・一覧の金額) 用に、暗い面になじむよう彩度を落とした同じ色相の値。5 段の順序と見分けは変えない
- 通常のコメントは白文字に黒の縁取り (「草」だけ、「888」だけのコメントは表示側で緑と黄色になる。→ 8.2)。スパチャの色はその色より優先する。青と緑は、明るい背景でも暗い背景でも読めるよう、明るめの色にしている
- 回数、残高、チャージの制限は無い。誰でも何度でも投げられる
- サーバーは一覧にない金額を 400 で拒否する。金額はコメントに付いてアプリへ届くだけで、サーバーは合計を持たない
- ユーザーごとの合計金額は、アプリが手元のコメントの記録から数える (`src/control/state.ts` の `userTotals`)。
  ユーザーは参加のたびに作る ID で区別するので、同じ人が参加し直す (退出や cookie の削除) と別のユーザーとして数える。
  名前は、そのユーザーの一番新しいコメントのものを使う
- コメントを削除すると、そのコメントの金額は合計から減る (旧設計の「削除しても減らさない」は、合計を列に持つ前提だった。今は持たない)
- 画面に流すときは色だけを変える。金額は流さず、アプリの一覧に出す
- 「スパチャ」という呼び方と段階は、後で変えるかもしれない。上の記述は今のコードの動き

採らなかった案:

- 使える回数をユーザーごとに持ち、ホストが変える: 本人の判断でやめた。制限をかけない
- 残高をチャージして使う: 同上
- 金額の自由入力: 色との対応を別に決める必要があり、入力の検証も増える
- 合計をサーバーのユーザーのテーブルに持つ: アプリが手元のコメントから数えれば足り、サーバーに残すデータと消す責任が増えるだけになる

### 4.4 上限

| 項目 | 値 |
| --- | --- |
| コメント本文 (平文) | 1〜140 文字 (コードポイント単位。conf-board の `codePointLength` と同じ数え方。前後の空白は取り除いてから数える)。制御文字 (`\p{Cc}`) と、表示の向きを上書きする文字 (U+202A–U+202E、U+2066–U+2069) は不可。絵文字の連結 (ZWJ) と異体字セレクタは通す。確かめるのは、封をする前の投稿ページと、封を開けた後のアプリ。サーバーは平文を見ないので確かめない |
| コメント本文 (封をしたもの) | base64url (`A-Z a-z 0-9 _ -`) で 126〜871 文字 (`MIN_SEALED_BODY_LENGTH`、`MAX_SEALED_BODY_LENGTH`)。サーバーが確かめるのは、この形と長さだけ。超えたら 400「The comment isn't valid.」。上限は、1 文字 4 バイトの絵文字を 140 個並べた本文の封の長さ (→ 4.7) |
| ニックネーム | 1〜20 文字 (コードポイント単位。前後の空白は取り除いてから数える)。制御文字 (`\p{Cc}`) と書式文字 (`\p{Cf}`。ゼロ幅スペースや向きの制御など) は 400 |
| リクエスト本文 | 4096 バイト。超えたら 400 |
| コメントの投稿間隔 | 同じ参加者 (cookie の ID) は 1 秒に 1 件まで。超えたら 429 |
| リアクションの間隔 | 投稿ページは 1 秒ごとに 1 メッセージを送る (`REACTION_SEND_INTERVAL_MS`)。サーバーは同じ参加者から 500 ミリ秒以上あいたものを受け付ける (`REACTION_MIN_ACCEPT_INTERVAL_MS`。1 秒に多くて 2 通)。送信の間隔より短くしてあるのは、タイマーや回線のゆらぎで 1 秒より早く着いたメッセージを捨てないため (捨てた分は再送しない)。超えたものは返信せずに捨てる (接続は開けたまま)。1 メッセージに合計 10 回ぶんまで |
| リアクションの連投 | ユーザーごとの間隔で断られた回数が、10 秒の窓の中で 20 回に届いた接続は、1008 で閉じる (`PARTICIPANT_REJECTIONS_BEFORE_CLOSE`、`PARTICIPANT_REJECTION_WINDOW_MS`)。IP の予算で断った分は数えない。数えるのはユーザー ID ごとにメモリだけで、休止すると忘れる |
| コメントの IP ごとの上限 | 同じ IP は 1 つのルームで 10 秒に 150 件まで (`COMMENTS_PER_IP_PER_10S`)。超えたら 429「Too many posts from this network. Wait a few seconds.」 |
| リアクションの IP ごとの上限 | 同じ IP は 1 つのルームで 10 秒に 1500 メッセージまで (`REACTION_REQUESTS_PER_IP_PER_10S`。名前は HTTP の頃のまま)。超えたものは返信せずに捨てる |
| 参加者の WebSocket のメッセージ | 1024 文字まで (`MAX_PARTICIPANT_MESSAGE_CHARS`)。超える、バイナリ、JSON でない、形が違う、`reactions` 以外の種類は、1008 で接続を閉じる |
| 参加者の WebSocket の接続 | 同じ参加者 (cookie の ID) は 1 つのルームに 1 本まで。新しい接続は古い方を 4001 で閉じる (`PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE`)。同じ IP は 1 つのルームに 1 分に 400 回までつなぎにいける (`PARTICIPANT_CONNECTS_PER_IP_PER_MINUTE`)。超えたら 429「Too many connections from this network. Wait a minute.」 |
| 参加の IP ごとの上限 | 同じ IP は 1 つのルームに 1 分に 300 回まで (`JOINS_PER_IP_PER_MINUTE`)。超えたら 429「Too many people joined from this network. Wait a minute.」 |
| Google ログインの IP ごとの上限 | 同じ IP は 1 つのルームに、開始 (`SIGN_IN_STARTS_PER_IP_PER_MINUTE`) と完了 (`SIGN_IN_CALLBACKS_PER_IP_PER_MINUTE`) をそれぞれ 1 分に 300 回まで。参加とは別の予算。超えたら、投稿ページへ `?error=limited` で戻す (→ 5.4) |
| ルームの作成 | 同じ IP は 24 時間に 3 つまで (`ROOM_CREATIONS_PER_IP`、`ROOM_CREATION_WINDOW_MS`)。超えたら 429「You can create up to 3 rooms per 24 hours.」。ブラウザの別オリジンからは 403 (→ 6.1) |
| ルームの寿命 | 作成から 24 時間。参加者の cookie の期限も同じ時刻 |
| 預かるコメント | ack 前のものを 2,000 件まで。超えたら古い順に捨てる。`snapshot` はこの全部 |
| ホストのチケット | 30 秒 |
| ルーム ID | 16〜64 文字の `A-Z a-z 0-9 _ -`。作るときは 16 バイトの乱数 (22 文字)。ホスト用の鍵は 32 バイトの乱数 (43 文字) |
| アプリの再接続の間隔 | 1 秒から倍にして最大 30 秒 (→ 8.4) |
| 投稿ページの再接続の間隔 | 1 秒から倍にして最大 30 秒。半分は揺らす。開かないまま閉じる接続が 10 回続いたら止め、画面に戻る (`visibilitychange`) か回線が戻る (`online`) と再開する。10 秒以上つながっていたら数え直す。1001、1008 で閉じられたら再接続しない。4001 (同じ人の別のタブに取られた) で閉じられたら、すぐには取り返さず、画面に戻ったときに再開する (→ 7) |
| 流れる時間 | 6 秒 (既定。投稿ページで 9 / 6 / 4 / 0.8 秒を選び、コメントごとにその値で流す。表示名は Slow / Normal / Fast / Ultrafast) |

投稿の間隔と IP ごとの投稿・参加の制限はメモリだけで持つので、Durable Object が休止して作り直されると、その分は緩む。
ルームの作成の回数だけは、Durable Object に書いて持つ (→ 4.6)。

### 4.5 リアクション

`packages/shared/src/reactions.ts` に 11 種類を定義する。この一覧にない値を含む `reactions` を受け取ると、サーバーは接続を 1008 で閉じる。

| 値 | 絵文字 | 意味 |
| --- | --- | --- |
| `clap` | 👏 | 拍手 |
| `laugh` | 😂 | 笑い |
| `party` | 🎉 | お祝い |
| `heart` | ❤️ | いいね |
| `wow` | 😮 | 驚き |
| `thumbsup` | 👍 | 賛成 |
| `rocket` | 🚀 | 打ち上げ |
| `ambulance` | 🚑 | 救急車 |
| `police` | 🚓 | パトカー |
| `racecar` | 🏎️ | レーシングカー |
| `crab` | 🦀 | カニ |

- リアクションはコメントとは別物。キューにもテーブルにも保存せず、コメント一覧にも出さない。
  連打されるものなので、保存すると行が増え続け、一覧がリアクションで埋まる
- 投稿ページは押された回数を種類ごとに数え、1 秒ごとにまとめて、参加者の WebSocket で送る (`{ "type": "reactions", "counts": { "clap": 3, "heart": 1 } }`。
  形は `participantMessageSchema`)。押していない 1 秒は何も送らない。無料の上限に収めるため (→ 2.5)
- 1 メッセージで送れるのは全種類の合計で 10 回まで。超えた分は投稿ページが捨てる
- 接続が開いていない間は、まとめた分を取り出さずに持ち、開いたら次の 1 秒で送る。持てるのは 10 回までで、超えた分は捨てる。HTTP には戻さない
  (戻る経路を残すと、接続が切れ続けたときに、1 回ごとに無料枠を使う経路が開いたままになる)
- サーバーは受け取ったら検証し、上限 (→ 4.4) を見て、通ったものをそのまま接続中のホストの接続だけへ配信する。アプリが繋がっていなければ、捨てる。
  上限を超えたものは、返信せずに捨てる (接続は開けたまま)。検証に落ちたものと、ユーザーごとの間隔で 10 秒に 20 回断られた接続は、1008 で接続を閉じる。
  ページは 1 秒に 1 通しか送らず、受け付けは 1 秒に 2 通までなので、ページが閉じられることはほぼ無い
- **参加者の接続が受け取るものは無い。** 参加者の接続には、`snapshot` も、`comment` も、`reaction` も送らない
  (コメントにはニックネームと封をした本文が載るので、全員の端末に流さない)。参加者が送れるのは `reactions` だけで、
  `ack` を送っても何も消えず、接続が閉じられる (→ 5.5)
- 配信するイベントに投稿者の情報は載せない (誰が押したかは画面に出さない)

採らなかった案: 「8888」「草」などの文字をコメントとして投稿するボタン。コメント一覧が埋まり、
コメントの投稿間隔の制限 (1 秒に 1 件) で連打できない。

### 4.6 IP ごとの上限

ルームを作る数と、1 つのルームに流し込む量を、IP ごとに抑える。無料枠を 1 台のマシンで使い切られないことと、1 台がルームを埋め尽くせないことが目的。
有料の Rate Limiting は使わない (→ 2.5)。

**IP の取り方と鍵。** `CF-Connecting-IP` ヘッダーだけを見る (`src/worker/clientIp.ts`)。Cloudflare 上では利用者が書き換えられない。
`X-Forwarded-For` などは見ない。Cloudflare の外では利用者が自由に書けて、上限を避けられてしまう。

- **ローカルの開発は上限を掛けない。** リクエスト先のホスト名 (`new URL(request.url).hostname`) が `localhost`、`127.0.0.1`、`[::1]` のときだけ、鍵を作らず (`clientIpKey` が `null` を返す)、
  呼び出し側は IP ごとの上限 (ルームの作成、コメント、リアクション、参加、参加者の WebSocket の接続) を飛ばす。ユーザーごとの上限は残る。
  `vite dev` は `CF-Connecting-IP` を付けないので、これが無いと開発する全員が 24 時間に 3 つしかルームを作れない。
  ホスト名は Cloudflare の端が検証するので、デプロイした Worker では利用者が偽れない。
  「ヘッダーが無い」ことは目印にしない。付かない経路があったときに、上限が全員ぶん外れてしまうため
- ローカルでないホスト名でヘッダーが無いときは、固定の文字列 `unknown` として扱い、全員が 1 つの区画を共有する (緩めずに、厳しいほうへ倒す)
- IPv6 は先頭の 64 ビット (/64) を 1 つの IP として数える。家庭の回線は /64 をまるごと持つので、アドレス単位で数えると、アドレスを変えるだけで上限を避けられる。
  `::` を展開してから先頭 4 つの 16 ビットを使い、IPv4 射影 (`::ffff:a.b.c.d`) は IPv4 として数える。壊れた入力は落とさず、そのままの文字列を鍵の入力にする
IP は保存も、ログへの出力も、応答への出力もしない。`HMAC-SHA-256(SESSION_SECRET, "ip:" + IP)` の先頭 128 ビット (hex で 32 文字) を鍵にして、記録にはこの鍵だけを使う。
ただのハッシュにしないのは、IPv4 が 43 億通りしかなく、鍵から IP を逆算できてしまうため。`"ip:"` を付けるのは、同じ secret で署名する JWT と入力が混ざらないようにするため。

**ルームの作成。** `Limiter` という Durable Object を、IP の鍵ごとに 1 つ持つ (`env.LIMITER.getByName(鍵)`)。
置くのは KV の `creations` に、窓 (24 時間) の中の作成時刻の配列だけ (多くて 3 件)。

1. Worker が `acquireRoomCreation()` を呼ぶ。窓から出た時刻を除いた数が 3 以上なら断り、Worker は 429 を返す
2. 空きがあれば、今の時刻を足して、記録した時刻を返す。確認と記録は `await` を挟まず同期で行うので、同時の 2 つの作成が上限をまたいで通ることは無い
3. 窓の最初の作成のときだけ、窓の終わりにアラームを仕掛ける
4. Worker がルームを作る。失敗したら `releaseRoomCreation(時刻)` で記録を取り消し、元のエラーをそのまま返す (取り消しも失敗したら、ログに出し、窓が過ぎるまで枠が 1 つ減ったままになる)
5. アラームが鳴ったら、窓を過ぎた時刻を捨てる。残りがあれば一番古い分の期限にアラームを掛け直し、無ければストレージを全部消す。
   全部消すだけにしないのは、窓の途中で作った分まで忘れて、上限が 3 つより緩むため。アラームが遅れても、確認のたびに窓から出た時刻を除くので、数え方は変わらない

窓は「最初の作成から 24 時間」の固定ではなく、時刻ごとに 24 時間で空く滑る窓。

**1 つのルームの中。** `Room` がメモリだけで持つ (ストレージに書かない)。同じ IP の鍵ごとに、直近の時刻を覚える窓 (`SlidingWindowLimiter`) を、コメント、リアクション、参加、参加者の WebSocket の接続の 4 つ持つ。

- コメントとリアクションは、ユーザーごとの間隔 (→ 4.4) と IP の窓を**両方確かめてから**、両方に通ったときだけ両方に記録する (`isOpen` と `record`)。
  ユーザーの間隔で断ったものは IP の窓に数えず、1 人が連投しても同じ Wi-Fi の他の人の枠を食わない。
  IP の窓で断ったものはユーザーの間隔に数えず、断られた直後の再送が「間隔が短い」と誤って返らない。送り続けても閉め出しは延びない
- 参加者の WebSocket の接続は、`Room.fetch` が入口で数える。数えるのは通したときだけ (断った試みは記録せず、断られ続けても閉め出しは延びない)。ルームが無いときは何も書かずに 404
- 参加は `admitJoin` 1 回の呼び出しで、ルームの有無・IP の窓・期限を返す。参加し直すと別のユーザー ID になる (→ 5.2) ので、ユーザーごとの上限は逃げられる。
  IP の窓は ID に関係なく数えるので、参加し直しても予算は戻らない
- ルームが無いとき (形式は正しいが作られていない ID) は、これまでどおり何も書かずに 404

**数の根拠。** 同じ Wi-Fi の人はまとめて 1 つの IP になる (→ 11)。1 人ぶんの上限より高くして、1 つの NAT の内側に 100〜200 人いる会場でも動くようにしてある。

| 定数 | 値 | 根拠 |
| --- | --- | --- |
| `COMMENTS_PER_IP_PER_10S` | 150 | 100 人が 10 秒に 1 件ずつ投稿して 10 秒に 100 件。山場の集中 (1.5 倍) を見込んで 150 件。1 人の上限 (1 秒に 1 件) で 200 人が一斉に送れば 10 秒に 2000 件なので、スクリプトの連投は止まる |
| `REACTION_REQUESTS_PER_IP_PER_10S` | 1500 | 連打中の 1 人が 1 秒に 1 メッセージ (ページの送信間隔)。150 人が連打し続けても 10 秒に 1500 件。ユーザーごとの受け付け間隔を 500 ミリ秒にしても、ページはこれ以上送らないので、この数字は変えない |
| `PARTICIPANT_CONNECTS_PER_IP_PER_MINUTE` | 400 | 同じ Wi-Fi の 200 人が一斉に開いて、回線の瞬断で 1 回ずつつなぎ直しても通る (200 人 × 2 回)。参加 (300) より高いのは、参加は 1 人 1 回でも、接続は切れるたびに増えるため。つなぐたびに Worker と Durable Object のリクエストを 1 つずつ使うので、無制限にはしない |
| `PARTICIPANT_REJECTIONS_BEFORE_CLOSE` / `PARTICIPANT_REJECTION_WINDOW_MS` | 20 回 / 10 秒 | 正しく動くページは 1 秒に 1 通で、受け付けは 1 秒に 2 通までなので、ほぼ断られない。ゆらぎや再接続の直後のまとめ送りで数回断られても閉じず、1 秒に何百通も送る接続だけを止める |
| `MAX_PARTICIPANT_MESSAGE_CHARS` | 1024 | リアクション 1 通は、11 種類すべてを入れても 200 文字ほど。それより十分に大きく、小さな攻撃の余地だけを閉じる |
| `JOINS_PER_IP_PER_MINUTE` | 300 | 同じ Wi-Fi の 200 人が 1 分のうちに QR を読んでも通す (再読み込みの余裕込み) |
| `ROOM_CREATIONS_PER_IP` | 3 | 本人の指示 (→ 11) |

**限界。**

- 同じ Wi-Fi の 1 人が予算を使い切ると、他の人も同じ時間は投稿できない。IP で見分ける以上の防ぎ方は、今は無い
- IPv6 は /64 でまとめるので、同じ /64 の中の人 (まれに 1 つの回線を共有する別の人) もまとめて数える
- 上限は 1 日の無料枠を守らない。見積もりは 2.5
- 形式が正しく存在しないルーム ID への問い合わせは、これまでどおり Durable Object に届く (→ 2.5)。この制限では減らない
- Durable Object が休止して作り直されると、メモリの窓は空になる。ルームの作成の窓だけは、ストレージに書くので残る

### 4.7 コメント本文の暗号化 (封)

コメントの本文は、参加者のブラウザで、ホストのアプリの公開鍵あてに暗号化 (封) してから送る。サーバー (Worker と Durable Object) は封をした文字列を中継・預かるだけで、平文を持たず、読めない。読めるのはホストの Mac のアプリだけ。
実装は `packages/shared/src/sealedBody.ts` の 1 か所で、WebCrypto の上に作る (ブラウザ、Electron の main、vitest のどれでも同じコードが動く。依存は足さない)。

- 鍵ペア: アプリがルームを作るとき、main プロセスで ECDH P-256 の鍵ペアを作る。P-256 にするのは、古いスマホのブラウザの WebCrypto が X25519 に対応していないため。
  公開鍵 (非圧縮の点 65 バイトの base64url) を `POST /api/rooms` の `publicKey` (必須) に載せる。サーバーは形 (base64url、65 バイト、先頭 0x04) だけ確かめ、設定に保存し、`GET /api/rooms/<id>` で返す。投稿ページはそこから読む。参加したときに読んだ公開鍵は、退出するまでブラウザの `localStorage` に持ち (ルーム ID ごと)、再読み込みではそれを使う。参加したあとでサーバーの公開鍵が差し替わっても、封のあて先は変わらない。退出したとき、ルームが無くなった (404) ときに消す
- 秘密鍵は main プロセスの中だけに置く。`safeStorage` で暗号化して `room.json` に保存し (ホスト用の鍵と同じ扱い。→ 5.3)、読み込むときは書き出せない形で読む。`RoomSession`、IPC、renderer、書き出し、ログ、エラーメッセージには出さない
- 封をする (`seal`): 使い捨ての ECDH 鍵ペアを作り、受け取る人の公開鍵と ECDH → HKDF-SHA-256 → AES-256-GCM (nonce は 12 バイトの乱数)。HKDF の `info` に、固定の名札、ルーム ID、使い捨ての公開鍵、受け取る人の公開鍵を入れる。
  別のルームや別の鍵で作った封は、開かない。出力は base64url(`使い捨ての公開鍵 65 ‖ nonce 12 ‖ 暗号文とタグ`)。同じ本文でも毎回違う文字列になる
- 封を開ける (`open`): 逆の手順。壊れた入力、書き換え、別のルーム、別の鍵は、例外でなく失敗の値を返す。理由は区別せず、鍵の中身はどこにも出さない
- 長さ: 本文は最大 140 コードポイントで、1 コードポイントは UTF-8 で最大 4 バイト。封は 65 + 12 + 140 × 4 + 16 = 653 バイトで、base64url にして 871 文字 (`MAX_SEALED_BODY_LENGTH`)。最小は本文 1 バイトの 126 文字 (`MIN_SEALED_BODY_LENGTH`)
- 平文の検証 (1〜140 文字、制御文字と表示の向きを上書きする文字を除く) は、投稿ページが封をする前と、アプリが封を開けた後に行う (`commentTextSchema`)。サーバーは平文を見ないので、これは検証しない。サーバーが確かめるのは、封の形と長さだけ (4.4)
- 型: サーバーとアプリの間を流れるコメント (`SealedComment`、本文は封をしたままの `SealedBody`) と、アプリの中のコメント (`Comment`、本文は平文) を別の型にする。平文の `string` を封として渡すと、コンパイルが落ちる
- 投稿ページは、画面に出すもの (飛んでいく文字、最初の 1 通) に、送る前の平文を使う。応答の `body` は読まない。ブラウザに WebCrypto が無い (HTTPS でも localhost でもない) ページでは、参加の前に行き止まりの画面を出す (「Comments are encrypted on your device before they're sent, and this page can't do that. Open it over a secure (HTTPS) connection.」)
- アプリは、開けない・平文の検証に落ちたコメントを捨てる (ログには `seq` だけ。本文も鍵も出さない)。捨てても ack には数える。数えないと、サーバーが同じコメントを送り直し続け、後ろのコメントの ack も進まない (→ 8.4)

暗号化しないもの (本人の決定): ニックネーム、向き、流れる速度、スパチャの金額、リアクション。サーバーが見えるのは、これらと、投稿の時刻、封の長さ (本文の長さがおおよそ分かる)、投稿の件数。

**限界。** 投稿ページの JavaScript は同じサーバーが配る。だから、この仕組みが守るのは、サーバーや通信経路のログと保存からコメントが漏れること、サーバーの預かりに平文が残ることで、悪意のある JavaScript を配るサーバーは防げない (その JavaScript は、封をする前の平文を読める)。 また、守るのは読まれないこと (機密性) だけで、誰が書いたか・書き換えられていないか (真正性) は保証しない。公開鍵を持つ者 (サーバーを含む) は封を作れるし、封は投稿者・向き・金額と結び付いていない。
公開鍵をサーバーが持つのも同じ理由による。公開鍵を参加用 URL の `#` 以降 (QR) に載せても、ページの JavaScript が同じサーバー由来なので、守りはほとんど増えない。一方で、ルーム ID を声で伝えにくくなり、QR が細かくなり、Google ログインの移動で `#` が失われる。

採らなかった案:

- 公開鍵を参加用 URL の `#` 以降に載せる: 上の理由
- X25519 (または libsodium の sealed box): 古いブラウザの WebCrypto が X25519 に対応していない。依存を足すことにもなる
- ルームごとの共通鍵を参加者に配る: 参加者の端末のどれかから漏れると、全部の封が開く。公開鍵なら、封をする側は開けない
- 旧版 (0.0.1) が保存したルームの移行: 未リリースの機能なので、移行は作らない。秘密鍵の無い `room.json` は、壊れたものとして断らず、保存されたルームが無いものとして消す。サーバー側の、公開鍵が無いルームは存在しないものとして扱う

## 5. 認証

### 5.1 参加者: ニックネームだけ

参加者はニックネームを入れるだけで入る。サーバーはユーザーの一覧もメールアドレスも持たない。
誰かを確かめる仕組みは無く、同じニックネームを別の人が使うことも止めない。
参加者の ID とニックネームは、コメントの行 (ack まで) と cookie に付くだけで、それ以外には置かない。

1. 参加用 URL (`/r/<ルーム ID>`) を開くと、ページが `GET /api/rooms/<ルーム ID>` でルームの有無を確かめ、`GET .../me` で参加済みかを確かめる
2. 参加済みでなければ、ニックネームを入れる。`POST .../join` に `{ nickname }` を送る
3. Worker が参加者の ID (`crypto.randomUUID()`) を作り、ID とニックネームを入れた署名付きの cookie を返す (→ 5.2)
4. 以降の `comments` と、参加者の WebSocket (リアクション) は、この cookie がある参加者だけが使える

採らなかった案:

- Google ログインを必須にする: 前の版 (コミット 5677fe3 まで) の方式。クラウドに置くデータを減らす目的で、いったんやめた。
  ルームごとの任意の参加方法として戻した (→ 5.4)
- メールアドレスを保存する (マスクして保存することも含む): ホストが参加者を見分けるにはニックネームで足りる。
  保存したアドレスは、持つだけでリスクになる。人数の少ないドメインでは、マスクしてもその人だと分かる
- ユーザーをテーブルに持ち続ける: スパチャの合計はアプリが手元のコメントから数えれば足り、持てば消す責任が増えるだけになる
- メール OTP: メール送信の仕組みと OTP の保存・試行回数制限が要る。ニックネームで足りる
- Cloudflare Access: 投稿ページごと Access の背後に置けるが、Zero Trust の設定がコードの外に出て、ローカルやテストで再現できない

### 5.2 参加者のセッション

- 署名付き JWT (HS256、`SESSION_SECRET`) を cookie に入れる。中身は `sub` (参加のたびに作る ID)、`nickname`、`roomId`、`iat`、`exp`。
  `exp` はルームの期限と同じ時刻
- cookie の名前は `__Host-gayagaya-<ルーム ID>`。属性は `HttpOnly`、`Secure`、`SameSite=Lax`、`Path=/`、`Max-Age` (期限までの秒数)。
  ルームごとに別の cookie にして、別のルームの参加が混ざらないようにする。ルーム ID は cookie の名前と署名の中身の両方で縛る
- 参加し直すと、別の ID になる (cookie を消した人や、別のブラウザの同じ人は、別の参加者として数える)
- Worker が検証してから Durable Object を呼ぶ。呼び出しは Durable Object の RPC メソッドにし、
  検証済みの参加者 (`id`、`name`) を引数で渡す (`stub.postComment(user, input)`)。
  リクエストをそのまま `stub.fetch` で渡すのは、WebSocket の接続 (ホストと参加者) だけにする。そのときも、Worker が素性のヘッダーを付け直して渡す (→ 5.5)。
  利用者が付けたヘッダーや本文から投稿者を読む経路を作らない (本文に `user` を入れても無視する)
- 状態を変える API (`join`、`leave`、`comments`) と、参加者の WebSocket の接続は、`Origin` ヘッダーが自分のオリジンと一致することを確かめる (CSRF 対策、WebSocket では cross-site WebSocket hijacking 対策)。`Origin` が無いものも拒否する
- 退出 (`POST .../leave`) は cookie を消し、cookie が有効ならその人の参加者の WebSocket を閉じる。署名済みの cookie を失効させる仕組みは無い
- `SESSION_SECRET` が無ければ起動時に落とす (`wrangler.jsonc` の `secrets.required`)
- `Secure` と `__Host-` の cookie なので、http の LAN の IP アドレスなど、localhost 以外の http では保存されない見込み (確かめていない)

採らなかった案: セッションをテーブルに持つ。個別に失効できるが、今は失効させる操作が無い。

### 5.3 ホスト (アプリ): ルームごとの鍵

- ルームを作る (`POST /api/rooms`) と、Worker がホスト用の鍵を乱数で作る。応答に載せるのはこの 1 回だけで、`Cache-Control: no-store` を付ける。
  サーバーが保存するのは鍵の SHA-256 だけ。全ルーム共通のトークンは無い
- アプリは鍵を `safeStorage` で暗号化して保存する (`src/main/roomStore.ts`)。OS の暗号化が使えない環境では、平文では書かず、ルームを作らない。
  renderer には渡さない (→ 8.1)。鍵を失ったら、そのルームには戻れない。再発行する API は無い
- コメントの封を開ける秘密鍵 (→ 4.7) も、ホスト用の鍵と同じ `room.json` に、同じ `safeStorage` で暗号化して保存する。公開鍵は秘密ではないので平文で書く
- ホスト用の API は `Authorization: Bearer <鍵>` を必須にする。Worker は鍵の SHA-256 を Durable Object に渡し、定数時間で比べる
- WebSocket は接続時にヘッダーを付けられないので、先にチケットを取る:
  1. `POST /api/rooms/<ルーム ID>/host/ws-ticket` (Bearer 必須) → 30 秒で切れる署名付きチケット (JWT、`aud: "host-ws"`、`sub` にルーム ID) を返す
  2. `GET /api/rooms/<ルーム ID>/host/ws?ticket=<チケット>` で接続する。URL に載るのは短命のチケットだけで、鍵は載らない。
     チケットは使い捨てではなく、30 秒の間は何度でも使える。別のルームのチケットでは入れない
- チケットの発行と検証は `src/worker/host-auth.ts`、鍵の比較は `Room.verifyHostKey`

conf-board と違い、WebSocket を公開しない。コメントに参加者の ID とニックネームが載るため。

採らなかった案:

- 全ルーム共通の `HOST_TOKEN` (前の版の方式): ルームごとに鍵を分ければ、1 つの鍵が漏れても他のルームに及ばない。また、アプリに入力欄も要らない
- ウェブにルームを作る画面を置く: ホストはどのみちアプリが要る。アプリから作れば、鍵を画面に出すことも、貼り付けてもらうことも要らない

### 5.4 Google ログイン必須のルーム (任意)

ホストがルームの作成時に選ぶ、任意の参加方法。ニックネームだけで入る今のルーム (`access: "nickname"`、既定) の動きは変えない。
Google ログインは、デプロイした人が `GOOGLE_CLIENT_ID` と `GOOGLE_CLIENT_SECRET` の両方を設定したときだけ使える。
どちらかが無い、または空なら使えず、`GET /api/config` は `{ googleSignIn: false }` を返し、`access: "google"` のルームの作成は 400 で断る。
secret は応答にも、ログにも出さない。

- 作成: `POST /api/rooms` に `{ publicKey, access?: "nickname" | "google", allowedDomains?: string[] }` を送る (`publicKey` は必須。→ 4.7。指定が無ければ `access` は `nickname`)。
  `allowedDomains` は google のときだけ。小文字にして重複を取り除き、ホスト名として検証する (ドットで区切った 2 つ以上のラベル、`@` や `*` は不可)。10 件まで、空でもよい (空ならどの Google アカウントでもよい)。
  検証と資格情報の確認は、作成の枠を取る前に行い、断った作成は 1 日 3 つの枠を使わない。Durable Object の設定 (`RoomConfig`) に `access` と `allowedDomains` を置く。
  このフィールドが入る前のルームは `access` が無く、ニックネームのルームとして読む。`GET /api/rooms/<id>` が返す新しい項目は `access` だけで、許可ドメインは返さない
- 流れ (OAuth 2.0 の認可コードフロー、PKCE (S256)、`state`、scope は `openid email`):
  1. 参加画面の「Sign in with Google」は `GET /api/rooms/<id>/auth/google` へのただのリンク。Worker が `state` と PKCE の verifier を乱数で作り、
     署名付きの cookie (`__Host-gayagaya-gauth`、`HttpOnly`、`Secure`、`SameSite=Lax`、10 分) に、ルーム ID と一緒に預けて、Google の認可画面へ 302 で送る
  2. Google が `GET /api/auth/google/callback` へ戻す (戻り先は固定のパス。ホスト名はデプロイしてから決まるので、オリジンは要求から取る: `<オリジン>/api/auth/google/callback`)
  3. Worker は cookie の `state` と、クエリの `state` が一致することを確かめ、コードを ID トークンに換える (client secret と verifier を送る)。
     ID トークンの署名を Google の公開鍵 (JWKS、`jose` の `createRemoteJWKSet`) で確かめ、`iss` (`https://accounts.google.com` と `accounts.google.com`)、`aud` (自分の client ID)、`exp` を確かめる。
     `email_verified` が `true` で、メールのドメインが許可ドメインのどれかと完全に一致する (サブドメインや接尾辞は不可。許可ドメインが空なら不問) ことを確かめる
  4. 満たしたら、**メールアドレスと Google の `sub` は捨てる**。ルーム ID だけを持つ署名付きの「確認済み」cookie (`__Host-gayagaya-gverified-<ルーム ID>`、10 分、または ルームの期限が先ならそこまで) を返し、`/r/<id>` へ 302 で戻す
  5. 失敗したら `/r/<id>?error=<コード>` へ 302 で戻す。コードは `denied` (Google で断った)、`domain` (許可ドメインに無い)、`unverified` (メールが未確認)、`limited` (IP の上限)、`failed` (それ以外) の 5 つ。これとは別に `expired` がある (下)。
     投稿ページが、コードごとの英語の文を出す (Google やサーバーの文は出さない)。`state` の cookie が無い、または切れていて、戻す先のルームが分からないときだけ、`/?error=expired` (トップページ) へ 302 で戻し、トップページが「That sign-in expired. Open the room link again.」を出す
- 参加: google のルームの `POST .../join` は、そのルームの「確認済み」cookie が無いと 403。あれば、いつもどおりのセッション (乱数の ID とニックネーム。5.2) を発行し、「確認済み」cookie を消す。
  Google のアカウントと参加者の ID は結びつかない。投稿ページは `GET .../me` の 401 の本文 `{ error, verified }` で、ログイン済みか (あとはニックネームだけか) を知る。ルーム情報は cookie を見ない
- 同じ `SESSION_SECRET` で署名するトークン (セッション、ホストのチケット、state、確認済み) は、取り違えないようにする。ホストのチケット (`host-ws`)、state、確認済みには用途ごとの `aud` を付け、検証で必ず確かめる。
  セッションには `aud` が無く、`sub` と `nickname` を必須にして区別する (state と確認済みにはどちらも入らない)。state と確認済みの cookie を、他の用途に使うことはできない
- IP ごとの上限 (→ 4.6): 開始と完了に、ルームごと・IP ごとに 1 分 300 回ずつを別の予算で持つ (参加の予算とも別。1 人が 3 つの予算を食うと、会場の人数が通らなくなるため)
- **メールアドレスと Google の `sub` は、保存せず、cookie にも、ログにも、エラーメッセージにも出さない**。ID トークンの検証は `googleClient.ts` の関数の中で終わらせ、呼び出し側には合否だけを返す。
  ログに出すのは、失敗の種類 (jose のエラーコードや、トークンエンドポイントの HTTP ステータスなどの数字) だけ

限界: 「確認済み」cookie は、サーバーに記録を持たないので使い切りにできない。参加すると cookie を消すが、cookie を捨てないクライアントは、10 分のあいだ同じ cookie で何度でも参加できる (参加の IP の上限は掛かる)。
また、確認済みの cookie を他人に渡せば、その人も入れる。ホストにとって必要な守りは「組織の外の人に URL を知られても入れない」ことなので、許容する。

採らなかった案:

- 確認済みの印を Durable Object に保存して使い切りにする: 保存する状態が増える。上の限界で足りる
- Google のメールアドレスや名前をニックネームにする: メールを持たない方針に反し、名前が他の参加者に見える
- 許可ドメインを Google の `hd` クレームで見る: Workspace のアカウントにしか付かず、メールのドメインのほうがホストの意図 (「この会社のアドレス」) に合う

### 5.5 WebSocket の役割と、参加者の接続

1 つの Durable Object が、ホストの接続と参加者の接続を両方受ける。混ぜると、全員の端末に全員のコメント (投稿者名と封をした本文) が届き、参加者が `ack` でキューを消せてしまうので、役割で分ける。

- 接続を受けるとき (`acceptWebSocket`) にタグ (`host`、`participant`、`user:<ユーザー ID>`) を付け、役割・ユーザー ID・IP の鍵を `serializeAttachment` に保存する。休止から戻っても読める。
  attachment が無い、形が違う接続は、メッセージを受け取った時点で 1008 で閉じる (ホストとは見なさない)
- ホストだけに限るもの: 接続直後の `snapshot`、`comment` と `reaction` の配信 (`getWebSockets("host")`)、`ack`
- **素性は Worker が付ける。** Durable Object へ入る道は Worker だけで、Worker はルームの Durable Object へ WebSocket を中継するときに、ヘッダー `X-Gayagaya-Socket-Identity` を必ず上書きし (ホストの経路も参加者の経路も `forwardSocket` を通る)、`Cookie` は渡さない。
  クライアントが同じ名前のヘッダーを付けても残らないので、参加者が host を名乗れない。ヘッダーが無い・形が違う接続は 400 で受け付けない
- 参加者の経路 `GET /api/rooms/<id>/participant/ws` が確かめるもの: cookie (他の参加者向け API と同じ `authenticate`)、`Origin` が自分のオリジンと一致すること (無くても拒否)、`Upgrade: websocket`。
  ブラウザは WebSocket の接続要求にも `Origin` を付けるので、別のサイトのページが訪問者の cookie でこの接続を開けない
- 参加者の接続が送れるのは `reactions` だけ。参加者の接続へは、何も送らない。ユーザーごとの間隔で断られ続けた接続は 1008 で閉じる (連投で無料枠の Durable Object のリクエストを使い切られないため。IP の予算で断った分は数えず、同じ Wi-Fi の人は閉じない)
- 1 人 1 本。同じ人が新しくつなぐと古い接続を 4001 で閉じる (同じ cookie の別のタブ、切れたことに気づかない古い接続)。ページは 4001 を受けたらすぐには再接続せず、そのタブが画面に戻ったときに接続を取り返す (すぐ取り返すと、2 つのタブが奪い合う)。
  退出で、その人の接続を閉じる。ルームの期限では、全部の接続を 1001 で閉じる
- 配布済みのデスクトップアプリ (0.0.2) の経路 (`host/ws`、チケット、`serverEventSchema`、`hostMessageSchema`) は変えていない
- デプロイすると Durable Object が入れ替わって接続が切れるので、以前のコードが受けたタグの無い接続は残らない (アプリは再接続する)

## 6. API

エラーは `{ "error": "<利用者向けの文>" }` と HTTP ステータスで返す。内部の詳細は `console.error` に出す (observability を有効にする)。
想定外の例外は 500「Something went wrong on the server. Try again.」、Durable Object の上限のエラーは 503「Today's limit has been reached. Try again tomorrow.」。
どれにも当たらないパスやメソッドは 404「Not found.」。

`wrangler.jsonc` の `run_worker_first` は `["/api/*", "/r/*"]` にする (→ 2.5)。

ルーティングは `src/worker/index.ts` の表 (`<メソッド> <ルーム ID より後のパス>`) で行う。
形式が正しくないルーム ID (→ 4.4) は、存在しないルームと同じ 404「This room doesn't exist. Rooms disappear 24 hours after they're created.」にする。

### 6.1 ルームと参加者向け

以下の `<id>` は `/api/rooms/<id>`。

| メソッド | パス | 入力 | 成功 | 失敗 (評価の順) |
| --- | --- | --- | --- | --- |
| POST | `/api/rooms` | `{ publicKey, access?, allowedDomains? }` (→ 4.7、5.4)。`publicKey` は必須。認証は無い。`Origin` があれば自分のオリジンと同じであること | 201 `{ roomId, hostKey, joinUrl, expiresAt }` (`Cache-Control: no-store`)。`joinUrl` は `<リクエストのオリジン>/r/<roomId>`。アプリはこの値を使わず、読みも保存もしない (参加用 URL は接続先と `roomId` から組み立てる) | 403 (Origin があって、リクエストのオリジンと違う) → 400 (本文の検証、公開鍵が無い・形が違う、Google の資格情報が無いのに `google`) → 429 (同じ IP が 24 時間に 3 つ作った)、500、503 |
| GET | `/api/config` | なし | 200 `{ googleSignIn }` (Google の資格情報が両方あれば true) | なし |
| GET | `/api/rooms/<id>` | なし | 200 `{ roomId, expiresAt, access, publicKey }` | 404 (ルームが無い、期限切れ、公開鍵が無い旧版のルーム) |
| POST | `/api/rooms/<id>/join` | `{ nickname }` | 200 `{ user: { id, name }, expiresAt }` と `Set-Cookie` | 403 (Origin) → 404 → 429 (同じ IP の参加が多すぎる) → 403 (google のルームで「確認済み」cookie が無い) → 400 (ニックネームの検証) |
| GET | `/api/rooms/<id>/me` | cookie | 200 `{ user: { id, name }, expiresAt }` | 404 → 401 (参加していない。本文は `{ error, verified }`。`verified` は google のルームで確認済みのときだけ true) |
| GET | `/api/rooms/<id>/auth/google` | なし (ブラウザの移動) | 302 で Google の認可画面へ。`state` の cookie を付ける | 302 で `/r/<id>` へ (ルームが無い)、`/r/<id>?error=limited` (IP の上限)、`?error=failed` (google のルームでない、資格情報が無い) |
| GET | `/api/auth/google/callback?code=&state=` | `state` の cookie | 302 で `/r/<id>`。「確認済み」cookie を付け、`state` の cookie を消す | 302 で `/r/<id>?error=<コード>` (→ 5.4)。`state` の cookie が使えなければ 302 で `/?error=expired` |
| POST | `/api/rooms/<id>/leave` | cookie (有効ならその人の WebSocket を閉じる。無効でも退出できる) | 204 と、cookie を消す `Set-Cookie` | 403 (Origin) → 404 |
| POST | `/api/rooms/<id>/comments` | `{ body, direction?, superchatAmount?, flowSpeed?, clientId }`。`body` は封をした文字列 (→ 4.7) | 201 `{ comment }` (`comment.body` も封をしたまま) | 404 / 401 (cookie が無い) → 403 (Origin) → 400 (検証) → 404 → 429 (投稿間隔、同じ IP の投稿が多すぎる) |
| GET | `/api/rooms/<id>/participant/ws` | cookie、`Origin`、`Upgrade: websocket` (→ 5.5) | 101 (WebSocket)。受け取るものは無く、送れるのは `reactions` だけ (→ 6.3) | 404 / 401 (cookie が無い) → 403 (Origin が無い・違う) → 426「Connect with a WebSocket.」(Upgrade が無い) → 404 → 429「Too many connections from this network. Wait a minute.」(同じ IP の接続が多すぎる) |

- `comments` の `direction` の省略時は `rtl`、`flowSpeed` の省略時は `normal`、`superchatAmount` の省略時は通常のコメント。`clientId` は UUID。`body` は base64url の封で、サーバーは中身を検証せず、空白の除去もしない。封をしていない (平文の) 本文は、形が合わないので 400。形だけ合う平文は通るが、アプリが開けず捨てる
- 401 は「Join the room first.」、403 は「Request blocked: the origin doesn't match.」、429 は、ユーザーの間隔なら「Too fast. Wait a second.」、同じ IP の予算なら「Too many posts from this network. Wait a few seconds.」(参加は「Too many people joined from this network. Wait a minute.」、ルームの作成は「You can create up to 3 rooms per 24 hours.」)。
  どれも、確かめる順は書いてある順 (ユーザーの間隔が先)。上限の数字は 4.4、仕組みは 4.6
- 400 は、検証に落ちた最初の項目の文。JSON として読めない、または形が合わないときは「The request isn't valid.」、4096 バイトを超えると「The request is too large.」。ルームの作成で公開鍵が無い・形が違うときは「The public key isn't valid.」(公開鍵を送らない旧版のアプリは、これをそのまま操作窓に出す)。検証の文は `packages/shared/src/schemas.ts` にあり、例はニックネームの「Use 1–20 characters.」「That name has characters that can't be used.」
- `comments` と `participant/ws` の 404 / 401 は、cookie が有効ならそのまま通り、無ければルームの有無で分ける (ルームが無ければ 404、あれば 401)
- `POST /api/rooms` は認証が無いので、IP ごとの上限 (→ 4.6) と Origin の確認で抑える。IP は `CF-Connecting-IP` から取り、保存しない。
  Origin は、付いているときだけ自分のオリジンと同じか確かめ、違えば 403 (枠は使わない)。別のページが訪問者のブラウザからルームを作らせ、そのネットワークの 3 枠を使い切らせるのを防ぐ。
  ホストアプリの `fetch` と curl は Origin を付けないので通る。他の変更系 API は、Origin が無いと 403 のまま (`rejectForeignOrigin`)
- アプリは `POST /api/rooms` の 429 と 400 のとき、応答の `error` の文を操作窓にそのまま出す (200 文字以内のときだけ。他の失敗は決まりの文)

### 6.2 ホスト向け (`Authorization: Bearer <鍵>` またはチケット)

| メソッド | パス | 入力 | 成功 | 失敗 |
| --- | --- | --- | --- | --- |
| POST | `/api/rooms/<id>/host/ws-ticket` | `Authorization: Bearer <鍵>` | 200 `{ ticket }` | 404 (ルームが無い)、401「Authentication is required.」(鍵が無い、違う) |
| GET | `/api/rooms/<id>/host/ws?ticket=` | チケット (Bearer ではない) | 101 (WebSocket) | 404 → 401 (チケットが無い、期限切れ、別のルーム、でたらめ) → 426「Connect with a WebSocket.」(Upgrade ヘッダーが無い) |

ホスト用の API でコメントを削除するものは無い。削除はアプリの手元の記録からだけ行う (→ 8.4)。

### 6.3 WebSocket のメッセージ

サーバー → アプリ (`ServerEvent`) と、アプリ → サーバー (`HostMessage`)。参加者の接続の分は、このあとの「参加者の接続」:

```ts
// サーバーを通るコメント。アプリは封を開けて、本文が平文の Comment にしてから記録・表示する (→ 4.7)
type SealedComment = {
  id: string; // サーバーが付ける UUID
  body: string; // 封をした本文 (SealedBody)
  direction: Direction;
  superchatAmount: SuperchatAmount | null;
  flowSpeed: FlowSpeed;
  seq: number; // ルームの中の通し番号
  createdAt: number;
  user: { id: string; name: string }; // 参加者。メールアドレスは無い
};

type ServerEvent =
  | { type: "snapshot"; comments: SealedComment[] } // 接続の直後に 1 回。ack されていないコメントを古い順に
  | { type: "comment"; comment: SealedComment } // 新しい投稿
  | { type: "reaction"; counts: Partial<Record<ReactionId, number>> }; // 1 人の 1 秒ぶん。投稿者は載せない

type HostMessage = { type: "ack"; seq: number }; // seq 以下のコメントをサーバーが捨ててよい
```

- `snapshot` は、アプリが手元の一覧を埋めるためだけに使う。画面に流すのは `comment` だけ。
  アプリが繋がっていなかったあいだの分や、再接続のたびの分が、全部流れ直すのを防ぐ (→ 8.4)
- `ack` の `seq` は 0 以上の整数。それ以外のメッセージ (JSON でない、形が違う、バイナリ) を受け取ると、サーバーは警告を出して 1008 で接続を閉じる
- 期限になると、サーバーは 1001「room expired」で接続を閉じる。アプリは 1001 を、ルームの期限切れとして扱う (→ 8.4)
- 1 つのルームにホストの接続が複数あれば、全部に配信する (参加者の接続には配信しない)。どれかの `ack` で、全部の接続に共通のキューから消える
- アプリ側は受け取ったイベントを valibot で検証する。検証に落ちたイベントは捨てて `console.error` に出す。検証に通ったコメントは、そのあと封を開ける (→ 8.4)
- Hibernatable WebSocket を使い、配信は毎回 `ctx.getWebSockets("host")` を走査する (参加者の接続には配信しない。→ 5.5)

参加者の接続 (`/participant/ws`) は、サーバーから何も送らない。参加者 → サーバーは `ParticipantMessage` だけ:

```ts
type ParticipantMessage = { type: "reactions"; counts: Partial<Record<ReactionId, number>> }; // 1 秒ぶん。空、合計 10 回超、一覧にない種類は不可
```

- `type` で分けてあるので、別の種類のメッセージを足せる
- 形が違う、JSON でない、バイナリ、1024 文字超は、1008「invalid message」で閉じる。`ack` もここに入る (参加者の `ack` は何も消さない)
- 上限を超えたものは、返信せず捨てる。接続は開けたまま
- 別の接続に置き換えたときは 4001、期限では 1001、退出では 1001 で閉じる

### 6.4 ページと静的ファイル

- `GET /r/<ルーム ID>` (末尾の `/` は有っても無くてもよい): ルームの有無にかかわらず、同じ `index.html` を返す。ルームの有無はページが API に聞く。`/r/` の下のそれ以外のパスは 404
- それ以外の GET は、ビルドした静的ファイル (`/` は案内の画面)。静的ファイルが無ければ 404 (`not_found_handling: "none"`)

## 7. 投稿ページ

1 画面。フレームワークは使わない (conf-board と同じ)。`apps/server/src/web/` に機能ごとのモジュールで置く (→ 3)。
画面は URL のパスで決まる。

- `/` など、`/r/<ルーム ID>` でないパス: 案内の画面。「Hosts create rooms in the gayagaya desktop app. Join with the link or QR code the host shows.」と出す。見出しの下の一言は「It's definitely gonna be a blast.」(参加画面、行き止まりの画面も同じ)。ここからルームは作れない
- `/r/<ルーム ID>`: まず `GET /api/rooms/<ルーム ID>` でルームを確かめる。ID の形式が正しくないときは、API を呼ばずに同じ画面を出す
  - ルームが無い (404): 「This room doesn't exist. Rooms disappear 24 hours after they're created.」
  - 確かめられない (通信できない、想定外の応答): 「Something went wrong. Try again.」(または、サーバーが返した文) をエラーとして出す
  - ルームがあっても、ブラウザに WebCrypto が無ければ (HTTPS でも localhost でもないページ)、参加の前にエラーの行き止まりの画面を出す (「Comments are encrypted on your device before they're sent, and this page can't do that. Open it over a secure (HTTPS) connection.」)。コメントは端末で封をしてから送るため (→ 4.7)
  - ルームがあれば、`GET .../me` で参加済みかを確かめる。参加済みなら投稿ページ、401 なら参加画面。ルーム情報の `publicKey` は、ここで読んで投稿ページに渡す
- 参加画面: ニックネームの入力欄 (20 文字まで) (ラベルは「Nickname」)と「Join」ボタンだけ。前に参加したときのニックネームを `localStorage` (`gayagaya:nickname`) から入れておく。
  空白だけのあいだはボタンを押せない。サーバーが返したエラーの文 (ニックネームの検証など) は、そのままフォームの中に出す
- 参加済み (投稿ページ): 上から順に、上部のバー、設定のカード、投稿のカード、リアクションのバーを置く
  - 上部のバー: ブランド表示、ニックネーム、退出 (「Leave」)。退出は `leave` を呼び、リアクションの定期送信と参加者の WebSocket を止めて、ページを読み込み直す (参加画面に戻る)。向きと速度の設定は残す
  - 設定のカード (上): 折り畳めるカード (`details`)。見出しは「Flow settings」で、閉じていても今の向きと速度を右に出す。開くと向きと速度をチップ状のボタンで並べ、「Your direction and speed are remembered for next time.」の説明を付ける
    - 向き (8 種類。既定は `rtl`)。矢印のアイコンで示し、方角の名前は画面に出さない (4.2)。読み上げ用の名前は「Flows right to left」のような英文。選んだ値は `localStorage` (`gayagaya:direction`) に保存し、次回も引き継ぐ
    - 速度 (Slow 9 秒 / Normal 6 秒 / Fast 4 秒 / Ultrafast 0.8 秒。既定は `normal`。Ultrafast は読ませるつもりのない速さ。チップは「Ultrafast」が 360px の画面で 1 段に収まらないので、2 列 2 段に並べる)。
      選んだ値は `localStorage` (`gayagaya:flowSpeed`) に保存し、次の投稿から効く
    - 壊れた値が入っていても既定に落とす。退出しても設定は残す
  - 投稿のカード (下): 本文の入力欄 (24px、「◯ left」の残りを表示し、20 文字以下で色を変える)、
    スパチャ、エラー、送信ボタンをまとめる。参加者に合計金額は見せない。
    先頭に見出し「Send a comment」を出し、フォームの名前として `aria-labelledby` で結ぶ
    - スパチャは「None」と 5 段階の金額を色付きのチップで選ぶ (グループの名前は「Tip」。チップの文字は `formatAmount` の形)。選ぶと入力欄の枠も同じ色になる
    - 送信ボタンは、本文が空白だけのとき、上限を超えたとき、送信中のときは押せない。Cmd/Ctrl + Enter でも送れる (IME の変換中は除く)
    - 成功したら、送った文字が入力欄から選んだ向きへ飛んでいく (`flyOff`)。本文を空にし、スパチャを「None」に戻し、ボタンを 1.4 秒だけ「Sent」にする。向きと速度は選んだまま残す
    - 失敗したらカードを小さく揺らし、エラーを出す
    - 最初の 1 通 (ページを開くたびに 1 度。何も保存しない): 入力欄に自分の到着の一言 (`firstPost.ts` の言い回しを 16 言語からランダムに 1 つ選び、ニックネームを入れる。「〇〇参戦！」「… has entered the chat」など。画面の文言は英語のまま、この一言だけが多言語) を入れておく。送信ボタンのまわりに輪が広がり、「Tap to send」のラベルを添える。入力欄を触る、フォーカスする、送ろうとすると案内は消え、送れなくても戻らない。入れた一言は普通の本文で、そのまま送れる。入力欄へのフォーカスは自動では動かさない (画面のキーボードが送信ボタンを隠すため)
  - リアクションのボタン 11 個 (4.5 の絵文字)。画面の下に常に並べ、連打できる。360px 幅の画面でも 6 個 + 5 個の 2 段に折り返し、1 つが 44px 以上の押せる大きさを保つ。送信は 1 秒ごとにまとめ、投稿ページを出したときにつなぐ参加者の WebSocket で送る (→ 4.5)。切れたら間隔を空けて再接続する (1 秒から倍に最大 30 秒、半分は揺らす。1001、1008 では再接続しない。4001 は画面に戻ったときに再開する)。
    押した絵文字がボタンから小さく浮き上がって、送れたことが分かるようにする。入力欄の本文には触らない。
    1 秒の合計が 10 回に達した後に押した分は送らずに捨て、「Slow down, wait a moment」を 0.9 秒出す。接続が開いていないあいだは、まとめた分を持って、開いたら送る (画面には出さない。再接続を止めたときは `console.warn` に残す)
- エラー: サーバーが `{ error }` を返したときはその文をそのまま出す。応答が読めない、想定の形でない、通信できないときは「Something went wrong. Try again.」を出し、詳細は `console.error` に残す。
  ルームの期限が切れたあとの投稿は 404 になり、「This room doesn't exist. …」が投稿のエラーとして出る
- サーバーの応答は `@gayagaya/shared` のスキーマ (`apiErrorResponseSchema`、`roomInfoSchema`、`meResponseSchema` など) で境界で検証する
- 動きを減らす設定 (`prefers-reduced-motion`) のときは、飛ばす演出、揺れ、送信ボタンの輪を止める
- スマホで使う前提の幅にする

## 8. デスクトップアプリ

### 8.1 プロセスの分担

- main (`RoomController`): ルームの状態、ホスト用の鍵、コメントの封を開ける秘密鍵、コメントの記録、WebSocket 接続、ack、サーバーの API の呼び出し。受け取ったものを 2 つの窓へ IPC で配る
- renderer (オーバーレイ窓、操作窓): 表示だけ。鍵にも Node の API にもサーバーへの通信にも触れない

状態と通信を main に置く理由: 鍵を renderer に渡さずに済み、接続が 1 本で済み、記録と ack の順序 (→ 8.4) を 1 か所で守れる。

全ての窓で `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true` (twin と同じ)。
Fuses の設定は twin の `forge.config.mts` を写す。

preload が公開する API (`window.gayagaya`) は次だけ。

| 名前 | 内容 |
| --- | --- |
| `ready()` | 購読を始めたあとに呼ぶ。main が今の状態を、購読したイベントとして送り返す (窓の読み込みより早く送ると、取りこぼすため) |
| `createRoom()` / `endRoom()` | ルームを作る / 手放す |
| `deleteComment(id)` | 手元の記録からコメントを消す |
| `copyJoinUrl()` | 参加用 URL をクリップボードに入れる |
| `exportComments()` | 保存先を選ばせて JSON で書き出す。結果は `saved` (パス付き) か `cancelled` |
| `getOverlayVisible()` / `setOverlayVisible(visible)` | オーバーレイ窓の表示 / 非表示 |
| `onControlEvent(listener)` / `onOverlayEvent(listener)` | 窓へのイベントの購読 |

main から窓へ送るイベント (`src/shared/types.ts`):

| 送り先 | イベント | 内容 |
| --- | --- | --- |
| 操作窓 | `state` | ルームの状態 (→ 8.3)。状態が変わるたびに送る |
| 操作窓 | `history` | 記録済みのコメント全部。読み込み時、削除の後、バックログを受け取った後、ルームを手放した後 |
| 操作窓 | `comment` | 今届いた新しいコメント 1 件 |
| オーバーレイ窓 | `history` | 記録済みのコメント全部。合計金額の基準にだけ使い、流さず、祝わない (→ 8.6) |
| オーバーレイ窓 | `comment` | 今届いた新しいコメント 1 件。これだけを流す |
| オーバーレイ窓 | `reaction` | リアクションの回数 (→ 8.5) |

どのイベントにも、ホスト用の鍵も、コメントの秘密鍵も含めない (テストで確かめる)。ルームの情報として窓に見せるのは `roomId`、`joinUrl` (アプリが接続先と `roomId` から組み立てたもの)、`expiresAt` だけ。

macOS では窓を全部閉じてもアプリは終わらず、コメントの受け取りと保存を続ける (終わるのは Cmd + Q のとき)。
アプリを開き直す (Dock のアイコン) と、閉じた窓を作り直す。

### 8.2 オーバーレイ窓

- プライマリディスプレイの全体を覆う。macOS は窓をメニューバーの下へ押し下げるので、窓の下端は画面の外に出る。描画の領域 (`#stage`) の高さを、窓のうち画面に見えているぶんに合わせる (`src/overlay/viewport.ts`)。窓の高さを画面にぴったり合わせる方法は採らない: 他のアプリが全画面になると macOS が窓を画面の外へ追い出し、全画面の上に流せなくなる (実機で確認)。`transparent: true`、`frame: false`、`hasShadow: false`、`focusable: false`、`resizable: false`
- `win.setIgnoreMouseEvents(true)` でクリックを下の窓に通す
- `win.setAlwaysOnTop(true, "screen-saver")` と
  `win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` で、全画面表示のアプリやスライドの上にも出す
- コメントは DOM 要素で描く。本文は必ず `textContent` で入れる (`innerHTML` を使わない)。投稿された文字列は外部入力
- 移動は Web Animations API の `transform`。向きごとの道の形 (まっすぐ・カーブ・ジグザグ) に合わせて、進行方向と直角に滑らかにずれながら動かす (`flowFrames`)。カーブは半周の弧、ジグザグは 2 周期の波で、最初と最後は 0 に戻す。振幅は文字の高さから決め、24px を上限にして隣のレーンを大きく越えないようにする。縦の列は、揺れても画面の左右の端を越えないよう、列の並び全体を左右の端から最大の振幅 (24px) の分だけ内側へずらして置く (端の列だけを押し込まないので、隣の列との間隔は端でも真ん中でも同じ)。終わったら要素を消す
- 流れる時間はコメントの `flowSpeed` を使う (→ 4.4、6.3)。レーンの解放もアニメーションの終了に追随する
- 同時に画面にあるコメントは 100 件まで。超えた分は流さない (一覧には出る)。残像と壁の複製は、画面にあるコメントが全部で 60 件に満たない間だけ置き、残る 40 枠は他の人の本物のコメントのために空けておく (→ 8.7)

文字の大きさと見た目は `src/overlay/textStyle.ts` の表で決める:

- 大きさは本文のコードポイント数で 4 段階。6 文字以下は 44px、20 文字以下は 34px、50 文字以下は 28px、それより長いと 24px。短いコメントほど目立ち、長いコメントは画面を覆わない
- 雰囲気 (mood) は NFKC で正規化した本文に正規表現を順に当てて決める。`kusa` (w・草だけ) は緑、`clap` (8 が 3 つ以上だけ) は黄、`shout` (`!` が 2 つ以上で終わる、または `!?` か `?!` を含む) は出てくるときに少し大きく弾む。弾みは本文を入れた内側の `span` だけを 1.4 倍から等倍へ 280 ミリ秒で戻す (WAAPI の `transform: scale`、左端中央を起点)。外側の箱を拡大すると移動の `translate` の座標まで倍になって画面の外で弾んでしまうため。箱の大きさと縁取り・色は外側の要素のままで、どのコメントも同じ 2 重の構造にする。どれでもなければ `plain`。mood は CSS のクラスだけを決め、色は CSS に置く。スパチャの色は mood の色より優先する
- 縁取りは `-webkit-text-stroke` と `paint-order: stroke fill` に柔らかい影を足したもので、どの大きさでも字形を痩せさせない。太さは em で指定する。フォントは macOS の日本語向けにヒラギノ角ゴ、太さ 800
- 流れる文字は濃さ 0.2 の半透明にして、後ろの画面を隠さない (`style.css` の `--comment-opacity`)。元のコメント、スパチャ、壁の複製はどの速さ・向きでも同じ濃さで、残像はその 0.7 倍。中央の文字、スパチャの上部表示、リアクション、ゲージは半透明にしない。
  採らなかった案 (2026-12-12 に試作を見て決めた): 文字をぼかす・モザイクを掛ける、進む向きの後ろへ薄くなる勾配にする (向きごとの角度の計算が要り、縦に流れる文字では 1 行の高さの中で濃淡が割れる)

位置は `src/overlay/lanes.ts` と `flow.ts` の純粋関数で計算する。
レーンは画面を進行方向と直角に固定の刻みで分けたもので、コメントの大きさに依らない
(横は行、縦は列、斜めは入ってくる側の 2 辺に並ぶ開始位置)。
コメントは大きさに応じて隣り合う複数のレーンをまたぐ。またぐ全部が空いているレーンを選び、無ければ下の入場待ちに回す。
レーンには最後に入ったコメント (入った時刻、通り抜ける時間、進行方向の長さと距離、向き) を覚える。
横は rtl と ltr、縦は ttb と btt で 1 組の状態を共有し、斜めは入ってくる角ごとに別にする。

空きの規則はニコニコ動画と同じ:

- 同じ向き: 先のコメントの最後尾が画面に入り切って一定の間 (24px) が空き、かつ新しいコメントの先頭が、先のコメントの最後尾が出る前に追いつかないこと。速くて短いコメントを遅くて長いコメントの後ろに置かない
- 逆向き: 先のコメントが画面を出てから

空いているレーンからランダムに選ぶ。順番に選ぶとコメントが画面の上から順に流れてしまうため (本人の希望)。
空きが無いときは、いちばん早く空く位置を選び、空くまで画面の外で待たせてから流す (入場待ち)。
待たせる時間の上限は 1.5 秒 (`MAX_ENTRY_WAIT_MS`)。待っている間は最初のキーフレームが画面の外なので見えない。
レーンには待った後の入る時刻を覚えるので、続くコメントはその後ろに並ぶ。
上限を超えて混み合うと、重なることはある。
乱数は引数で差し替えられるようにし、テストでは固定する。
横の行と縦の列の位置は、下端・右端が画面を越えないように寄せる。

実機で確かめること (文書や記事で食い違いがあり、版によって挙動が違う):

- 全画面表示のアプリ (Keynote の再生、全画面の Chrome) の上に出るか
- `setVisibleOnAllWorkspaces` を呼んだときに Dock のアイコンが消えないか。消える場合は `skipTransformProcessType` を調べる
- クリック、スクロール、ドラッグが下の窓に通るか
- 画面共有 (Zoom / Google Meet の「画面全体」) に映るか。ウィンドウ単位の共有には映らないのが正しい挙動

### 8.3 操作窓とルームの状態

通常の窓 (1100 × 800)。上から、ルーム欄、メッセージ、オーバーレイの表示の切り替え、コメント一覧とユーザー一覧を置く。
サーバーの URL や鍵の入力欄は無い (接続先はビルドで決まる。→ 9)。

- ルーム欄は、ルームの状態に応じて変わる (下の表)。ルームが動いている間は、状態の表示 (Connecting… / Connected / Disconnected (reconnecting…))、
  参加用 URL とその「Copy」、QR コード、期限 (「Until ◯◯」。日時はシステムのロケールの書式)、「Export (JSON)」、「End room」を出す
- サーバーが `GET /api/config` で `googleSignIn: true` と答えたときだけ、「Create room」の前に「Require Google sign-in」のチェックを出す。
  チェックすると、「Allowed email domains (comma separated, optional)」の欄が出る。使えないサーバーでは何も増えない。
  設定は main が読み (renderer は通信しない)、読めなかったときは出さずに、次の状態の更新で聞き直す。入力の値は、ルーム欄を作り直しても消えない。
  接続中の画面には、google のルームのときだけ「Google sign-in required」の 1 行を出す (許可ドメインは出さない)
- 「Create room」の下に「Rooms last 24 hours. Comments are saved only on this Mac.」と出す
- 「End room」は確認を挟む。「End this room?」に続けて「The copy on the server disappears when the room expires. Comments saved on this Mac stay.」。
  押すとアプリがルームを手放す (接続を止め、保存した鍵を消し、状態を「ルーム無し」に戻す)。サーバーには何も送らない。
  サーバーのルームは期限まで残り、参加者は投稿できるが、受け取るアプリがいないので、そのコメントは誰にも届かず、期限で消える
- コメント一覧: 新しい順。本文、投稿者のニックネーム、向き、時刻、スパチャの金額 (その色で表示)。各行に削除ボタン (手元の記録から消す)
- ユーザー一覧 (見出しは「People」。コメント一覧の見出しは「Comments」、削除ボタンは「Delete」): ニックネームとスパチャの合計金額。合計金額の多い順 (同額は ID 順)。手元のコメントから数える (→ 4.3)
- オーバーレイの表示 / 非表示の切り替え
- 速度の設定は操作窓には置かない。投稿ページで選んだ値をコメントごとに使う (→ 7、8.2)
- 投稿された文字列は必ず `textContent` で描く

ルームの状態は `src/main/roomState.ts` の `reduceRoom` (副作用の無い状態機械) が 1 つだけ持つ。

| 状態 | 意味 | 操作窓の表示 |
| --- | --- | --- |
| `no-room` | ルームが無い (起動直後の保存なし、手放した後) | 「Create room」 |
| `creating` | サーバーにルームを作らせている | 「Creating room…」と、押せない「Create room」 |
| `connecting` | ルームがあり、接続を試みている | 状態「Connecting…」、参加用 URL・QR・期限、書き出し、終了 |
| `connected` | 接続している | 状態「Connected」、同上 |
| `disconnected` | 切れて、つなぎ直す待ち | 状態「Disconnected (reconnecting…)」、同上 |
| `expired` | 期限が切れた | 「This room has expired」、「Create room」、書き出し、終了 |
| `error` | 理由 (`reason`) 付きの失敗。メッセージを出す | メッセージ。「Create room」は `canCreateRoom` が許すときだけ (下)。ルームがあれば書き出しと終了 |

`error` の理由:

| `reason` | 起きるとき | メッセージ |
| --- | --- | --- |
| `config` | 接続先 (`GAYAGAYA_SERVER_URL`) が無い、または正しくない (→ 9) | 接続先が設定されていません / `GAYAGAYA_SERVER_URL` が正しくありません |
| `create` | ルームを作れなかった (サーバーに繋げない、応答が合わない、OS の暗号化が使えない) | 原因が利用者に見せてよいものならその文、そうでなければ「Couldn't create the room. Check that the server is reachable, then try again.」 |
| `storage` | 保存したルームを読めない、コメントを書けない | 「Couldn't load the saved room. Create a new one.」/「Couldn't save comments on this Mac. Check your free disk space and reopen the app.」 |
| `unauthorized` | `ws-ticket` が 401 (鍵が合わない) | 「This room's host key doesn't match.」 |

状態の遷移 (イベントごと):

| イベント | 起きるとき | どこから | 次の状態 |
| --- | --- | --- | --- |
| `config-invalid` | 起動時に接続先が使えない | どこからでも | `error` (`config`、ルーム無し) |
| `restore` | 起動時に、保存されたルームがある | 起動直後 | 期限内なら `connecting`、期限が過ぎていれば `expired` |
| `create-requested` | 「Create room」 | `no-room`、`expired`、`error` のうち `canCreateRoom` が許すもの | `creating` (それ以外では何もしない) |
| `created` | サーバーがルームを作り、鍵を保存し終えた | `creating` | `connecting` |
| `create-failed` | 作成に失敗 | `creating` | `error` (`create`) |
| `socket-connecting` / `socket-open` / `socket-closed` | 接続の変化 | `connecting`、`connected`、`disconnected` | `connecting` / `connected` / `disconnected` |
| `unauthorized` | `ws-ticket` が 401 | 上の 3 つ | `error` (`unauthorized`、ルームは残す) |
| `gone` | `ws-ticket` が 404、または 1001 で閉じられた | ルームがあり、`error` でない状態 | `expired` |
| `tick` | 期限の時刻 (タイマー) | 上の 3 つ | 期限を過ぎていれば `expired` |
| `storage-failed` | 記録の読み書きに失敗 | どこからでも | `error` (`storage`、ルームがあれば残す。→ 作れるかは上の表) |
| `end` | 「End room」 | どこからでも | `no-room` |

新しいルームを作ってよいか (`src/shared/canCreateRoom.ts`。状態機械と操作窓が同じ関数を使う)。作ると保存済みのルームと鍵を上書きするので、まだ使えるものがあるあいだは作らせない:

| 状態 | 作れるか |
| --- | --- |
| `no-room`、`expired` | 作れる |
| `error` (`config`) | 作れない (接続先が使えない) |
| `error` (`storage`、ルームあり) | 作れない。作ると前のルームの鍵が消え、まだ受け取っていないコメントを取り出せなくなる。空き容量を空けてアプリを開き直せば受け取れる。操作窓はエラーだけを出し、「Create room」を置かない |
| `error` (`storage`、ルームなし = 保存したルームを読めなかった) | 作れる (守る鍵が手元に無い) |
| `error` (`unauthorized`、`create`) | 作れる (鍵がもう使えない、または作成に失敗しただけ) |
| `creating`、`connecting`、`connected`、`disconnected` | 作れない |

接続を保つのは `connecting`、`connected`、`disconnected` の間だけ。それ以外の状態に移ると、接続も期限のタイマーも止める。
起動時は、保存されたルームを読み、記録のファイルを開き、期限内なら接続する。

### 8.4 再接続と受け取り (ack)

再接続:

- 切れたら 1 秒から始めて最大 30 秒まで間隔を倍にしながら再接続する。つながれば 1 秒に戻す。再接続のたびにチケットを取り直す
- チケットが 401: 再接続をやめ、操作窓に「This room's host key doesn't match.」と出す
- チケットが 404、または 1001 で閉じられた (ルームの期限切れ): 再接続をやめ、期限切れの状態にする
- ネットワークの失敗や、それ以外の閉じ方は、再接続する

コメントの記録 (`src/main/commentLog.ts`):

- ルーム 1 つにつきファイル 1 つ。1 行 1 コメントの ndjson で、アプリのデータフォルダの `rooms/<ルーム ID>.ndjson`
  (macOS では通常 `~/Library/Application Support/gayagaya` の下。`app.getPath("userData")`)。ホストのアプリが持つ唯一の正本
- 追記は、まだ記録に無い `id` のコメントだけを書く (二重に届いても二重に書かない)
- 削除は、一時ファイルに書いてから置き換える (書き途中で落ちても元のファイルが残る)。書き込みは 1 本の列に並べ、追記と書き直しが入り混じって行が壊れないようにする
- 読むときは 1 行ずつ検証し、壊れた行は記録して読み飛ばす
- 開くとき、最後の改行より後ろに書きかけの断片が残っていれば捨てる (落ちた拍子に切れた行。直さずに追記すると次のコメントが断片に続いて読めなくなり、ack で既にサーバーから消えた後なので失う)。一時ファイルに書いて置き換える
- 手元で削除したコメントの `id` は、同じ場所の `rooms/<ルーム ID>.ndjson.deleted` (1 行 1 id、追記専用) に覚える。削除したコメントが、ack が届く前の再接続の `snapshot` で戻ってくるのを防ぐため。
  書き込みは先頭にも改行を置き、前回が途中で切れていても次の id とつながらない。開くときに読み、記録からもその `id` を除く (削除の途中で落ちても、開き直せば消えた状態になる)。削除した `id` のコメントは記録に足さない
- 今のルームの情報 (`roomId`、`expiresAt`)、暗号化した鍵 (ホスト用の鍵と、コメントの秘密鍵)、公開鍵は、データフォルダの `room.json` (権限 0600)。0.0.1 が保存した、秘密鍵の無い `room.json` は、壊れたものとは扱わず、保存されたルームが無いものとして消す。ルームを手放すと消す。参加用 URL (`joinUrl`) は保存せず、読み込むたびに接続先と `roomId` から組み立てる。コメントの記録は消さない。アプリが古い記録を消すことは無い

届いたコメントの扱い:

1. 届いた順に 1 件ずつ (`snapshot` は 1 回ぶんをまとめて)、封を開け、平文を検証し、記録に書く。封を開けるのは非同期なので、処理は 1 本の列に並べる (コメントの順番と、ack が処理済みより先に出ないことを守る。`snapshot` は最大 2,000 件)。書き終えるまで次を処理しない。
   開けない・検証に落ちたコメントは捨て (ログには `seq` だけ)、記録にも画面にも出さないが、ack には数える (→ 4.7)。1 回の処理が失敗しても (窓が閉じていて送れない、など) 列は止めず、ログに残して次へ進む
2. 今届いた `comment` は、操作窓の一覧とオーバーレイの両方へ送る。流すのはこの経路だけ
3. `snapshot` で届いた分 (繋がっていなかったあいだの分) は、記録に足して一覧に出すが、画面には流さない (オーバーレイには `history` として合計の基準だけを渡す)
4. 書き終えてから、保存した中で最大の `seq` を `ack` で送る。手元で削除済みで記録に足さなかったコメントの `seq` も、受け取った扱いで ack に含める。保存していない `seq` は送らない。
   つながっていなくて送れなかったときは、次の接続の `snapshot` で再び届く (記録は `id` で重複を弾く)。再接続のたびに、送った `seq` の記憶は 0 に戻す
5. サーバーは `ack` の `seq` 以下を消す。`seq` は再利用されないので、伝えた値以下のコメントは、もう届かないと言える

ルームの期限が切れてもアプリの記録は残り、一覧と書き出しはできる。

書き出し (`Export (JSON)`): 保存先を選ぶ画面を出す (既定の場所は「書類」フォルダ、ファイル名は `gayagaya-<ルーム ID>-<年月日>-<時分>.json`、手元の時刻)。
内容は `{ room: { roomId, joinUrl, expiresAt }, exportedAt, comments }` で、コメントは `seq` の古い順。鍵は含めない。

### 8.5 リアクションとコンボ (オーバーレイ窓)

**1 回ぶんの表示**

- `reaction` イベントの回数ぶんの絵文字を、画面の下端から上へ浮かせる (Google Meet と同じ見た目)。
  まとめて届くので、出す時刻を 1 秒の中に乱数で散らす。コンボも散らした後の時刻で数える
- 横位置と大きさ (32〜56px) は乱数。左右に少し揺れ、揺れに合わせて傾きながら 2.5 秒で消える (動きを減らす設定のときは揺れと傾きを付けず、まっすぐ浮かせる)
- 同時に画面にある絵文字は 80 個まで。超えた分は出さないが、コンボの数には数える

**コンボ**

同じ種類のリアクションが直近 5 秒間に 10 回集まったら、その種類の演出を 1 回出す。
演出の後、同じ種類は 10 秒間は次の演出を出さない (出っぱなしを防ぐ)。数え方は「押した回数」で、人数ではない。

| リアクション | 演出 |
| --- | --- |
| 👏 `clap` | クラッカー: 画面の左下と右下から、紙テープと紙吹雪が斜め上に飛び出す |
| 😂 `laugh` | 草: 「w」が画面の下端から一斉に生え、「wwwwww」が全レーンを右から左へ流れる |
| 🎉 `party` | 紙吹雪: 画面の上から全体に降る |
| ❤️ `heart` | ハート: 大小のハートが下から大量に湧き上がる |
| 😮 `wow` | 驚き: 画面中央に大きな「!?」が出て、全体が一瞬揺れる |
| 👍 `thumbsup` | スタンプ: 巨大な 👍 が中央に押され、波紋が広がる |
| 🚀 `rocket` | 打ち上げ: 🚀 が下から上へ飛ぶ |
| 🚑 `ambulance` | 救急車: 🚑 が右から左へ、画面のあちこちの高さを走り抜ける |
| 🚓 `police` | パトカー: 🚓 が左から右へ、画面のあちこちの高さを走り抜ける (絵文字は左向きなので裏返す) |
| 🏎️ `racecar` | レーシングカー: 🏎️ が右から左へ、救急車の 2 倍ほどの速さで走り抜ける |
| 🦀 `crab` | カニ: 🦀 が画面の下の方を右から左へ横歩きで渡り、小刻みに上下に揺れる |

**ゲージ**

- 直近 5 秒間の回数が 3 回以上の種類は、画面の右下に「👏 ×7」と、10 回までの進み具合を出す。
  種類ごとに 1 行を持ち続け、バーの幅を動かして伸ばす。8 割 (8 回) 以上の行は脈打ち、出入りでは滑り込みと薄れを付ける。背景は濃い地にして、明るいスライドの上でも読めるようにする
- あと少しで演出が出ると分かると、押す人が増える。コンボを成立させるための仕掛け
- 5 秒間で 3 回を下回ったら消す

**全部盛り**

- 30 秒以内に 4 種類以上のコンボが成立したら、11 種類の演出を同時に出して「ON FIRE!」と中央に 3 秒表示する (中央の文字は少し傾きながら勢いよく出る。同時に別の文字が出ているときは縦にずらして置く。3 つを超えると重なる。→ 8.7)
- その後 60 秒間は全部盛りを出さない

実装:

- コンボの判定は `src/overlay/combo.ts` の純粋関数にする。入力は種類ごとの受信時刻の列と現在時刻、
  出力は「出す演出」「ゲージの表示」「更新後の状態」。時刻は引数で受け取り、中で `Date.now()` を呼ばない
- 判定はアプリ側で行う。サーバーは回数を数えない。画面を出しているアプリが 1 つなので、そこで数えれば足りる
- しきい値 (5 秒、10 回、10 秒、30 秒、4 種類、60 秒) は `packages/shared/src/reactions.ts` に置く。
  参加人数で適量が変わるので、実機で試してから値を決め直す
- 演出は `src/overlay/effects/` に種類ごとのファイルで置く。描画は canvas か DOM のどちらでもよいが、
  紙吹雪とクラッカーは粒が多いので canvas にする (conf-board の `src/display/confetti.ts` が参考になる)
- 演出中もクリック透過は変えない

### 8.6 スパチャの演出 (オーバーレイ窓)

サーバーは変えない。しきい値は `packages/shared/src/constants.ts` に置く。

1. **高額スパチャ**
   - 💰5,000 以上のスパチャは、流すのに加えて、画面上部の中央に投稿者の名前・金額・本文を 5 秒間表示する。
     金額を最も大きく出し、左の太い縁をそのスパチャの色にする。後ろを流れる文字が透けないよう背景はほぼ不透明の濃い色にし、コメントより手前に置く。
     本文は最大幅で折り返して 3 行までにする。上から落ちて少し行き過ぎて止まり、終わりは薄れながら上へ抜ける (動きを減らす設定のときは薄れるだけ)
   - 💰10,000 は、さらに 8.5 の紙吹雪を出す (同じ実装を使う)
   - 上部の表示は同時に 1 件。重なったら順番に出す
2. **合計金額の節目のお祝い**
   - 全員のスパチャの合計が 💰10,000 を超えるごとに、「💰◯◯ total!」(例: 💰10,000 total!) を画面中央に 3 秒表示し、8.5 のクラッカーを出す
   - 合計は、アプリが手元の記録のコメントから求める。オーバーレイは、main から届く `history` の合計を基準にし、今届いた `comment` の金額を足していく
   - 祝うのは、今届いた `comment` が節目をまたいだときだけ。`history` (起動時、バックログの受け取り後、削除の後) は基準を置き直すだけで、祝わない。
     再起動や再接続のたびに同じお祝いが出るのを防ぐ。コメントを削除すると基準が下がるので、その後の投稿で同じ節目をまた祝うことがある
   - 節目をまたいだかどうかの判定は純粋関数にしてテストする (入力: 前の合計、新しい合計、刻み。出力: 超えた節目)

演出の文字は `textContent` で入れる。

### 8.7 弾幕と盛り上がり (オーバーレイ窓)

サーバー・API は変えない。表示側だけの演出で、しきい値は `packages/shared/src/constants.ts` に置く。
投稿は 1 人 1 件/秒に制限している (→ 4.4) ので、実際に届くコメントの密度は上げられない。
密度は、届いたコメントを表示側で増やして作る。保存するものが無いので、スキーマも変えない。
判定は `barrage.ts` と `heat.ts` の純粋関数で行う (状態と時刻を受け取り、結果と新しい状態を返す。`combo.ts` と同じ形)。

1. **弾幕 (同じ文面の集中)**
   - 文面の同一判定は key で行う。NFKC で正規化して小文字にし、空白を全部除き、末尾の句読点・記号・伸ばし棒 (`!?.,~、。〜ー…`) を落とし、同じ文字が 4 つ以上続く部分は 3 つに畳む。
     「うおおおお」と「うおおおおおおお」、「www」と「wwwwwww」は同じ key になる。key が空になる本文 (記号だけ) はどれとも一致させない
   - 水準は、直近 10 秒の窓の中で同じ key が何件目か (今回を含む)。窓より前の記録は捨て、key ごとの記録も窓を出れば消すので、文面が多様でも状態は増え続けない
   - 水準が上がるほど元のコメントを大きくする (1 水準ごとに 12%、上限は 1.5 倍)
   - 残像: 水準 2 以上で、水準 - 1 個 (最大 4 個) の小さい複製 (0.8 倍、半透明) を、150〜700 ミリ秒ずつ遅らせて同じ向き・速さ・色で流す
   - 壁: 水準が 4 に届いたら、その文面を 24 個、1.8 秒に散らして通常の大きさで流し、画面を埋める。壁のコメントには残像を付けず (壁が代わりになる)、中央に「弾幕！」を 1.2 秒出す。
     同じ key では 20 秒のクールダウンを置き、続けて出さない
   - 残像と壁の複製は表示だけの複製。弾幕の判定には数えず、スパチャの上部表示にも渡さない。複製は同時 60 件までしか置かない (本物のコメントは 100 件まで。→ 8.2)。弾幕の最中でも他の人のコメントが落とされないよう、40 枠を残すため。遅れて出る複製も、置いた時点で数える。複製も通常のレーン選び (入場待ち込み) を通ってレーンへ散るが、入場待ちは 1.5 秒が上限なので (→ 8.2)、混み合うと上限を超えて重なることがある。壁は 1 つも置けなかったとき「弾幕！」も出さない
2. **FEVER (盛り上がり)**
   - 得点は、直近 10 秒の窓の中の重みの合計。コメント 1 件が 1 点、リアクション 1 回が 0.2 点
   - calm から fever へは得点が 15 以上で入り、fever から calm へは 8 を下回ったら戻る。入る値と戻る値を離して (ヒステリシス)、境目で点滅しないようにする
   - 時間の経過だけでも終わるよう、アプリは一定間隔で追加なしの更新をする
   - 入るとき: 中央に「FEVER!!」を出し、8.5 の紙吹雪を出す。fever の間は画面の縁を細い暖色の光が囲み (内側へ 40px まで、縁がいちばん濃い。明るい背景でも暗い背景でも見えるよう濃い橙の線を重ねる。クリックを通す)、左上に「🔥 FEVER」のバッジを置く。光は薄く脈打つ。戻るときは薄めて消す。動きを減らす設定 (`prefers-reduced-motion`) のときは脈打たせない

中央の大きな文字 (「ON FIRE!」「💰◯◯ total!」「FEVER!!」「弾幕！」) は共通の処理で出す。画面の文字は説明の言葉だけ英語にし、「弾幕！」と草の「w」の演出は日本語のまま残す (→ 11 の 18)。
勢いよく大きくなって少し傾きながら落ち着き、最後に薄れる。画面の幅からはみ出さない大きさにし、
同時に複数が出たときは、中央、下、上の順に縦にずらして置く。
3 つの枠が全部使われているときの 4 つ目以降は、そのとき使われている数が最も少ない枠 (同数なら上の順で先) に重ねる。枠は使われている数を数えるので、先の文字が消えても後の文字が出ている枠は空きにならない。

演出の文字は `textContent` で入れる。

### 8.8 演出で採らなかった案

- スパチャのランキングを画面に出す: 金額を競わせる向きになる。順位は操作窓のユーザー一覧で見られる
- コメントの勢いで流れる速さを変える: 読みにくくなる
- コンボを人数で数える: 少人数の場で成立しなくなる。連打で盛り上がる方を選んだ
- リアクションの回数をサーバーで集計して保存する: 使い道が無い

## 9. 設定と secret

サーバー (Worker) の設定:

| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `SESSION_SECRET` | secret | 参加者の cookie とホストのチケットの署名鍵、IP の鍵 (→ 4.6) の HMAC の鍵 (32 バイト以上の乱数。`openssl rand -base64 32`)。変えると、IP ごとの記録は別の鍵になって引き継がれず、その分の上限は戻る |
| `GOOGLE_CLIENT_ID` | secret (任意) | Google の OAuth クライアントの ID。`GOOGLE_CLIENT_SECRET` と両方があるときだけ、Google ログイン必須のルームを作れる (→ 5.4) |
| `GOOGLE_CLIENT_SECRET` | secret (任意) | 同じクライアントの secret。応答にもログにも出さない |

必須の secret は `SESSION_SECRET` だけ。Google の 2 つは任意で、`secrets.required` には並べない (並べると、設定していないデプロイが断られる)。
かわりに `wrangler.jsonc` の `vars` に空文字で宣言する。`secrets.required` を定義すると、`.dev.vars` と環境変数からは、`vars` に無い名前と必須でない名前が読まれず、ローカルの開発では Google ログインを有効にできないため
(開発サーバーで確かめた)。デプロイでは `--secrets-file` の値が、同じ名前の空の値を置き換える (wrangler のコードで確かめたが、実際のデプロイは未確認)。
生成される `Env` の型は、この 2 つを空文字の型 (`""`) にする。`src/worker/googleConfig.ts` が `string` として読む
Google の Cloud Console で OAuth クライアント (ウェブアプリケーション) を作り、承認済みのリダイレクト URI に `<デプロイ先のオリジン>/api/auth/google/callback` を登録する。

- 必須の secret は `wrangler.jsonc` の `secrets.required` に並べ、無ければ起動しないようにする
- ローカルは `.dev.vars` (`.dev.vars.example` をコミットし、`.dev.vars` は `.gitignore`)
- 本番の値は gitignore 済みの `apps/server/.prod.vars` に置き、デプロイのときに `wrangler deploy --secrets-file` で Cloudflare へ直接送る。GitHub には置かない
- デプロイは手元の端末から `pnpm run deploy` (`apps/server` で。`vite build && wrangler deploy --secrets-file .prod.vars`) で行う (本人の指示)。CI からは行わない。手順は README の「Cloudflare にデプロイする」
- Worker の名前は `gayagaya`。Durable Object は `ROOM` (クラス `Room`) と `LIMITER` (クラス `Limiter`)、静的ファイルは `ASSETS`、migration は `v1` (`Room`) と `v2` (`Limiter`)。どちらも `new_sqlite_classes`
- 採らなかった案: 手動実行の GitHub Actions でデプロイする (conf-board と同じ形)。secret を GitHub に登録する必要があり、OSS として他の人が自分のアカウントへ出すときにも同じ設定を求めることになる
- 公開先は `workers.dev`。有料の機能 (Rate Limiting、Logpush、独自ドメインなど) は使わない (→ 2.5)
- 開発サーバーのポートは 5180 (`apps/server/vite.config.ts`、`strictPort`)。5173 だと、Electron Forge の renderer 用の開発サーバーとポートを取り合い、起動の順番で動かなくなっていたため

アプリの設定: 接続先は、アプリをビルドするときの環境変数 `GAYAGAYA_SERVER_URL` で決める。画面からは入れない。

- `vite.main.config.mts` が `GAYAGAYA_SERVER_URL` を main のビルドに定数として埋め込む (未指定なら空文字)。renderer には渡さない。
  コードの上では、開発の起動 (`start`)、`package`、`make` のどれも main をビルドするので、どれでもその時の環境変数が使われる
- 起動時に `src/main/serverUrl.ts` の `resolveServerUrl` が、埋め込まれた値とパッケージの有無から、使う接続先 (origin) を決める:

  | 埋め込まれた値 | パッケージしていない (`start`) | パッケージ済み |
  | --- | --- | --- |
  | 未指定 (空、空白だけ) | `http://localhost:5180` (サーバーの開発ポート) | 接続先が無いエラー。推測で別のサーバーへつながない |
  | `https` の origin (パス・クエリ・認証情報・ハッシュ無し。末尾の `/` は可) | その origin | その origin |
  | `http` の origin で、ホストが `localhost`、`127.0.0.1`、`[::1]` | その origin | https ではないというエラー |
  | `http` の origin で、それ以外のホスト | https ではないというエラー | 同左 |
  | それ以外 (形が正しくない) | 正しくないというエラー | 同左 |

  パッケージ済みのアプリが https だけなのは、ホスト用の鍵が暗号化されずに流れるのを避けるため。エラーのときは、操作窓に `config` の理由で表示し、ルームは作れない (→ 8.3)
- デプロイ先に繋ぐアプリは、`GAYAGAYA_SERVER_URL=https://gayagaya.<サブドメイン>.workers.dev pnpm --filter @gayagaya/desktop run make` で作る
- 接続先を変えるときは、作り直す。アプリが保存するのは、ルームの情報とコメントの記録だけで、接続先は保存しない
- 未確認: 実際に `make` で作ったアプリが、デプロイ先につながること。このリポジトリでは、デプロイも、パッケージしたアプリの起動も、まだ確かめていない

アプリのデータ (アプリのデータフォルダ。→ 8.4): `room.json` (今のルーム。ホスト用の鍵と秘密鍵は `safeStorage` で暗号化)、`rooms/<ルーム ID>.ndjson` (コメントの記録)、`rooms/<ルーム ID>.ndjson.deleted` (手元で削除したコメントの id)。

## 10. 実装の順番

各フェーズの終わりに `pnpm check` (oxlint + oxfmt --check + tsc --noEmit + vitest run) が通ること。
挙動を足すフェーズは、先に失敗するテストを書いてから実装する。

### 10.1 実装済み

前の版 (一つのルーム、Google ログイン、サーバーがすべて保存) から、ルーム制の中継に作り直した (コミット 78ca4ee、14ea624)。
次の表の「確かめ方」は、いまのテストと、実機で確かめる項目。

| # | 内容 | 確かめ方 |
| --- | --- | --- |
| 1 | workspace、lint、整形、型、CI の土台 | `pnpm check` が通る。CI が PR と main への push で動く |
| 2 | Durable Object: ルームの作成と期限のアラーム、ニックネームでの参加、cookie、ホストの鍵とチケット、コメントのキュー、WebSocket 配信、ack | Worker のテスト (`rooms.test.ts`、`host.test.ts`、`commentQueue.test.ts`): 作成すると鍵とルーム ID が毎回違う / 別のルームの cookie とチケットは通らない / 鍵が違う、チケットが無い・期限切れ・でたらめだと 401 / ack した `seq` 以下は次の `snapshot` に出ない / 同じ `clientId` の再送で二重に保存されない / アラームが鳴るとルームは 404 になりストレージが空になる |
| 3 | コメントの API と、参加者の WebSocket (リアクション) | Worker のテスト (`comments.test.ts`、`participant.test.ts`): cookie 無しは 401、`Origin` が違えば 403、向き・金額・速度の不正値は 400 / 1 秒以内の 2 件目は 429 / 投稿すると接続中のホストに `comment` が届く / 参加者の接続には snapshot もコメントも届かない / 参加者のリアクションがホストに同じ回数で届き、投稿者の情報が載らない / リアクションはキューに入らない / 参加者の `ack` は何も消さず 1008 で閉じる / 不正・バイナリ・大きすぎるメッセージは 1008 / 間隔と IP の上限を超えた分は捨てて接続は開けたまま / 1 秒ごとのゆらぎ (±300 ミリ秒) があっても全部届き、100 ミリ秒違いの 2 通目は捨てる / 25 通を続けて送った接続は 1008 で閉じ、ほかの参加者の接続は閉じない / IP の予算で断られただけの接続と、窓より長く 1 秒ごとに送る接続は閉じない / 期限切れのルームへのメッセージは 1001 / attachment が壊れた接続は 1008 でホスト扱いしない / 同じ人の 2 本目で 1 本目が閉じる、退出で閉じる、IP の接続の上限 / `X-Gayagaya-Socket-Identity` を偽っても参加者のまま |
| 4 | 投稿ページ: 案内、参加、投稿、リアクション | 実機: 参加用 URL で参加でき、投稿できる (本文は 140 文字まで。向き・速度・スパチャはチップで選び、向きと速度は次回も引き継ぐ)。ルームが無い URL でメッセージが出る |
| 5 | アプリ: ルーム、記録、ack、操作窓 | `roomState.test.ts`、`roomController.test.ts`、`commentLog.test.ts`、`connection.test.ts`、`serverUrl.test.ts`、`exportRoom.test.ts`: バックログは一覧に出るが流れない / ack は記録を書き終えてから、保存した最大の `seq` で 1 回だけ / 同じコメントの再送は二重に記録しない / 窓に鍵が渡らない / 接続先の解決の規則。実機: ルームを作ると URL と QR が出て、投稿が一覧に出る。サーバーを止めて起動し直すと再接続する |
| 6 | アプリ: オーバーレイ窓と 8 方向、投稿ページでの速度設定 | `flow.ts` のテスト: 8 方向それぞれで、開始位置と終了位置がどちらも画面の外にあり、途中で画面を通る。投稿入力とコメントのスキーマテスト: `slow/normal/fast` だけを受け付け、省略時は `normal`。実機: 8.2 の確認項目と、投稿ページで選んだ速度がブラウザに保存され、次の投稿からその速度で流れること |
| 7 | リアクション: 参加者の WebSocket、配信、投稿ページの 11 個のボタン、絵文字が浮く表示 | 実機: ボタンを連打すると絵文字が画面の下から浮く。サーバー側の確かめ方は 3。`participantSocket.test.ts`: URL (https は wss)、待ち時間 (倍々、上限、揺らしても半分以上)、閉じたあとの判断 (1001・1008 は再接続しない、4001 と、失敗が 10 回続いたときは止まる、長くつながっていたら数え直す)。実際のブラウザでの再接続と負荷は未確認 |
| 8 | コンボ: 判定、11 種類の演出、ゲージ、全部盛り | `combo.ts` のテスト: 5 秒間に 10 回で演出が 1 回出る / 9 回では出ない / 5 秒より前の分は数えない / 演出後 10 秒は同じ種類が出ない / 種類ごとに別々に数える / 3 回からゲージが出る / 30 秒以内に 4 種類で全部盛りが出て、60 秒は出直さない。実機: 11 種類それぞれの演出が出る |
| 9 | スパチャの演出 (8.6) | `milestones.ts` のテスト: 節目の判定 (またいだときだけ返す、一度に複数またいだら一番上の節目を返す、履歴の読み込みでは祝わない)。実機: 💰5,000 で上部に表示、💰10,000 で紙吹雪 / 合計が 💰10,000 を超えた瞬間に表示が出て、アプリを再起動しても出直さない |
| 10 | IP ごとの上限 (4.6): ルームの作成 (同じ IP は 24 時間に 3 つ)、1 つのルームでのコメント・リアクション・参加・参加者の WebSocket の接続の予算。アプリは作成の 429 の文を出す | Worker のテスト (`roomCreationLimit.test.ts`、`ipLimits.test.ts`、`clientIp.test.ts`、`rateLimit.test.ts`): 4 つ目は 429 で別の IP は作れる / localhost では 4 つ目も作れる (ヘッダーの有無を問わない)、localhost でなくヘッダーも無いときは共通の区画で 429 / IPv6 は同じ /64 で同じ鍵、省略形・IPv4 射影・壊れた入力 / `POST /api/rooms` の別オリジンは 403 で枠を使わず、同じオリジンと Origin 無しは作れる / IP の窓で断られても、ユーザーの間隔は使わない / 同時に作っても 3 つまで / 窓から出た分だけ空く / アラームでストレージが空になる (新しい分が残れば掛け直す) / 作れなかったときは枠を使わない / 保存に IP が残らない / 同じ IP の別々のユーザーは予算まで通り、超えたら 429 (リアクションは `participant.test.ts`。超えた分は捨てる) / 参加し直しても予算は戻らない / 参加の上限。アプリ: `roomController.test.ts` で 429 の文が操作窓に出る。実機: デプロイ先で `CF-Connecting-IP` が付くこと、同じ Wi-Fi の複数人での投稿は未確認 |
| 11 | ルームごとの任意の「Google ログイン必須」(5.4) | Worker のテスト (`googleRooms.test.ts`、`googleSignIn.test.ts`、`emailDomain.test.ts`): `/api/config` は資格情報の有無で変わり secret を載せない / 作成の本文の検証 (公開鍵、許可ドメインの正規化・重複・件数・ホスト名、nickname との組み合わせ) と、資格情報が無いときの 400、断った作成が枠を使わない / 開始は PKCE と state を付けた 302 と `__Host-` の cookie / 完了はコードの交換に verifier を送り、確認済みの cookie にメールも Google の ID も入らず、ログにも出ない / ID トークンの署名・`aud`・`iss`・期限・`email_verified`、許可ドメイン (大文字小文字、サブドメイン、似た名前)、Google の拒否、state の不一致、交換の失敗、state の cookie が使えないときの `/?error=expired` への 302、要求のオリジンから作る `redirect_uri`、IP の上限 / 参加は確認済みの cookie が無い・別のルーム・期限切れ・state の cookie や session の取り違えで 403、あれば参加して確認済みを消す / `/me` の `verified`。Google の通信は fetch のスタブ、鍵は jose で作った RSA。アプリ: `roomController.test.ts` (指定を JSON で送る、400 の文、不正な指定を送らない、設定の取得)、`createForm.test.ts`。**本物の Google の資格情報でのログインは未確認**。操作窓と投稿ページの見た目も、実機では確かめていない |

| 12 | コメント本文の暗号化 (4.7) | `sealedBody.test.ts`: 日本語・絵文字・ZWJ の往復 / 同じ本文でも毎回違う封 / 別のルーム ID、1 バイトの書き換え、別の鍵では開かない / 壊れた入力は投げずに失敗 / 絵文字 140 個の封が `MAX_SEALED_BODY_LENGTH` ちょうど。Worker のテスト (`comments.test.ts`、`rooms.test.ts`): 平文の本文は 400 / 封をしたまま配信・保存し、保存した行に平文が無い / 公開鍵の無い・形の違う作成は 400 / 公開鍵の無い旧ルームはどの入口も 404。投稿ページ (`api.test.ts`): 送る本文は封で、平文はリクエストに載らず、封の検証に落ちる本文は送らない。アプリ (`roomController.test.ts`、`roomStore.test.ts`): 開けないコメントは捨てて ack だけ返し前後は通る / 2,000 件の `snapshot` を順に記録して 1 回だけ ack / 秘密鍵が画面・記録・ログに出ない / 0.0.1 の `room.json` は消して「ルームなし」。**実機 (Electron、スマホのブラウザ) と、HTTPS でない端末の行き止まりの画面は未確認** |

実機で確かめる項目は、この文書の改訂では実施していない。デプロイ先での動作、スマホからの参加も未確認。

### 10.2 これから入れるもの (まだ実装していない)

今は無い。決まっていて、まだ作っていないものは無い。

## 11. 本人に確認して決まったこと

1. 部屋は 1 つだけ → 1 章。**置き換え済み**: ルームは複数になった (6 を参照)
2. スパチャに回数・残高・チャージの制限をかけない。ユーザーごとの合計金額だけを残す → 4.3。合計を残す場所は、サーバーからアプリに変わった (8 を参照)
3. 向きは投稿者がコメントごとに選ぶ → 4.2

4. 盛り上げる機能を入れる。Meet のようなリアクションを付け、一定数集まったらリアクションごとの演出 (拍手ならクラッカー) を出す → 4.5、8.5、8.6
5. 全体を無料で運用する → 2.5

ルーム制への作り直し (コミット 78ca4ee、14ea624) で決まったこと:

6. ルーム: アプリからだけ作る。作成から 24 時間で、1 つのアラームで全部消す。ルームごとに Durable Object を 1 つ持つ → 1、4.1
   - 採らなかった案: ルームを 1 つのままにする。ウェブにルームを作る画面を置く (ホストはどのみちアプリが要る。アプリから作れば、ホスト用の鍵を画面に出すことも貼り付けることも要らない)
7. 参加者の識別: ニックネームだけ。ルームごとの署名付き cookie に入れる。サーバーはユーザーの一覧もメールアドレスも持たない → 5.1、5.2
   - 採らなかった案: メールアドレスを保存する (マスクして保存することも含む)。ホストにはニックネームで足りる。保存したアドレスはリスクを増やすだけで、人数の少ないドメインではマスクしてもその人だと分かる
8. データの正本はホストのアプリ: コメントを手元のファイルに書いてから ack し、サーバーはその分を消す。繋がっていなかったあいだに溜まった分は、一覧に入れるが流さない。JSON で書き出せる。削除は手元だけ → 8.4
   - 採らなかった案: 期限までサーバーがコメントを持ち続ける
9. ホストの認証はルームごとの鍵 (作成時に 1 回だけ返し、サーバーはハッシュだけ持つ)。全ルーム共通の `HOST_TOKEN` は無くした。アプリにサーバーの URL やトークンの入力欄は置かない。接続先はビルド時の `GAYAGAYA_SERVER_URL` で、未指定が `http://localhost:5180` になるのはパッケージしていない開発の起動のときだけ → 5.3、9
10. Google ログインは、いったん外した。のちに、ルームごとの任意の参加方法 (「Google ログイン必須」。任意のメールのドメインの許可リスト付き。デプロイした人が Google の資格情報を設定したときだけ) として戻した → 5.4。ルームの作成を同じ IP から 24 時間に 3 つまでにする制限は、13 で実装した
    - 前の版で決めていた「ログインを特定のドメインに限らない (OSS で公開するので、組織のドメインをコードに埋め込まない)」は、この決定に置き換わった。許可リストは設定の値で、コードには埋め込まない
11. スパチャの金額の単位は、通貨の円ではなく絵文字の 💰 を数字の前に付けて表す (課金はしない)。2026-12-12 に、本人が、半角カタカナの単位は分かりにくいと判断して変えた。💸 は金が出ていく印に見えるので使わない。「スパチャ」という呼び方と 5 段階は、後で変えるかもしれない。文書とコードは今の呼び方に合わせてある → 4.3
12. プロジェクトの名前は gayagaya (nico-dou → gaya → gayagaya と改名。文書の先頭の注記を参照)
   - gaya より gayagaya の方が、大勢がにぎやかに話している様子が伝わる (オーナーの選択)

IP ごとの上限 (4.6) で決まったこと:

13. ルームの作成は同じ IP から 24 時間に 3 つまで。1 つのルームの中でも、IP ごとにコメント・リアクション・参加の予算を持つ。ユーザーごとの上限だけでは、参加し直すだけで避けられたため → 4.6
    - 本人の指示は「IP あたり 3 ルーム」だけ。コメント (10 秒に 150 件)、リアクション (10 秒に 1500 メッセージ)、参加 (1 分に 300 回) の数は設計側で決めた値 (最初は 40 / 300 / 60 で、100〜200 人の会場に合わせて上げた → 20)。変えるときは `packages/shared/src/constants.ts` だけを直す
14. IP は保存せず、`HMAC-SHA-256(SESSION_SECRET, IP)` の先頭 128 ビットだけを持つ。IP を保存しない方針 (参加者の情報を最小にする) に合わせ、ただのハッシュにしないのは IPv4 が 43 億通りで逆算できるため
15. 同じ Wi-Fi の人はまとめて数える。IP で人を見分けることはできず、会場の全員が同じ IP になるのが普通なので、1 人ぶんより高い予算にして許容する。1 人が使い切ると、同じ Wi-Fi の他の人も、その間は投稿できない
    - 採らなかった案: IP を見ない。ユーザーごとの上限は参加し直すだけで避けられる
    - 採らなかった案: 制限を Cloudflare の Rate Limiting にする。有料で (→ 2.5)、窓も短く、ルームの作成の 24 時間の数え方に合わない
16. ルームの作成の数は IP ごとの Durable Object (`Limiter`) に置く。確認と記録を 1 か所で同時に行え、Cloudflare が順番に実行するので、同時の作成が上限を超えない。窓の終わりのアラームで自分で消える
    - 採らなかった案: 全 IP を 1 つの Durable Object (台帳) に置く。全部の作成が 1 つのオブジェクトに並んで一点に集まり、保存も IP の数だけ増え、古いものを選んで消す処理が要る。IP ごとに分ければ、混むのは同じ IP のときだけ
    - 採らなかった案: Workers KV。一貫性が弱く、同時の作成が上限を超えうる
    - 採らなかった案: 記録を Durable Object のメモリだけに置く。休止すると忘れ、上限が緩む (ルームの作成は緩むと無料枠に響くので、書く)
17. 作ったルームを作れなかったときは、記録を取り消して枠を返す。返せなかったときは、窓が過ぎるまで 1 枠減る (ログに出す)

画面の言語 (参加者のページ、操作窓、サーバーの文) と、READMEの扱いで決まったこと:

18. 画面の文言は英語だけにする。文言が少なく単語が簡単で、出し分けの仕組みが要らなくなる。OSS として海外の人がそのまま使える。言語の切り替え、文言の表、言語の判定は作らない
    - 日本語のまま残すのは 2 つ: 弾幕のスタンプ「弾幕！」、草の「wwwwww」の演出。本人の決定で、味として残している (説明の言葉は英語にした)
    - この文書の本文とコードのコメントは日本語のまま。README は英語を先にし、日本語版を `README.ja.md` に置く
    - 日時は `toLocaleString(undefined, …)` でシステムのロケールに任せる。金額の桁区切りだけは `en-US` に固定する
    - 投稿ページの金額の見出しは「Tip」。「Super Chat」は YouTube の機能名なので使わない (2026-12-12)
19. ローカルの開発 (ホスト名が localhost、127.0.0.1、[::1]) は IP ごとの上限を掛けない → 4.6。ヘッダーが無いことを目印にしない。IPv6 は /64 で数える。`POST /api/rooms` は Origin があれば確かめる
20. IP ごとの上限の数は、100〜200 人が 1 つの NAT の内側にいる会場を想定して、コメント 10 秒に 150 件、リアクション 10 秒に 1500 メッセージ、参加 1 分に 300 回にした (→ 4.6)。無料枠の容量は別の問題で、見積もりは 2.5

コメントの暗号化 (4.7) で決まったこと:

25. コメントの本文は、参加者のブラウザでホストのアプリの公開鍵あてに暗号化し、サーバーは平文を持たない。ニックネーム・向き・速度・スパチャの金額・リアクションは暗号化しない (本人の決定)。保存や通信のログからコメントが漏れることを防ぐのが目的で、悪意のある JavaScript を配るサーバーは防げない (投稿ページの JavaScript を同じサーバーが配るため)
    - 採らなかった案: 公開鍵を参加用 URL の `#` 以降に載せる (守りがほとんど増えず、ルーム ID を声で伝えにくくなり、QR が細かくなり、Google ログインの移動で失われる)
    - 採らなかった案: X25519 (古いブラウザの WebCrypto が対応していない)、ルームごとの共通鍵 (参加者の 1 台から漏れると全部が開く)
    - 未リリースなので、公開鍵の無い旧ルームと、秘密鍵の無い旧版の `room.json` は、移行せずに存在しないものとして扱う

金額の 5 段階と色の対応 (4.3 の表)、リアクションの種類と演出の中身、しきい値 (8.5、8.6)、ルームの寿命と預かる件数、ニックネームの長さは、設計側で決めた値。変えるときは `packages/shared/src/` の `superchat.ts`、`reactions.ts`、`constants.ts` だけを直す。

Google ログイン必須のルーム (5.4) で決まったこと:

21. メールアドレスと Google の `sub` は、検証したらすぐ捨てる。保存せず、cookie にも、ログにも、エラーメッセージにも出さない。サーバーが覚えるのは、ルームの参加方法と許可ドメイン (設定の値) と、参加者のニックネームだけ
    - 採らなかった案: メールのハッシュや `sub` を保存して、同じ人の再参加や重複を防ぐ。保存したものは、持つだけでリスクになる (11 の 7 と同じ理由)。そのかわり、同じ人が別のニックネームで入り直すことは止められない
22. 参加者の名前は、Google ログインのあとでも、参加者が決めるニックネーム (Google の名前は使わない)。「確認済み」の印はルーム ID だけを持つ短命の cookie で、参加の 1 回で消す (使い切りにはできない。5.4 の限界)
23. Google ログインの戻り先は、固定のパス `/api/auth/google/callback` にし、オリジンは要求から取る (ホスト名はデプロイしてから決まるため)。失敗の理由は、決まった 5 種類のコードだけを投稿ページに伝える

アプリのリリースで決まったこと:

24. アプリは Developer ID で署名し、公証して、GitHub Releases で配る。`apps/desktop/package.json` の `version` を上げて main に入れると `release.yml` が動き、承認 (`release` environment) のあとに公開される。署名と公証は常に行い、署名なしで出す道は作らない
    - 無料の方針 (2.5) の例外。Apple Developer Program は有料だが、署名のないアプリは Gatekeeper に止められ、配れない
    - Electron Forge の `packagerConfig.osxSign` / `osxNotarize` を使う (環境変数があるときだけ有効。無ければ今までどおり署名なしでビルドできる)。署名は fuses を書き換えた後に走る。`continueOnError` は false にする (既定の true は、署名に失敗しても署名なしのアプリを出す)
    - arm64 と x64 を別の zip にする。universal (1 つの zip) は、`make --arch=universal` が「arm64 と x64 の Mach-O の数が違う」で止まったので採らなかった
    - 採らなかった案: 署名と公証を自前のシェルスクリプトで行う (Forge が同じことをするので、二重になる)
    - 接続先 (`GAYAGAYA_SERVER_URL`) は、secret ではなく repository variable に置く。アプリに埋め込まれて公開されるため。空や https でない値はビルドの前に断る

## 12. 調べた資料

- Electron のクリック透過: <https://electronjs.org/docs/latest/tutorial/custom-window-interactions>
- Workers での JWT 検証 (`jose`): <https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/>
- `createRemoteJWKSet` (5.4 の Google ログインで使う): <https://github.com/panva/jose/blob/main/docs/functions/jwks_remote.createRemoteJWKSet.md>
- デスクトップアプリの Google OAuth (前の版でアプリの認証に使う案を調べたもの。5.4 の参考): <https://developers.google.com/accounts/docs/OAuth2InstalledApp>
- Durable Objects の料金と無料枠: <https://developers.cloudflare.com/durable-objects/platform/pricing/>
- loopback リダイレクトの扱い (同上): <https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration>
