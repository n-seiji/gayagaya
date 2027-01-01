import type {
  Comment,
  QuizChoice,
  ReactionCounts,
  RoomAccess,
  ServerConfig,
} from "@gayagaya/shared";

/** renderer に見せてよいルームの情報。ホストの鍵は含めない。 */
export type RoomSession = Readonly<{
  roomId: string;
  joinUrl: string;
  expiresAt: number;
  access: RoomAccess;
}>;

/** ルームを作るときに操作窓から送る指定。main が検証し直す。 */
export type CreateRoomOptions = Readonly<{
  access: RoomAccess;
  allowedDomains?: readonly string[];
}>;

/** エラー状態の原因。操作窓がボタンの出し分けに使う。 */
export type RoomErrorReason = "config" | "create" | "storage" | "unauthorized";

/** ルームの状態。main が持つ状態機械の状態そのままを操作窓に見せる。 */
export type RoomState = Readonly<
  // 起動して、保存されたルームがあるかをまだ読み終えていない。
  | { kind: "loading" }
  | { kind: "no-room" }
  | { kind: "creating" }
  // ルームを手放している最中 (保存した鍵を消し終えるまで)。
  | { kind: "ending"; room: RoomSession }
  | { kind: "connecting" | "connected" | "disconnected"; room: RoomSession }
  | { kind: "expired"; room: RoomSession }
  | { kind: "error"; reason: RoomErrorReason; message: string; room: RoomSession | null }
>;

/** 操作窓から送る出題。main が検証し直す。 */
export type QuizStartInput = Readonly<{
  question: string;
  /** A から順に 2〜4 つ。この数が出題の選択肢の数になる。 */
  choices: readonly string[];
  correct: QuizChoice;
  /** 出題から締め切りまでの秒数 (整数、5〜60)。 */
  seconds: number;
}>;

/** 発表者が前もって用意した問題。この Mac の中だけに置き、サーバーへは出題のたびに ID と制限時間しか送らない。 */
export type PreparedQuiz = Readonly<{
  /** 一覧の中での目印。出題ごとに作り直す通信用の出題 ID とは別のもの (同じ問題を 2 回出しても答えが混ざらない)。 */
  id: string;
  question: string;
  /** A から順に 2〜4 つ。この数が出題の選択肢の数になる。 */
  choices: readonly string[];
  correct: QuizChoice;
  /** 出題から締め切りまでの秒数 (整数、5〜60)。 */
  seconds: number;
}>;

/** 問題を保存するときに操作窓から送る値。`id` があれば上書き、無ければ新しく足す。main が検証し直す。 */
export type SaveQuizInput = Readonly<QuizStartInput & { id?: string }>;

/** 出題を始められなかった理由は、操作窓にそのまま出せる文で返す。 */
export type QuizStartResult = Readonly<{ ok: true } | { ok: false; message: string }>;

/**
 * 出題の結果。`message` が null の失敗は、知らせるものが無い失敗 (出題を送ったあとにルームを離れて、待ちが捨てられたとき。
 * 失敗を次のルームの操作窓に残さない)。
 */
export type QuizOpenResult = Readonly<{ ok: true } | { ok: false; message: string | null }>;

/**
 * クイズの状態機械 (idle → open → revealed → ranking → idle)。操作窓がボタンの出し分けに使う。
 * 正解はここに入れない (締め切りまで、操作窓の入力欄の外へ出さない)。
 */
export type QuizState = Readonly<
  | { kind: "idle" }
  // `quiz-open` を送って、サーバーの受理を待っている。画面 (オーバーレイ) はまだ変えていない。受理で `open` へ、失敗でいま出ている画面の状態へ戻る。
  | { kind: "opening" }
  // `closesAt` は、この Mac の時計での締め切り (ミリ秒)。`durationMs` は出題の制限時間の全体 (時間の帯の満タンの長さ)。
  | { kind: "open"; closesAt: number; durationMs: number; answerCount: number }
  | { kind: "revealed" }
  | { kind: "ranking" }
>;

/** 順位表の 1 行。`score` は、クイズなら正解数、金額ランキングなら合計金額。 */
export type RankingEntry = Readonly<{ rank: number; name: string; score: number }>;

/**
 * 答えた 1 人ぶんの観客。`key` は出題の中で人ごとに決まる番号 (答えた順で、選び直しても変わらない) で、名前も ID も持たない。
 * オーバーレイは、番号で同じ人の観客を追い、選択肢が変わったらその枠へ動かす。
 */
export type QuizCrowdMember = Readonly<{ key: number; choice: QuizChoice }>;

/** オーバーレイに出すクイズの画面。`null` は何も出さない。 */
export type QuizView = Readonly<
  | {
      phase: "open";
      question: string;
      choices: readonly string[];
      closesAt: number;
      crowd: readonly QuizCrowdMember[];
      /** つながっているのにまだ答えていない人の数 (匿名)。 */
      notAnswered: number;
    }
  | {
      phase: "revealed";
      question: string;
      choices: readonly string[];
      correct: QuizChoice;
      /** 選択肢ごとの人数は、ここから数える。 */
      crowd: readonly QuizCrowdMember[];
      /** 締め切りの時点で、答えていなかった人の数。 */
      notAnswered: number;
      /** 正解した人の名前。答えが速い順で、表示する数に切ってある。 */
      winners: readonly string[];
      /** 表示しきれなかった正解者の数。 */
      moreWinners: number;
    }
  | { phase: "ranking"; scope: "final" | "superchat"; entries: readonly RankingEntry[] }
>;

/** main から操作窓へ送るイベント。 */
export type ControlEvent = Readonly<
  | { type: "state"; state: RoomState }
  // 記録済みのコメント全部 (読み込み時、削除の後、バックログを受け取った後)。
  // `exportable` は、記録を開けていて書き出せるか。開けなかったルームでは false (オーバーレイ向けの history には載せない)。
  | { type: "history"; comments: readonly Comment[]; exportable: boolean }
  | { type: "comment"; comment: Comment }
  | { type: "quiz"; state: QuizState }
  // 操作窓に出す、クイズの知らせ (結果を送れなかった等)。null で消す。出題の状態とは別に、次の出題まで残る。
  | { type: "quiz-notice"; message: string | null }
  // 用意した問題の一覧 (並び順どおり)。`askedIds` は出した順で、ルームを離れるまで覚えている。
  | { type: "quiz-list"; quizzes: readonly PreparedQuiz[]; askedIds: readonly string[] }
  // クイズを進める全体のショートカットを登録できたか。他のアプリが使っているキーだと登録できない。
  | { type: "quiz-shortcut"; registered: boolean | null }
>;

/** main からオーバーレイ窓へ送るイベント。`comment` は今届いた新しいものだけ。 */
export type OverlayEvent = Readonly<
  // 合計金額の基準にだけ使う。流さず、祝わない。
  | { type: "history"; comments: readonly Comment[] }
  | { type: "comment"; comment: Comment }
  | { type: "reaction"; counts: ReactionCounts }
  | { type: "quiz"; view: QuizView | null }
  // ルームを離れた、または別のルームに替わった。前のルームの高額スパチャの順番待ちを捨てる。`history` では捨てない (削除や再接続でも届くため)。
  | { type: "room-left" }
  // 効果音を鳴らしてよいか。「Sound」の設定と、窓が見えているかを main が合わせて送る。
  | { type: "sound"; enabled: boolean }
  // 窓が載るディスプレイの上端 (全画面を通した y)。見える高さを、窓の `screenY` との差で測るのに使う。
  | { type: "display"; top: number }
>;

/** 書き出しの結果。保存先を選ばなかったときは `cancelled`。 */
export type ExportResult = Readonly<{ status: "saved"; path: string } | { status: "cancelled" }>;

export type Unsubscribe = () => void;

/** つながっているディスプレイ。`name` は OS が付けた名前で、無ければ空。 */
export type DisplayInfo = Readonly<{
  id: number;
  name: string;
  bounds: Readonly<{ x: number; y: number; width: number; height: number }>;
  primary: boolean;
}>;

/** `selectedId` は、いまオーバーレイが覆っているディスプレイ (保存した方が外れていればプライマリ)。 */
export type DisplayList = Readonly<{ displays: readonly DisplayInfo[]; selectedId: number }>;

/** preload が renderer に公開する API (状態と通信は main が持つ)。 */
export type GayagayaApi = Readonly<{
  /** 購読を始めたあとに呼ぶ。main が今の状態を、購読したイベントとして送り返す。 */
  ready: () => Promise<void>;
  createRoom: (options: CreateRoomOptions) => Promise<void>;
  /** Google ログインを選べるサーバーか。聞けなかったときは null。 */
  getServerConfig: () => Promise<ServerConfig | null>;
  endRoom: () => Promise<void>;
  deleteComment: (id: string) => Promise<void>;
  copyJoinUrl: () => Promise<void>;
  exportComments: () => Promise<ExportResult>;
  /** 問題を足す・上書きする。問題文・選択肢・正解は、保存先のこの Mac のファイルと main にだけ置き、締め切りまでこの Mac の外へ出さない。 */
  saveQuiz: (input: SaveQuizInput) => Promise<QuizStartResult>;
  /** AI が作った問題の JSON を貼った文字列から、一覧の末尾に足す。1 問でも不正なら何も足さず、理由を返す。 */
  importQuizzes: (text: string) => Promise<QuizStartResult>;
  /** 全問の秒数を同じ値にする。保存は 1 回。 */
  setAllQuizSeconds: (seconds: number) => Promise<QuizStartResult>;
  deleteQuiz: (id: string) => Promise<void>;
  /** `toIndex` は、動かしたあとの並びでの位置。 */
  moveQuiz: (id: string, toIndex: number) => Promise<void>;
  /** 用意した問題を出題する。 */
  startPreparedQuiz: (id: string) => Promise<QuizOpenResult>;
  closeQuizNow: () => Promise<void>;
  showFinalResults: () => Promise<void>;
  /** 操作窓の一覧と同じ、スパチャ合計の上位をオーバーレイに出す。 */
  showSuperchatRanking: () => Promise<void>;
  hideQuiz: () => Promise<void>;
  getOverlayVisible: () => Promise<boolean>;
  setOverlayVisible: (visible: boolean) => Promise<boolean>;
  /** 効果音を鳴らす設定。鳴らすのはこの Mac のオーバーレイ窓だけ。 */
  getSoundEnabled: () => Promise<boolean>;
  setSoundEnabled: (enabled: boolean) => Promise<boolean>;
  getDisplays: () => Promise<DisplayList>;
  /** オーバーレイが覆うディスプレイを選び、保存する。 */
  setOverlayDisplay: (id: number) => Promise<DisplayList>;
  /** ディスプレイの抜き差しや解像度の変更で一覧が変わったとき。 */
  onDisplaysChanged: (listener: (list: DisplayList) => void) => Unsubscribe;
  onControlEvent: (listener: (event: ControlEvent) => void) => Unsubscribe;
  onOverlayEvent: (listener: (event: OverlayEvent) => void) => Unsubscribe;
}>;
