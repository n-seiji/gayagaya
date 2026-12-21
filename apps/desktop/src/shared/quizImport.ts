import * as v from "valibot";
import { parseQuizInput, type QuizInputMessages } from "./quizInput";
import type { QuizStartInput } from "./types";

/** 取り込みが落ちたときに操作窓へ出す文。`problem` は、最初に落ちた問題の番号 (1 から) と、その問題の理由を受ける。 */
export type QuizImportMessages = Readonly<{
  unreadable: string;
  notList: string;
  empty: string;
  problem: (number: number, reason: string) => string;
}>;

// AI は JSON を Markdown のコードフェンスで囲んで返しがち。全体が囲まれているときだけ外す (これ以外の寛容な解釈はしない)。
const FENCED = /^```[A-Za-z]*[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```$/;

const importSchema = v.object({ quizzes: v.array(v.unknown()) });

/**
 * 貼り付けられた JSON (`{"quizzes":[…]}`) を、問題の入力の並びにする。全部通るか、何も返さないか。
 * 落ちたら、最初に落ちた問題の番号と理由を入れた文を返す。
 */
export const parseQuizImport = (
  text: string,
  messages: QuizImportMessages,
  inputMessages: QuizInputMessages,
): Readonly<{ ok: true; inputs: readonly QuizStartInput[] } | { ok: false; message: string }> => {
  const trimmed = text.trim();
  const body = FENCED.exec(trimmed)?.[1] ?? trimmed;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, message: messages.unreadable };
  }
  const shape = v.safeParse(importSchema, json);
  if (!shape.success) return { ok: false, message: messages.notList };
  const { quizzes } = shape.output;
  if (quizzes.length === 0) return { ok: false, message: messages.empty };

  const inputs: QuizStartInput[] = [];
  for (const [index, raw] of quizzes.entries()) {
    const parsed = parseQuizInput(raw, inputMessages);
    if (!parsed.ok) return { ok: false, message: messages.problem(index + 1, parsed.message) };
    inputs.push(parsed.input);
  }
  return { ok: true, inputs };
};
