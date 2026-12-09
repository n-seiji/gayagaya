# gaya 設計書

> このプロジェクトは 2026-12-09 に nico-dou から gaya に改名した。古いコミットメッセージの nico-dou は同じものを指す。

画面の上をコメントが流れるアプリ。参加者は Web から Google でログインして投稿し、
ホスト (画面を映している人) の Mac では Electron アプリが透明なウィンドウにコメントを流す。

この文書は実装者向け。会話の経緯を知らない前提で、決めたことと、決めた理由、採らなかった案を書く。
この文書のとおりに実装する。

- 参考にする既存リポジトリ
  - バックエンド: <https://github.com/n-seiji/conf-board> (Cloudflare Workers + Durable Object + 静的ページ)
  - Electron: <https://github.com/n-seiji/twin> (Electron Forge + Vite、preload、secret の保存)
- 対象 OS: macOS のみ (twin と同じ)
- 作業ブランチ: `main` に直接コミットする (本人の指示。ブランチを切らない)

## 1. 全体像

```
参加者のブラウザ ──HTTPS──▶ Worker ──▶ Durable Object "Room" (SQLite)
  (Google でログインして投稿)   │ 認証・セッション検証        │ コメント / ユーザー / スパチャ合計金額
                              │                            │
ホストの Mac (Electron) ◀──WebSocket──────────────────────┘
  ├─ オーバーレイ窓: 透明・クリック透過・最前面。コメントを流す
  └─ 操作窓: コメント一覧、ユーザーごとのスパチャ合計金額、コメント削除
```

| 構成要素 | 役割 | 技術 |
| --- | --- | --- |
| Worker | 静的ページの配信、Google ログイン、セッション検証、Durable Object への中継 | Cloudflare Workers |
| Durable Object `Room` | 全状態の保持、WebSocket の配信 | SQLite storage、Hibernatable WebSocket |
| 投稿ページ | ログイン、コメント投稿 | Vite、素の TypeScript (フレームワークなし) |
| デスクトップアプリ | コメントを流す、一覧を見る、管理する | Electron Forge + Vite |

Durable Object のインスタンスは `main` の 1 つだけ (conf-board と同じ)。
部屋を分ける機能は作らない。

## 2. やること / やらないこと

やること:

1. Web で Google ログインしてコメントを投稿する
2. 投稿ごとに流れる向きを 8 種類から選ぶ
3. スパチャ: 金額を選ぶと文字に色が付く投稿。回数や残高の制限は無い。ユーザーごとの合計金額を残す。課金はしない
4. ホストの Mac の画面全体に、クリックを邪魔しない透明な窓でコメントを流す
5. アプリでコメント一覧とユーザーごとのスパチャ合計金額を見る、コメントを消す
6. リアクション: Google Meet のように絵文字をワンタップで飛ばす。同じリアクションが短時間に集まると、種類ごとの演出が出る (→ 4.5、8.5)
7. スパチャの演出: 高額スパチャの表示、合計金額の節目のお祝い (→ 8.6)

やらないこと (頼まれていないので作らない):

- 課金、決済、チャージ、スパチャの回数や残高の制限
- 部屋の切り替え、複数イベントの同時開催
- 表示するディスプレイの選択 (プライマリディスプレイ固定)
- 投稿ページでのコメント一覧表示 (一覧はアプリだけで見る)
- NG ワード、通報、BAN
- Windows / Linux 対応、アプリの署名・公証・自動更新
- メール OTP ログイン (Google ログインが実現できるので不要。→ 5.1)
- ログインを特定のドメインに限ること (今後 OSS で公開するため、組織のドメインをコードに埋め込まない。→ 5.1)

## 2.5 無料で運用する

全体を無料の範囲で動かす (本人の指示)。有料のプラン、有料の機能、有料の外部サービスを足さない。

| 対象 | 無料で使うもの | 設計への影響 |
| --- | --- | --- |
| Cloudflare | Workers Free プラン、`workers.dev` のドメイン | 下の上限に収める。独自ドメインは使わない |
| Google ログイン | OAuth クライアント (無料) | なし |
| アプリの配布 | 署名・公証なし (Apple Developer Program に入らない) | 使う Mac で `pnpm make` してビルドする |
| CI | GitHub Actions の `ubuntu-latest` | macOS の runner を使わない (private リポジトリでは消費が 10 倍)。アプリのテストは純粋関数だけなので Linux で動く |

Workers Free プランの Durable Objects の上限 (1 日あたり、UTC 0 時にリセット。2026-12 に確認):

| 項目 | 上限 |
| --- | --- |
| リクエスト (HTTP、RPC、WebSocket の受信メッセージ) | 100,000 |
| 実行時間 | 13,000 GB 秒 |
| SQLite の行の書き込み (削除を含む) | 100,000 |
| SQLite の行の読み取り | 5,000,000 |
| 保存容量 | 5 GB |

上限を超えると課金はされず、その種類の操作がエラーになる。つまり超えるとイベントの途中で投稿できなくなる。
そのため次を守る:

- **リアクションは 1 回ずつ送らない。** 投稿ページが 1 秒ぶんをまとめて 1 リクエストで送る (→ 4.5)。
  1 回ずつ送ると、50 人が 1 秒に 5 回連打しただけで 7 分ほどで 1 日のリクエスト上限に届く
- **リアクションをテーブルに書かない。** 行の書き込みの上限を連打で使い切らないため
- **Durable Object を起こしたままにしない。** Hibernatable WebSocket を使い、`setInterval`、alarm、
  定期的な ping を Durable Object に置かない。接続の維持が要るなら `setWebSocketAutoResponse` を使う
  (Durable Object を起こさずに応答できる)
- **静的ページを Worker に通さない。** `run_worker_first` は `/api/*` と `/auth/*` だけにする。静的ファイルの配信は数えられない
- **snapshot は 200 件で切る。** 行の読み取りを接続ごとに全件にしない
- Durable Object が上限のエラーを返したら、Worker は 503 と「本日の上限に達しました」を返す。握りつぶさない

目安: 1 件のコメントは Worker 1 リクエスト + Durable Object 1 リクエスト + 数行の書き込み。
50 人が 1 時間使い、全員が 1 秒おきにリアクションを送り続けても 18 万リクエストで、これは上限を超える。
実際の連打は断続的なので収まる見込みだが、確かめてはいない。足りなくなったら、リアクションを
投稿者の WebSocket で送る形に変える (受信メッセージは 20 件で 1 リクエストと数えられる)。

## 3. リポジトリ構成

pnpm workspace にする。Worker とアプリで、検証スキーマ・型・定数 (向きの一覧、スパチャの金額と色) を共有するため。

```
package.json              ルート。scripts: check / lint / format / typecheck / test を全 workspace に流す
pnpm-workspace.yaml
.node-version
.oxlintrc.json / .oxfmtrc.json
.github/workflows/ci.yml
docs/design.md            この文書
packages/shared/
  src/schemas.ts          valibot のスキーマ (API の入出力、WebSocket のイベント)
  src/types.ts            スキーマから導出した型
  src/directions.ts       向きの定義
  src/flowShape.ts        向きごとの道の形 (まっすぐ・ジグザグ・カーブ) と、その波の計算 (オーバーレイと投稿ページで共通)
  src/superchat.ts        スパチャの金額と色の定義
  src/reactions.ts        リアクションの種類、コンボのしきい値
  src/constants.ts        文字数上限、流れる時間など
apps/server/              conf-board と同じ形
  wrangler.jsonc
  vite.config.ts
  vitest.config.ts
  index.html              投稿ページ
  src/worker/index.ts     ルーティング
  src/worker/auth.ts      Google ログイン
  src/worker/session.ts   セッション cookie の発行と検証
  src/worker/host-auth.ts ホスト (アプリ) の認証。ここだけを通す (→ 5.3)
  src/worker/room.ts      Durable Object
  src/web/                投稿ページ (フレームワークなし)
    main.ts               ログイン状態で login.ts と postingPage.ts を切り替える
    login.ts              ログイン画面
    postingPage.ts        ログイン済みの画面の組み立て (上部のバー、設定、投稿、リアクション)
    settingsCard.ts       向きと速度の折り畳みカード
    settings.ts           向きと速度の保存と読み込み (localStorage)
    postForm.ts           本文、スパチャ、プレビュー、送信
    preview.ts            流れる様子の帯 (flowPath.ts の経路を使う)
    flowPath.ts           向きごとの経路の点列の計算 (形そのものは shared の flowShape.ts。テスト対象)
    flyOff.ts             送れたときに文字を飛ばす演出
    reactions.ts          リアクションのバーと 1 秒ごとの送信
    reactionBatch.ts      1 秒ぶんの押下の集計と上限 (テスト対象)
    chips.ts              チップ状の選択ボタン
    directions.ts         向きの矢印アイコン
    api.ts                fetch と応答の検証 (shared のスキーマ)
    dom.ts / motion.ts    DOM の小道具と、揺れなどの短い動き
    wordmark.ts           ブランド表示
    style.css
apps/desktop/             twin と同じ形
  forge.config.mts
  vite.*.config.mts
  src/main.ts
  src/main/windows.ts     オーバーレイ窓と操作窓の生成
  src/main/connection.ts  WebSocket 接続と再接続
  src/main/secrets.ts     ホストトークンの保存 (safeStorage)
  src/preload.ts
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
    effects/              コンボとスパチャの canvas / DOM 演出
    style.css
  src/control/            操作窓の renderer
```

既存実装に合わせる点:

- パッケージマネージャ、lint、整形、テスト: pnpm、oxlint、oxfmt、vitest。設定は conf-board の `.oxlintrc.json` / `.oxfmtrc.json` / `tsconfig.json` を写す
- Worker のテスト: `@cloudflare/vitest-pool-workers` (フェーズ 2 時点で `@cloudflare/vitest-plugin` に改名済みで将来更新されない旨の警告が出る。移行は互換日の見直しとまとめて行う)
- 検証: valibot
- 依存の版: conf-board と twin の `package.json` に揃え、導入時に最新の安定版を確かめる。`compatibility_date` は実装日にする (ただしフェーズ 2 時点では `@cloudflare/vitest-pool-workers` の workerd が対応する最新日付 2026-08-22 に合わせた。ツール側が追いついたら実装日に上げる))
- `pnpm-workspace.yaml` に `nodeLinker: hoisted` を入れる。Electron Forge が平らな `node_modules` を前提にするため (twin の `pnpm-workspace.yaml` に同じ記述と理由がある)。`minimumReleaseAge` と `allowBuilds` も twin / conf-board に倣う

採らなかった案:

- リポジトリを 2 つに分ける: スキーマと定数を二重に持つことになり、向きや色を足すたびにずれる
- 1 つのパッケージに両方入れる: Electron Forge と `@cloudflare/vite-plugin` が Vite の設定を取り合う

## 4. データ

### 4.1 テーブル (Durable Object の SQLite)

migration は conf-board の `_sql_schema_migrations` 方式を使う
(`PRAGMA user_version` が使えないため。各バージョンを `transactionSync` で包む)。

```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY,                  -- Google の sub
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  superchat_total INTEGER NOT NULL,     -- これまでに投げたスパチャの合計金額 (円)
  created_at INTEGER NOT NULL
);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL UNIQUE,       -- 二重送信の防止 (conf-board と同じ)
  user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  direction TEXT NOT NULL,
  superchat_amount INTEGER,             -- スパチャの金額 (円)。NULL なら通常のコメント
  flow_speed TEXT NOT NULL,             -- 投稿ページで選んだ速度 (slow / normal / fast)
  seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- seq の採番
```

セッションはテーブルに持たない (→ 5.2)。

### 4.2 向き

`packages/shared/src/directions.ts` に 8 種類を定義する。サーバーはこの一覧にない値を 400 で拒否する。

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

- スパチャは「金額を付けた色付きのコメント」。実際の課金はしない
- 金額は `packages/shared/src/superchat.ts` に固定で定義した 5 段階から選ぶ。色は金額で決まる

  | 金額 | 色 |
  | --- | --- |
  | 100 円 | 青 |
  | 500 円 | 緑 |
  | 1,000 円 | 黄 |
  | 5,000 円 | 橙 |
  | 10,000 円 | 赤 |

- 通常のコメントは白文字に黒の縁取り (「草」だけ、「888」だけのコメントは表示側で緑と黄色になる。→ 8.2)。スパチャの色はその色より優先する。青と緑は、明るい背景でも暗い背景でも読めるよう、明るめの色にしている
- 回数、残高、チャージの制限は無い。誰でも何度でも投げられる
- ユーザーごとの合計金額を `users.superchat_total` に残す。コメントの INSERT と合計の加算は 1 つの `transactionSync` で行う
- サーバーは一覧にない金額を 400 で拒否する
- `client_id` が既存なら、保存済みのコメントをそのまま返し、合計は増やさない
- コメントを削除しても合計は減らさない (投げた事実の記録として残す)
- 画面に流すときは色だけを変える。金額は流さず、アプリの一覧に出す

採らなかった案:

- 使える回数をユーザーごとに持ち、ホストが変える: 本人の判断でやめた。制限をかけない
- 残高をチャージして使う: 同上
- 金額の自由入力: 色との対応を別に決める必要があり、入力の検証も増える
- 合計をコメントから毎回集計する: 削除で合計が変わる。列に持てば 1 行読むだけで済む

### 4.4 上限

| 項目 | 値 |
| --- | --- |
| コメント本文 | 1〜140 文字 (コードポイント単位。conf-board の `codePointLength` と同じ数え方) |
| リクエスト本文 | 4096 バイト |
| コメントの投稿間隔 | 同じユーザーは 1 秒に 1 件まで。超えたら 429 |
| リアクションの間隔 | 同じユーザーは 1 秒に 1 リクエストまで。超えたら 429。1 リクエストに合計 10 回ぶんまで |
| snapshot に入れるコメント | 新しい順に 200 件 |
| 流れる時間 | 6 秒 (既定。投稿ページで 9 / 6 / 4 秒を選び、コメントごとにその値で流す。表示名は 🐢 亀 / 🐇 うさぎ / 🐆 豹) |

### 4.5 リアクション

`packages/shared/src/reactions.ts` に 7 種類を定義する。サーバーはこの一覧にない値を 400 で拒否する。

| 値 | 絵文字 | 意味 |
| --- | --- | --- |
| `clap` | 👏 | 拍手 |
| `laugh` | 😂 | 笑い |
| `party` | 🎉 | お祝い |
| `heart` | ❤️ | いいね |
| `wow` | 😮 | 驚き |
| `thumbsup` | 👍 | 賛成 |
| `rocket` | 🚀 | 打ち上げ |

- リアクションはコメントとは別物。テーブルに保存せず、コメント一覧にも出さない。
  連打されるものなので、保存すると行が増え続け、一覧がリアクションで埋まる
- 投稿ページは押された回数を種類ごとに数え、1 秒ごとにまとめて送る (`{ counts: { clap: 3, heart: 1 } }`)。
  押していない 1 秒は何も送らない。無料の上限に収めるため (→ 2.5)
- 1 リクエストで送れるのは全種類の合計で 10 回まで。超えた分は投稿ページが捨てる
- サーバーは受け取ったら検証して、そのままアプリへ配信するだけ
- 配信するイベントに投稿者の情報は載せない (誰が押したかは画面に出さない)

採らなかった案: 「8888」「草」などの文字をコメントとして投稿するボタン。コメント一覧が埋まり、
コメントの投稿間隔の制限 (1 秒に 1 件) で連打できない。

## 5. 認証

### 5.1 投稿者: Google ログイン

Worker で OAuth 2.0 の認可コードフローを実装する (OpenID Connect)。

1. `GET /auth/google/start`: `state`、`nonce`、PKCE の `code_verifier` を作り、短命の cookie に入れて Google へリダイレクトする。scope は `openid email profile`
2. `GET /auth/google/callback`: `state` を照合し、`code` をトークンエンドポイントで交換する
3. 返ってきた ID トークンを検証する: 署名 (Google の JWKS)、`iss`、`aud`、`exp`、`nonce`、`email_verified === true`
4. Durable Object にユーザーを upsert する (初回の合計金額は 0)
5. セッション cookie を発行して `/` に戻す

ID トークンの検証には `jose` を使う (`createRemoteJWKSet` + `jwtVerify`)。足す依存はこの 1 つ。
JWKS の取得と署名検証を自前で書くより、検証漏れが起きにくい。セッションの署名にも同じものを使う。

本人にしかできない準備 (実装者は手順を README に書く):

- Google Cloud で OAuth クライアント (種類: ウェブアプリケーション) を作り、リダイレクト URI に
  `https://<本番ホスト>/auth/google/callback` と `http://localhost:5173/auth/google/callback` を登録する。
  ローカルの開発サーバーは `localhost:5173` で開く (conf-board の `vite.config.ts` は `127.0.0.1` に bind
  しているので、`host: "localhost"` に変える。登録した URI とオリジンが違うとログインできない)
- `GOOGLE_CLIENT_SECRET` などを Cloudflare の secret に入れる (→ 9)

採らなかった案:

- メール OTP: メール送信の仕組みと OTP の保存・試行回数制限が要る。Google ログインで足りる
- Cloudflare Access: 投稿ページごと Access の背後に置けるが、Zero Trust の設定がコードの外に出て、ローカルやテストで再現できない
- ドメイン制限 (`hd` クレームとメールアドレスのチェック): 投稿側からは読み取れず、設定と運用が増える。
  今後 OSS で公開する予定なので、特定の組織に閉じる条件は入れない

### 5.2 セッション

- 署名付き JWT (HS256、`SESSION_SECRET`) を cookie に入れる。中身は `sub`、`email`、`name`、`exp` (7 日)
- cookie: `__Host-session`、`HttpOnly`、`Secure`、`SameSite=Lax`、`Path=/`
- Worker が検証してから Durable Object を呼ぶ。呼び出しは Durable Object の RPC メソッドにし、
  検証済みのユーザー (`sub`、`email`、`name`) を引数で渡す (例: `stub.postComment(user, input)`)。
  conf-board のようにリクエストをそのまま `stub.fetch` で渡すのは WebSocket の接続だけにする。
  利用者が付けたヘッダーや本文からユーザー ID を読む経路を作らない
- 有効なセッションなのに `users` に行が無い場合 (テスト、データを消した後) は、Durable Object が投稿時に
  セッションの中身から行を作る (合計金額は 0)。ログイン時の upsert と同じ関数を使う
- 状態を変える API (`POST` / `PUT` / `DELETE`) は `Origin` ヘッダーが自分のオリジンと一致することを確かめる (CSRF 対策)
- `SESSION_SECRET` が無ければ起動時に落とす (`wrangler.jsonc` の `secrets.required`)

採らなかった案: セッションをテーブルに持つ。個別に失効できるが、今は失効させる操作が無い。

### 5.3 ホスト (アプリ): 共有トークン

最初の版は、conf-board の `ADMIN_TOKEN` と同じ方式にする。

- Worker の secret `HOST_TOKEN` と、アプリに入力したトークンを定数時間で比べる (conf-board の `timingSafeEqual`)
- アプリはトークンを `safeStorage` で暗号化して保存する (twin の `src/main/secrets.ts` と同じ)。renderer には渡さない
- ホスト用の API は `Authorization: Bearer <HOST_TOKEN>` を必須にする
- WebSocket は接続時にヘッダーを付けられないので、先にチケットを取る:
  1. `POST /api/host/ws-ticket` (Bearer 必須) → 30 秒で切れる署名付きチケット (JWT、`aud: "host-ws"`) を返す
  2. `GET /api/host/ws?ticket=<チケット>` で接続する。URL に載るのは短命のチケットだけで、トークン本体は載らない
- ホストの認証は `src/worker/host-auth.ts` の 1 つの関数だけを通す。後でここを差し替える (→ 10.2)

conf-board と違い、WebSocket とコメント一覧を公開しない。投稿者のメールアドレスと名前が載るため。

## 6. API

エラーは `{ "error": "<利用者向けの文>" }` と HTTP ステータスで返す。内部の詳細は `console.error` に出す (observability を有効にする)。

`wrangler.jsonc` の `run_worker_first` は `["/api/*", "/auth/*"]` にする。
conf-board は `/api/*` だけなので、そのまま写すと `/auth/*` が静的ファイル扱いになり 404 になる。

### 6.1 投稿者向け (`/api/*` はセッション cookie 必須で、無ければ 401。`/auth/*` は不要)

| メソッド | パス | 入力 | 出力 |
| --- | --- | --- | --- |
| GET | `/auth/google/start` | - | Google へリダイレクト |
| GET | `/auth/google/callback` | `code`, `state` | cookie を付けて `/` へリダイレクト |
| POST | `/auth/logout` | - | cookie を消して 204 |
| GET | `/api/me` | - | `{ user: { name, email, superchatTotal } }` |
| POST | `/api/comments` | `{ body, direction, superchatAmount?, flowSpeed?, clientId }` | 201 `{ comment, superchatTotal }` |
| POST | `/api/reactions` | `{ counts }` (種類 → 回数) | 204 |

`POST /api/reactions` の失敗: 400 (検証)、401 (未ログイン)、429 (間隔)。

`POST /api/comments` の失敗: 400 (検証)、401 (未ログイン)、429 (投稿間隔)。

### 6.2 ホスト向け (`Authorization: Bearer` 必須。無ければ 401)

| メソッド | パス | 入力 | 出力 |
| --- | --- | --- | --- |
| POST | `/api/host/ws-ticket` | - | `{ ticket }` |
| GET | `/api/host/ws?ticket=` | (Bearer ではなくチケットで認証) | WebSocket |
| DELETE | `/api/host/comments/:id` | - | 204 |

### 6.3 WebSocket のイベント (サーバー → アプリ)

```ts
type Comment = {
  id: string;
  body: string;
  direction: Direction;
  superchatAmount: SuperchatAmount | null;
  flowSpeed: FlowSpeed;
  seq: number;
  createdAt: number;
  user: { id: string; name: string; email: string };
};
type User = { id: string; name: string; email: string; superchatTotal: number };

type ServerEvent =
  | { type: "snapshot"; comments: Comment[]; users: User[] }  // 接続直後に 1 回
  | { type: "comment"; comment: Comment }                     // 新しい投稿
  | { type: "reaction"; counts: Partial<Record<ReactionId, number>> }  // 1 人の 1 秒ぶん
  | { type: "delete"; id: string }
  | { type: "user"; user: User };                             // 新規ユーザー、合計金額の変化
```

- `snapshot` は一覧を埋めるためだけに使う。画面に流すのは `comment` だけ。
  再接続のたびに過去のコメントが全部流れ直すのを防ぐ
- アプリ側は受け取ったイベントを valibot で検証する。検証に落ちたイベントは捨てて `console.error` に出す
- クライアントからサーバーへのメッセージは無い
- Hibernatable WebSocket を使い、配信は毎回 `ctx.getWebSockets()` を走査する (conf-board と同じ)

## 7. 投稿ページ

1 画面。フレームワークは使わない (conf-board と同じ)。`apps/server/src/web/` に機能ごとのモジュールで置く (→ 3)。

- 未ログイン: 「Google でログイン」ボタンだけ
- ログイン済み: 上から順に、上部のバー、設定のカード、投稿のカード、リアクションのバーを置く
  - 上部のバー: ブランド表示、ユーザー名、ログアウト
  - 設定のカード (上): 折り畳めるカード (`details`)。見出しは「流れの設定」で、閉じていても今の向きと速度を右に出す。開くと向きと速度をチップ状のボタンで並べ、「向きと速度は次回も引き継がれます」の説明を付ける
    - 向き (8 種類。既定は `rtl`)。矢印のアイコンで示し、方角の名前は画面に出さない (4.2)。選んだ値は `localStorage` (`gaya:direction`) に保存し、次回も引き継ぐ
    - 速度 (🐢 亀 9 秒 / 🐇 うさぎ 6 秒 / 🐆 豹 4 秒。既定は `normal`)。
      選んだ値は `localStorage` (`gaya:flowSpeed`) に保存し、次の投稿から効く
    - 壊れた値が入っていても既定に落とす。ログアウトしても設定は残してよい
  - 投稿のカード (下): 本文の入力欄 (24px、「あと ◯ 文字」の残りを表示し、20 文字以下で色を変える)、
    流れ方のプレビュー、スパチャ、自分の合計金額、エラー、送信ボタンをまとめる。
    先頭に見出し「コメントを送る」を出し、フォームの名前として `aria-labelledby` で結ぶ。縦を取らないよう小さめにし、設定を閉じた状態で 390 × 844 のとき、カード全体がリアクションのバーの上に収まる
    - プレビュー: 入力欄の下の帯に、今の向き・速度で文字が繰り返し流れる。入力中はその 1 行目を流し (止まってから 0.3 秒後に流し直す)、
      スパチャの金額を選ぶとその色になる。向きごとの形 (まっすぐ・ジグザグ・カーブ) とその波は `@gaya/shared` の `flowShape.ts` を、オーバーレイと同じものを使う。点列の計算は `flowPath.ts`
    - スパチャは「なし」と 5 段階の金額を色付きのチップで選ぶ。選ぶと入力欄の枠も同じ色になる
    - 送信ボタンは、本文が空白だけのとき、上限を超えたとき、送信中のときは押せない。Cmd/Ctrl + Enter でも送れる (IME の変換中は除く)
    - 成功したら、送った文字が入力欄から選んだ向きへ飛んでいく (`flyOff`)。本文を空にし、スパチャを「なし」に戻し、合計金額を更新し、ボタンを 1.4 秒だけ「送信しました」にする。向きと速度は選んだまま残す
    - 失敗したらカードを小さく揺らし、エラーを出す
  - リアクションのボタン 7 つ (4.5 の絵文字)。画面の下に常に並べ、連打できる。送信は 1 秒ごとにまとめる (→ 4.5)。
    押した絵文字がボタンから小さく浮き上がって、送れたことが分かるようにする。入力欄の本文には触らない。
    1 秒の合計が 10 回に達した後に押した分は送らずに捨て、「連打しすぎです。少し待ってね」を 0.9 秒出す
- エラー: サーバーが `{ error }` を返したときはその文をそのまま出す。応答が読めない、想定の形でない、通信できないときは「送信に失敗しました。もう一度お試しください」を出し、詳細は `console.error` に残す
- サーバーの応答は `@gaya/shared` のスキーマ (`apiErrorResponseSchema`、`createCommentResponseSchema` など) で境界で検証する
- 動きを減らす設定 (`prefers-reduced-motion`) のときは、飛ばす演出、揺れ、プレビューの動きを止める
- スマホで使う前提の幅にする

## 8. デスクトップアプリ

### 8.1 プロセスの分担

- main: ホストトークンの保存、WebSocket 接続、ホスト向け API の呼び出し。受け取ったイベントを 2 つの窓へ IPC で配る
- renderer (オーバーレイ窓、操作窓): 表示だけ。トークンにも Node の API にも触れない

接続を main に置く理由: トークンを renderer に渡さずに済み、接続が 1 本で済む。

全ての窓で `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true` (twin と同じ)。
preload が公開する API は、イベントの購読、コメントの削除、接続設定の保存、オーバーレイの表示切り替えだけ。
コメントの速度は投稿ページの設定をコメントが持つため、アプリ側で共有しない (→ 7、8.2)。
Fuses の設定は twin の `forge.config.mts` を写す。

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

### 8.3 操作窓

通常の窓。

- 接続設定: サーバーの URL とホストトークンの入力。接続状態 (接続中 / 切断 / 認証エラー) を表示
- コメント一覧: 新しい順。本文、投稿者の名前とメール、向き、スパチャの金額 (その色で表示)、時刻。各行に削除ボタン
- ユーザー一覧: 名前、メール、スパチャの合計金額。合計金額の多い順
- オーバーレイの表示 / 非表示の切り替え
- 速度の設定は操作窓には置かない。投稿ページで選んだ値をコメントごとに使う (→ 7、8.2)

### 8.4 再接続

切れたら 1 秒から始めて最大 30 秒まで間隔を倍にしながら再接続する。再接続のたびにチケットを取り直す。
401 が返ったら再接続をやめ、操作窓に「トークンが違います」と出す。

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

**ゲージ**

- 直近 5 秒間の回数が 3 回以上の種類は、画面の右下に「👏 ×7」と、10 回までの進み具合を出す。
  種類ごとに 1 行を持ち続け、バーの幅を動かして伸ばす。8 割 (8 回) 以上の行は脈打ち、出入りでは滑り込みと薄れを付ける。背景は濃い地にして、明るいスライドの上でも読めるようにする
- あと少しで演出が出ると分かると、押す人が増える。コンボを成立させるための仕掛け
- 5 秒間で 3 回を下回ったら消す

**全部盛り**

- 30 秒以内に 4 種類以上のコンボが成立したら、7 種類の演出を同時に出して「大盛り上がり！」と中央に 3 秒表示する (中央の文字は少し傾きながら勢いよく出る。同時に別の文字が出ているときは縦にずらして置く。3 つを超えると重なる。→ 8.7)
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

サーバーとテーブルは変えない。しきい値は `packages/shared/src/constants.ts` に置く。

1. **高額スパチャ**
   - 5,000 円以上のスパチャは、流すのに加えて、画面上部の中央に投稿者の名前・金額・本文を 5 秒間表示する。
     金額を最も大きく出し、左の太い縁をそのスパチャの色にする。後ろを流れる文字が透けないよう背景はほぼ不透明の濃い色にし、コメントより手前に置く。
     本文は最大幅で折り返して 3 行までにする。上から落ちて少し行き過ぎて止まり、終わりは薄れながら上へ抜ける (動きを減らす設定のときは薄れるだけ)
   - 10,000 円は、さらに 8.5 の紙吹雪を出す (同じ実装を使う)
   - 上部の表示は同時に 1 件。重なったら順番に出す
2. **合計金額の節目のお祝い**
   - 全員のスパチャの合計が 10,000 円を超えるごとに、「合計 ◯◯ 円 突破」を画面中央に 3 秒表示し、8.5 のクラッカーを出す
   - 合計はアプリが `snapshot` と `user` イベントの `superchatTotal` を足して求める
   - 祝うのは `user` イベントで節目をまたいだときだけ。`snapshot` (起動時、再接続時) では祝わない。
     再接続のたびに同じお祝いが出るのを防ぐ
   - 節目をまたいだかどうかの判定は純粋関数にしてテストする (入力: 前の合計、新しい合計、刻み。出力: 超えた節目)

演出の文字は `textContent` で入れる。

### 8.7 弾幕と盛り上がり (オーバーレイ窓)

サーバー・API・テーブルは変えない。表示側だけの演出で、しきい値は `packages/shared/src/constants.ts` に置く。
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

中央の大きな文字 (「大盛り上がり！」「合計 ◯◯ 円 突破」「FEVER!!」「弾幕！」) は共通の処理で出す。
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

| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | secret | OAuth クライアント ID。秘密ではないが、デプロイ先ごとの値をリポジトリに書かないため secret に置く |
| `GOOGLE_CLIENT_SECRET` | secret | OAuth クライアントシークレット |
| `SESSION_SECRET` | secret | セッションとチケットの署名鍵 (32 バイト以上の乱数) |
| `HOST_TOKEN` | secret | アプリ用の共有トークン (長い乱数) |

- secret は `wrangler.jsonc` の `secrets.required` に並べ、無ければ起動しないようにする
- ローカルは `.dev.vars` (`.dev.vars.example` をコミットし、`.dev.vars` は `.gitignore`)
- 本番の値は gitignore 済みの `apps/server/.prod.vars` に置き、デプロイのときに `wrangler deploy --secrets-file` で Cloudflare へ直接送る。GitHub には置かない
- デプロイは手元の端末から `pnpm run deploy` で行う (本人の指示)。CI からは行わない。手順は README の「Cloudflare にデプロイする」
- 採らなかった案: 手動実行の GitHub Actions でデプロイする (conf-board と同じ形)。secret を GitHub に登録する必要があり、OSS として他の人が自分のアカウントへ出すときにも同じ設定を求めることになる
- 公開先は `workers.dev`。有料の機能 (Rate Limiting、Logpush、独自ドメインなど) は使わない (→ 2.5)

## 10. 実装の順番

各フェーズの終わりに `pnpm check` (oxlint + oxfmt --check + tsc --noEmit + vitest run) が通ること。
挙動を足すフェーズは、先に失敗するテストを書いてから実装する。

### 10.1 最初の版

| # | 内容 | 受け入れ条件 |
| --- | --- | --- |
| 1 | workspace、lint、整形、型、CI の土台 | `pnpm check` が通る。CI が PR と main への push で動く |
| 2 | セッション cookie の発行と検証 (`session.ts`)、Durable Object: テーブル、コメント投稿、ホストの認証、チケット、WebSocket 配信、削除 | Worker のテストで確かめる: 投稿すると接続中の WebSocket に `comment` が届く / 同じ `clientId` の再送で二重に保存されない / トークン無しのホスト API とチケット無しの WebSocket が 401 / 期限切れのチケットが 401 / 向きの不正値が 400。テストはセッション cookie をテスト用の関数で発行し、Google を呼ばない |
| 3 | スパチャ: 金額、色、合計金額 | テスト: スパチャを投げると合計が金額ぶん増え、`user` が配信される / 一覧にない金額が 400 / 同じ `clientId` の再送で合計が増えない / 削除しても合計が減らない |
| 4 | Google ログインと投稿ページ | テスト: `state` 不一致、`nonce` 不一致、`email_verified` が false をそれぞれ拒否 / cookie 無しの `/api/comments` が 401 / `Origin` が違う POST を拒否。実機: `pnpm dev` でログインして投稿できる (本文は 140 文字まで。向き・速度・スパチャはチップで選び、向きと速度は次回も引き継ぐ)。`http://localhost:5173` で `__Host-session` (Secure 付き) が実際に保存されることをブラウザで確かめる。保存されないブラウザがあれば、cookie の名前と属性を決め直す |
| 5 | アプリ: 接続、操作窓 (コメント一覧、ユーザー一覧、削除) | 実機: 投稿が一覧に出る。スパチャで合計金額が増える。削除が反映される。サーバーを止めて起動し直すと再接続する |
| 6 | アプリ: オーバーレイ窓と 8 方向、投稿ページでの速度設定 | `flow.ts` のテスト: 8 方向それぞれで、開始位置と終了位置がどちらも画面の外にあり、途中で画面を通る。Worker のテスト: 投稿した速度が 201 と WebSocket の `comment`、`snapshot` に出る / 一覧外の速度が 400 / 同じ `clientId` の再送では保存済みの速度が返る。投稿入力とコメントのスキーマテスト: `slow/normal/fast` だけを受け付け、省略時は `normal`。実機: 8.2 の確認項目と、投稿ページで選んだ速度がブラウザに保存され、次の投稿からその速度で流れること |

上の表に続けて、次のフェーズも最初の版に含める。

| # | 内容 | 受け入れ条件 |
| --- | --- | --- |
| 7 | リアクション: API、配信、投稿ページの 7 つのボタン、絵文字が浮く表示 | Worker のテスト: 送ると接続中の WebSocket に `reaction` が届く / 一覧にない種類が 400 / 合計 11 回以上が 400 / 1 秒以内の 2 リクエスト目が 429 / テーブルに行が増えない。実機: ボタンを連打すると絵文字が画面の下から浮く |
| 8 | コンボ: 判定、7 種類の演出、ゲージ、全部盛り | `combo.ts` のテスト: 5 秒間に 10 回で演出が 1 回出る / 9 回では出ない / 5 秒より前の分は数えない / 演出後 10 秒は同じ種類が出ない / 種類ごとに別々に数える / 3 回からゲージが出る / 30 秒以内に 4 種類で全部盛りが出て、60 秒は出直さない。実機: 7 種類それぞれの演出が出る |
| 9 | スパチャの演出 (8.6) | テスト: 節目の判定 (またいだときだけ返す、一度に複数またいだら一番上の節目を返す、`snapshot` では祝わない)。実機: 5,000 円で上部に表示、10,000 円で紙吹雪 / 合計が 10,000 円を超えた瞬間に表示が出て、アプリを再起動しても出直さない |

### 10.2 後で足すもの (最初の版では作らない)

**A. アプリとバックエンドの間を固くする**

共有トークンをやめ、アプリも Google ログインで入る。

1. アプリが `127.0.0.1` の空きポートで待ち受け、既定のブラウザで `/auth/app/start?port=&code_challenge=` を開く
2. Web 側の Google ログインを通り、ホストとして許可されたメールアドレスか確かめる
3. 一度きりのコードを付けて `http://127.0.0.1:<port>/callback` に戻す
4. アプリがコードと `code_verifier` を `/auth/app/token` に送り、期限付きのアプリ用トークンを受け取って `safeStorage` に保存する
5. 発行したトークンは端末ごとにテーブルに持ち、失効できるようにする

- アプリ内の埋め込みブラウザではなく既定のブラウザを使う (Google はデスクトップアプリに、システムのブラウザと loopback へのリダイレクトと PKCE を求めている)
- 変更は `src/worker/host-auth.ts` と `apps/desktop/src/main/secrets.ts` に閉じる。API のパスとイベントは変えない
- 共有トークンは残さず、コードごと消す

## 11. 本人に確認して決まったこと

1. 部屋は 1 つだけ → 1 章
2. スパチャに回数・残高・チャージの制限をかけない。ユーザーごとの合計金額だけを残す → 4.3
3. 向きは投稿者がコメントごとに選ぶ → 4.2

4. 盛り上げる機能を入れる。Meet のようなリアクションを付け、一定数集まったらリアクションごとの演出 (拍手ならクラッカー) を出す → 4.5、8.5、8.6
5. 全体を無料で運用する → 2.5

金額の 5 段階と色の対応 (4.3 の表)、リアクションの種類と演出の中身、しきい値 (8.5、8.6) は設計側で決めた値。変えるときは `packages/shared/src/` の `superchat.ts`、`reactions.ts`、`constants.ts` だけを直す。

## 12. 調べた資料

- Electron のクリック透過: <https://electronjs.org/docs/latest/tutorial/custom-window-interactions>
- Workers での JWT 検証 (`jose`): <https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/>
- `createRemoteJWKSet`: <https://github.com/panva/jose/blob/main/docs/functions/jwks_remote.createRemoteJWKSet.md>
- デスクトップアプリの Google OAuth: <https://developers.google.com/accounts/docs/OAuth2InstalledApp>
- Durable Objects の料金と無料枠: <https://developers.cloudflare.com/durable-objects/platform/pricing/>
- loopback リダイレクトの扱い: <https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration>
