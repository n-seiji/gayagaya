import fs from "node:fs/promises";
import path from "node:path";
import * as v from "valibot";
import { isCorrectWithinChoices, quizFieldEntries } from "../shared/quizInput";
import type { PreparedQuiz } from "../shared/types";
import type { MainTexts } from "./texts";
import { UserFacingError } from "./userFacingError";

/**
 * 用意した問題の保存。ルームの鍵と違って秘密ではないので、暗号化しない平文の JSON で、本人だけが読み書きできる権限で置く。
 * 壊れたファイルは読み込みで失敗させ、黙って空の一覧で上書きしない。
 */
const storedListSchema = v.object({
  quizzes: v.array(
    v.pipe(
      v.object({ id: v.pipe(v.string(), v.minLength(1)), ...quizFieldEntries }),
      v.check((fields) => isCorrectWithinChoices(fields), "correct-missing"),
    ),
  ),
});

export type QuizListStore = Readonly<{
  load: () => Promise<readonly PreparedQuiz[]>;
  save: (quizzes: readonly PreparedQuiz[]) => Promise<void>;
}>;

export const createQuizListStore = (file: string, texts: MainTexts): QuizListStore => ({
  load: async () => {
    let text: string;
    try {
      text = await fs.readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new UserFacingError(texts.quizListDamaged);
    }
    const stored = v.safeParse(storedListSchema, json);
    if (!stored.success) throw new UserFacingError(texts.quizListDamaged);
    return stored.output.quizzes;
  },

  // 書き込みの途中で落ちても、元のファイルが半端に残らないよう、別名で書いてから置き換える。
  save: async (quizzes) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    await fs.writeFile(temp, JSON.stringify({ quizzes }, null, 2), { mode: 0o600 });
    await fs.rename(temp, file);
  },
});
