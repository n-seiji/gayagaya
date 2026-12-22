import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PreparedQuiz } from "../shared/types";
import { createQuizListStore } from "./quizListStore";
import { UserFacingError } from "./userFacingError";
import { mainDictionaries } from "./texts";

const quiz = (id: string): PreparedQuiz => ({
  id,
  question: `問題 ${id}`,
  choices: ["あ", "い", "う", "え"],
  correct: "C",
  seconds: 20,
});

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gayagaya-quizzes-"));
  file = path.join(dir, "quizzes.json");
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("createQuizListStore", () => {
  it("ファイルが無ければ空の一覧", async () => {
    expect(await createQuizListStore(file, mainDictionaries.en).load()).toEqual([]);
  });

  it("書いた一覧を、順番ごと読み戻せる", async () => {
    const store = createQuizListStore(file, mainDictionaries.en);
    await store.save([quiz("b"), quiz("a")]);
    expect(await createQuizListStore(file, mainDictionaries.en).load()).toEqual([
      quiz("b"),
      quiz("a"),
    ]);
  });

  it("選択肢の数を決める前に保存した 4 択の一覧も、そのまま読める。2 択と 3 択も読める", async () => {
    const old = { id: "old", question: "q", choices: ["a", "b", "c", "d"], correct: "D" };
    const two = { id: "two", question: "q", choices: ["はい", "いいえ"], correct: "B" };
    const three = { id: "three", question: "q", choices: ["a", "b", "c"], correct: "C" };
    await fs.writeFile(file, JSON.stringify({ quizzes: [old, two, three] }));
    expect(await createQuizListStore(file, mainDictionaries.en).load()).toEqual(
      [old, two, three].map((stored) => ({ ...stored, seconds: 30 })),
    );
  });

  it("制限時間を決める前に保存した問題は 30 秒として読む", async () => {
    const old = { id: "old", question: "q", choices: ["a", "b"], correct: "A" };
    await fs.writeFile(
      file,
      JSON.stringify({ quizzes: [old, { ...old, id: "new", seconds: 45 }] }),
    );
    const loaded = await createQuizListStore(file, mainDictionaries.en).load();
    expect(loaded.map((item) => item.seconds)).toEqual([30, 45]);
  });

  it("範囲の外の秒数が入ったファイルは、壊れていると伝える", async () => {
    const bad = { id: "bad", question: "q", choices: ["a", "b"], correct: "A", seconds: 3 };
    await fs.writeFile(file, JSON.stringify({ quizzes: [bad] }));
    await expect(createQuizListStore(file, mainDictionaries.en).load()).rejects.toBeInstanceOf(
      UserFacingError,
    );
  });

  it("保存先の dir が無くても作って書く。ファイルは本人だけが読み書きできる", async () => {
    const nested = path.join(dir, "nested", "quizzes.json");
    await createQuizListStore(nested, mainDictionaries.en).save([quiz("a")]);
    expect((await fs.stat(nested)).mode & 0o777).toBe(0o600);
  });

  it("JSON ではないファイルは、壊れていると伝えて、上書きしない", async () => {
    await fs.writeFile(file, "{ これは JSON ではない");
    await expect(createQuizListStore(file, mainDictionaries.en).load()).rejects.toBeInstanceOf(
      UserFacingError,
    );
    expect(await fs.readFile(file, "utf8")).toBe("{ これは JSON ではない");
  });

  it.each([
    ["形が違う", { quizzes: "x" }],
    ["選択肢が 1 つ", { quizzes: [{ ...quiz("a"), choices: ["1"], correct: "A" }] }],
    ["選択肢が 5 つ", { quizzes: [{ ...quiz("a"), choices: ["1", "2", "3", "4", "5"] }] }],
    ["正解が選択肢の数の外", { quizzes: [{ ...quiz("a"), choices: ["1", "2"], correct: "C" }] }],
    ["正解が A〜D ではない", { quizzes: [{ ...quiz("a"), correct: "E" }] }],
    ["ID が空", { quizzes: [{ ...quiz("a"), id: "" }] }],
  ])("%s ファイルは壊れているものとして扱う", async (_name, content) => {
    await fs.writeFile(file, JSON.stringify(content));
    await expect(createQuizListStore(file, mainDictionaries.en).load()).rejects.toBeInstanceOf(
      UserFacingError,
    );
  });
});
