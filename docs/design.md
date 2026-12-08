# nico-dou 設計書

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
6. 盛り上げる演出 3 つ: ワンタップのリアクション、高額スパチャの演出、合計金額の節目のお祝い (→ 8.5)

やらないこと (頼まれていないので作らない):

- 課金、決済、チャージ、スパチャの回数や残高の制限
- 部屋の切り替え、複数イベントの同時開催
- 表示するディスプレイの選択 (プライマリディスプレイ固定)
- 投稿ページでのコメント一覧表示 (一覧はアプリだけで見る)
- NG ワード、通報、BAN
- Windows / Linux 対応、アプリの署名・公証・自動更新
- メール OTP ログイン (Google ログインが実現できるので不要。→ 5.1)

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
  src/superchat.ts        スパチャの金額と色の定義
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
  src/web/main.ts         投稿ページ
apps/desktop/             twin と同じ形
  forge.config.mts
  vite.*.config.mts
  src/main.ts
  src/main/windows.ts     オーバーレイ窓と操作窓の生成
  src/main/connection.ts  WebSocket 接続と再接続
  src/main/secrets.ts     ホストトークンの保存 (safeStorage)
  src/preload.ts
  src/overlay/            オーバーレイ窓の renderer
  src/overlay/flow.ts     向き → 開始位置と終了位置の計算 (純粋関数、テスト対象)
  src/control/            操作窓の renderer
```

既存実装に合わせる点:

- パッケージマネージャ、lint、整形、テスト: pnpm、oxlint、oxfmt、vitest。設定は conf-board の `.oxlintrc.json` / `.oxfmtrc.json` / `tsconfig.json` を写す
- Worker のテスト: `@cloudflare/vitest-pool-workers`
- 検証: valibot
- 依存の版: conf-board と twin の `package.json` に揃え、導入時に最新の安定版を確かめる。`compatibility_date` は実装日にする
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
  seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- seq の採番
```

セッションはテーブルに持たない (→ 5.2)。

### 4.2 向き

`packages/shared/src/directions.ts` に 8 種類を定義する。サーバーはこの一覧にない値を 400 で拒否する。

| 値 | 動き |
| --- | --- |
| `rtl` | 右 → 左 (既定) |
| `ltr` | 左 → 右 |
| `ttb` | 上 → 下 |
| `btt` | 下 → 上 |
| `tl-br` | 左上 → 右下 |
| `tr-bl` | 右上 → 左下 |
| `bl-tr` | 左下 → 右上 |
| `br-tl` | 右下 → 左上 |

向きは投稿者がコメントごとに選ぶ。文字は向きによらず横書きのまま、移動の向きだけが変わる。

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

- 通常のコメントは白文字に黒の縁取り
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
| コメント本文 | 1〜80 文字 (コードポイント単位。conf-board の `codePointLength` と同じ数え方) |
| リクエスト本文 | 4096 バイト |
| 投稿間隔 | 同じユーザーは 1 秒に 1 件まで。超えたら 429 |
| snapshot に入れるコメント | 新しい順に 200 件 |
| 流れる時間 | 6 秒 |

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
| POST | `/api/comments` | `{ body, direction, superchatAmount?, clientId }` | 201 `{ comment, superchatTotal }` |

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
  seq: number;
  createdAt: number;
  user: { id: string; name: string; email: string };
};
type User = { id: string; name: string; email: string; superchatTotal: number };

type ServerEvent =
  | { type: "snapshot"; comments: Comment[]; users: User[] }  // 接続直後に 1 回
  | { type: "comment"; comment: Comment }                     // 新しい投稿
  | { type: "delete"; id: string }
  | { type: "user"; user: User };                             // 新規ユーザー、合計金額の変化
```

- `snapshot` は一覧を埋めるためだけに使う。画面に流すのは `comment` だけ。
  再接続のたびに過去のコメントが全部流れ直すのを防ぐ
- アプリ側は受け取ったイベントを valibot で検証する。検証に落ちたイベントは捨てて `console.error` に出す
- クライアントからサーバーへのメッセージは無い
- Hibernatable WebSocket を使い、配信は毎回 `ctx.getWebSockets()` を走査する (conf-board と同じ)

## 7. 投稿ページ

1 画面。フレームワークは使わない (conf-board と同じ)。

- 未ログイン: 「Google でログイン」ボタンだけ
- ログイン済み:
  - 本文の入力欄 (残り文字数を表示)
  - 向きの選択 (8 種類。既定は `rtl`)
  - スパチャの選択 (「なし」と 5 段階の金額。それぞれの色で表示する)。自分の合計金額を表示する
  - 送信ボタン。送信後は本文を空にし、スパチャを「なし」に戻す。向きは選んだまま残す
  - リアクションのボタン 3 つ: 「8888」(拍手)、「草」、「おおー」。押すとその文字が通常のコメントとして即座に投稿される。
    向きは選択中のもの、スパチャは付けない。入力欄の本文には触らない
  - ログアウト
- エラーはサーバーが返した文をそのまま出す
- スマホで使う前提の幅にする

## 8. デスクトップアプリ

### 8.1 プロセスの分担

- main: ホストトークンの保存、WebSocket 接続、ホスト向け API の呼び出し。受け取ったイベントを 2 つの窓へ IPC で配る
- renderer (オーバーレイ窓、操作窓): 表示だけ。トークンにも Node の API にも触れない

接続を main に置く理由: トークンを renderer に渡さずに済み、接続が 1 本で済む。

全ての窓で `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true` (twin と同じ)。
preload が公開する API は、イベントの購読、コメントの削除、接続設定の保存、オーバーレイの表示切り替えだけ。
Fuses の設定は twin の `forge.config.mts` を写す。

### 8.2 オーバーレイ窓

- プライマリディスプレイの全体を覆う。`transparent: true`、`frame: false`、`hasShadow: false`、`focusable: false`、`resizable: false`
- `win.setIgnoreMouseEvents(true)` でクリックを下の窓に通す
- `win.setAlwaysOnTop(true, "screen-saver")` と
  `win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` で、全画面表示のアプリやスライドの上にも出す
- コメントは DOM 要素で描く。本文は必ず `textContent` で入れる (`innerHTML` を使わない)。投稿された文字列は外部入力
- 移動は Web Animations API の `transform`。終わったら要素を消す
- 同時に画面にあるコメントは 100 件まで。超えた分は流さない (一覧には出る)

向きごとの位置は `src/overlay/flow.ts` の純粋関数で計算する:
入力は向き、画面の幅と高さ、文字の幅と高さ、レーン番号。出力は開始位置と終了位置。

- 横 (`rtl` / `ltr`): 画面を行のレーンに分け、最後に使ってから一番時間がたったレーンに置く
- 縦 (`ttb` / `btt`): 同じことを列のレーンで行う
- 斜め 4 種: 入ってくる側の 2 辺の上から開始位置を選び、対角の向きへ画面の外まで動かす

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

### 8.4 再接続

切れたら 1 秒から始めて最大 30 秒まで間隔を倍にしながら再接続する。再接続のたびにチケットを取り直す。
401 が返ったら再接続をやめ、操作窓に「トークンが違います」と出す。

### 8.5 盛り上げる演出

3 つとも、既にある API とイベントだけで作る。サーバーとテーブルは変えない。
しきい値や文言は `packages/shared/src/constants.ts` に置く。

1. **ワンタップのリアクション** (投稿ページ → 7 章)
   - 文字を打たなくても参加できるようにして、流れる量を増やす
   - 普通のコメントとして保存・配信する。投稿間隔の制限 (1 秒に 1 件) もそのまま効く
2. **高額スパチャの演出** (オーバーレイ窓)
   - 5,000 円以上のスパチャは、流すのに加えて、画面上部の中央に投稿者の名前・金額・本文を 5 秒間表示する
   - 10,000 円は、さらに紙吹雪を画面全体に降らせる (conf-board の `src/display/confetti.ts` が参考になる)
   - 上部の表示は同時に 1 件。重なったら順番に出す
3. **合計金額の節目のお祝い** (オーバーレイ窓)
   - 全員のスパチャの合計が 10,000 円を超えるごとに、「合計 ◯◯ 円 突破」を画面中央に 3 秒表示する
   - 合計はアプリが `snapshot` と `user` イベントの `superchatTotal` を足して求める
   - 祝うのは `user` イベントで節目をまたいだときだけ。`snapshot` (起動時、再接続時) では祝わない。
     再接続のたびに同じお祝いが出るのを防ぐ
   - 節目をまたいだかどうかの判定は純粋関数にしてテストする (入力: 前の合計、新しい合計、刻み。出力: 超えた節目)

演出の文字も `textContent` で入れる。クリック透過は演出中も変えない。

採らなかった案:

- 同じコメントが集中したら巨大化する (弾幕): 判定の時間窓と文面の正規化が要り、調整に時間がかかる
- スパチャのランキングを画面に出す: 金額を競わせる向きになり、合計のお祝いと役割が重なる。順位は操作窓のユーザー一覧で見られる
- コメントの勢いで流れる速さを変える: 読みにくくなる

## 9. 設定と secret

| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | var | OAuth クライアント ID |
| `GOOGLE_CLIENT_SECRET` | secret | OAuth クライアントシークレット |
| `SESSION_SECRET` | secret | セッションとチケットの署名鍵 (32 バイト以上の乱数) |
| `HOST_TOKEN` | secret | アプリ用の共有トークン (長い乱数) |

- secret は `wrangler.jsonc` の `secrets.required` に並べ、無ければ起動しないようにする
- ローカルは `.dev.vars` (`.dev.vars.example` をコミットし、`.dev.vars` は `.gitignore`)
- デプロイは conf-board と同じく手動実行の GitHub Actions にする。頼まれるまで本番には出さない

## 10. 実装の順番

各フェーズの終わりに `pnpm check` (oxlint + oxfmt --check + tsc --noEmit + vitest run) が通ること。
挙動を足すフェーズは、先に失敗するテストを書いてから実装する。

### 10.1 最初の版

| # | 内容 | 受け入れ条件 |
| --- | --- | --- |
| 1 | workspace、lint、整形、型、CI の土台 | `pnpm check` が通る。CI が PR と main への push で動く |
| 2 | セッション cookie の発行と検証 (`session.ts`)、Durable Object: テーブル、コメント投稿、ホストの認証、チケット、WebSocket 配信、削除 | Worker のテストで確かめる: 投稿すると接続中の WebSocket に `comment` が届く / 同じ `clientId` の再送で二重に保存されない / トークン無しのホスト API とチケット無しの WebSocket が 401 / 期限切れのチケットが 401 / 向きの不正値が 400。テストはセッション cookie をテスト用の関数で発行し、Google を呼ばない |
| 3 | スパチャ: 金額、色、合計金額 | テスト: スパチャを投げると合計が金額ぶん増え、`user` が配信される / 一覧にない金額が 400 / 同じ `clientId` の再送で合計が増えない / 削除しても合計が減らない |
| 4 | Google ログインと投稿ページ | テスト: `state` 不一致、`nonce` 不一致、`email_verified` が false をそれぞれ拒否 / cookie 無しの `/api/comments` が 401 / `Origin` が違う POST を拒否。実機: `pnpm dev` でログインして投稿できる。`http://localhost:5173` で `__Host-session` (Secure 付き) が実際に保存されることをブラウザで確かめる。保存されないブラウザがあれば、cookie の名前と属性を決め直す |
| 5 | アプリ: 接続、操作窓 (コメント一覧、ユーザー一覧、削除) | 実機: 投稿が一覧に出る。スパチャで合計金額が増える。削除が反映される。サーバーを止めて起動し直すと再接続する |
| 6 | アプリ: オーバーレイ窓と 8 方向 | `flow.ts` のテスト: 8 方向それぞれで、開始位置と終了位置がどちらも画面の外にあり、途中で画面を通る。実機: 8.2 の確認項目 |

上の表に続けて、次のフェーズも最初の版に含める。

| # | 内容 | 受け入れ条件 |
| --- | --- | --- |
| 7 | 盛り上げる演出 3 つ (8.5) | テスト: 節目の判定 (またいだときだけ返す、一度に複数またいだら一番上の節目を返す、`snapshot` では祝わない)。実機: リアクションのボタンで即座に流れる / 5,000 円で上部に表示、10,000 円で紙吹雪 / 合計が 10,000 円を超えた瞬間に表示が出て、アプリを再起動しても出直さない |

### 10.2 後で足すもの (最初の版では作らない)

**A. ログインを `@miive.jp` に限る**

- `/auth/google/callback` の ID トークン検証に条件を足す: `hd` クレームが `miive.jp`、`email_verified` が true、
  `email` が `@miive.jp` で終わること。Google の文書は、組織で絞るときは `hd` を必ず確かめること、
  メールアドレスのドメインだけでは Workspace の利用者だと判定できないこと、`hd` が無いアカウントは
  組織に属していないことを明記している (<https://developers.google.com/identity/openid-connect/openid-connect>)
- 認可リクエストにも `hd=miive.jp` を付ける (アカウント選択を絞る表示上の指定。検証の代わりにはならない)
- ドメインは var `ALLOWED_HD` に出す
- 変更は `src/worker/auth.ts` の 1 か所で済む。最初の版でここに検証をまとめておく

**B. アプリとバックエンドの間を固くする**

共有トークンをやめ、アプリも Google ログインで入る。

1. アプリが `127.0.0.1` の空きポートで待ち受け、既定のブラウザで `/auth/app/start?port=&code_challenge=` を開く
2. Web 側の Google ログイン (A の制限込み) を通り、ホストとして許可されたメールアドレスか確かめる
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

4. 盛り上げる機能を入れる。中身は設計側で 3 つ選んだ → 8.5

金額の 5 段階と色の対応 (4.3 の表)、演出のしきい値 (8.5) は設計側で決めた値。変えるときは `packages/shared/src/superchat.ts` と `constants.ts` だけを直す。

## 12. 調べた資料

- Electron のクリック透過: <https://electronjs.org/docs/latest/tutorial/custom-window-interactions>
- Workers での JWT 検証 (`jose`): <https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/>
- `createRemoteJWKSet`: <https://github.com/panva/jose/blob/main/docs/functions/jwks_remote.createRemoteJWKSet.md>
- デスクトップアプリの Google OAuth: <https://developers.google.com/accounts/docs/OAuth2InstalledApp>
- loopback リダイレクトの扱い: <https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration>
