import { parseQuizImport } from "../shared/quizImport";
import { parseQuizInput, parseQuizSeconds } from "../shared/quizInput";
import { moveQuiz, removeQuiz, upsertQuiz } from "../shared/quizList";
import type { ControlEvent, PreparedQuiz, QuizStartResult } from "../shared/types";
import type { QuizListStore } from "./quizListStore";
import type { MainTexts } from "./texts";
import { UserFacingError } from "./userFacingError";

export type PreparedQuizzesDeps = Readonly<{
  texts: MainTexts;
  store: QuizListStore;
  emitControl: (event: ControlEvent) => void;
  newId: () => string;
}>;

/**
 * 用意した問題の一覧の持ち主。一覧と並びはファイルに残し、「出した問題」はメモリだけで持つ (ルームごとの記録なので)。
 * 変更は 1 つずつ順に、保存が済んでから反映して送る。保存に失敗したら、画面と中身をずらさない。
 */
export class PreparedQuizzes {
  private list: readonly PreparedQuiz[] = [];
  private askedIds: readonly string[] = [];
  private failure: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: PreparedQuizzesDeps) {}

  /** 起動時に 1 回。読めなかったら一覧は空で始め、ファイルは書き換えない (`save` が理由を返す)。 */
  async load(): Promise<void> {
    try {
      this.list = await this.deps.store.load();
      this.failure = null;
    } catch (error) {
      console.error(error);
      this.failure =
        error instanceof UserFacingError ? error.message : this.deps.texts.quizListLoadFailed;
    }
    this.emit();
  }

  loadFailure(): string | null {
    return this.failure;
  }

  controlEvent(): ControlEvent {
    return { type: "quiz-list", quizzes: this.list, askedIds: this.askedIds };
  }

  find(id: string): PreparedQuiz | undefined {
    return this.list.find((quiz) => quiz.id === id);
  }

  /** `raw` は操作窓から来た値。`id` があれば上書き、無ければ新しく足す。 */
  save(raw: unknown): Promise<QuizStartResult> {
    return this.enqueue(async () => {
      if (this.failure !== null) return { ok: false, message: this.failure };
      const parsed = parseQuizInput(raw, this.deps.texts.quizInput);
      if (!parsed.ok) return parsed;
      const rawId = (raw as { id?: unknown }).id;
      if (rawId !== undefined && (typeof rawId !== "string" || !this.find(rawId))) {
        return { ok: false, message: this.deps.texts.quizGone };
      }
      const quiz: PreparedQuiz = { id: rawId ?? this.deps.newId(), ...parsed.input };
      await this.commit(upsertQuiz(this.list, quiz));
      return { ok: true };
    });
  }

  /**
   * `raw` は操作窓から貼られた文字列。全部通るときだけ、今の一覧の末尾に貼った順で足し、保存は 1 回で済ませる。
   * 1 問でも落ちたら、何も足さない。
   */
  importQuizzes(raw: unknown): Promise<QuizStartResult> {
    return this.enqueue(async () => {
      if (this.failure !== null) return { ok: false, message: this.failure };
      if (typeof raw !== "string")
        return { ok: false, message: this.deps.texts.quizImport.unreadable };
      const parsed = parseQuizImport(raw, this.deps.texts.quizImport, this.deps.texts.quizInput);
      if (!parsed.ok) return parsed;
      const added = parsed.inputs.map((input) => ({ id: this.deps.newId(), ...input }));
      await this.commit([...this.list, ...added]);
      return { ok: true };
    });
  }

  /** 全問の秒数を同じ値にして、保存は 1 回で済ませる。`raw` は操作窓から来た値。 */
  setAllSeconds(raw: unknown): Promise<QuizStartResult> {
    return this.enqueue(async () => {
      if (this.failure !== null) return { ok: false, message: this.failure };
      const parsed = parseQuizSeconds(raw, this.deps.texts.quizInput);
      if (!parsed.ok) return parsed;
      await this.commit(this.list.map((quiz) => ({ ...quiz, seconds: parsed.seconds })));
      return { ok: true };
    });
  }

  remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      const list = removeQuiz(this.list, id);
      if (list === this.list) return;
      await this.commit(list);
    });
  }

  /** `toIndex` は操作窓から来た値なので、整数だけを受け付ける。 */
  move(id: string, toIndex: unknown): Promise<void> {
    return this.enqueue(async () => {
      if (!Number.isInteger(toIndex))
        throw new Error("A question moves to a whole-number position.");
      const list = moveQuiz(this.list, id, toIndex as number);
      if (list !== this.list) await this.commit(list);
    });
  }

  /** 出した順に覚える。同じ問題をもう一度出したら、最後に回す (「いま出している問題」を最後の ID で分かるように)。 */
  markAsked(id: string): void {
    this.askedIds = [...this.askedIds.filter((asked) => asked !== id), id];
    this.emit();
  }

  clearAsked(): void {
    if (this.askedIds.length === 0) return;
    this.askedIds = [];
    this.emit();
  }

  /** 「出した」は保存の待ち中にも変わる。待ったあとの今の値から、一覧に残る ID だけを残す。 */
  private async commit(list: readonly PreparedQuiz[]): Promise<void> {
    await this.deps.store.save(list);
    this.list = list;
    this.askedIds = this.askedIds.filter((asked) => list.some((quiz) => quiz.id === asked));
    this.emit();
  }

  private emit(): void {
    this.deps.emitControl(this.controlEvent());
  }

  /** 前の変更が失敗しても、次の変更は止めない。 */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
