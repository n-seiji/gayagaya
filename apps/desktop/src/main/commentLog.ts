import fs from "node:fs/promises";
import path from "node:path";
import { commentSchema, type Comment } from "@gayagaya/shared";
import * as v from "valibot";

/**
 * サーバーに「ここまで受け取った」と伝える seq。届いたコメントの最大の seq を返す。
 * 呼び出し側は、書き込みが終わってからこれを送る (保存していない seq は送らない)。
 * seq は途中が欠けても、順番が前後しても構わない: サーバーの seq は再利用されないので、
 * ここで伝えた値以下のコメントはもう届かないと言える。既に伝えた値以下しか無ければ null。
 */
export const ackSeq = (
  delivered: readonly Readonly<{ seq: number }>[],
  alreadyAcked: number,
): number | null => {
  const highest = delivered.reduce((max, c) => Math.max(max, c.seq), alreadyAcked);
  return highest > alreadyAcked ? highest : null;
};

/** ファイルの中身を 1 行ずつ検証する。壊れた行は記録して読み飛ばす。 */
const parseLines = (text: string, file: string): Comment[] => {
  const comments: Comment[] = [];
  text.split("\n").forEach((line, index) => {
    if (line.trim() === "") return;
    try {
      comments.push(v.parse(commentSchema, JSON.parse(line)));
    } catch (error) {
      console.error(`コメントの記録の ${index + 1} 行目を読み飛ばしました: ${file}`, error);
    }
  });
  return comments;
};

const readFileIfExists = async (file: string): Promise<string> => {
  try {
    return await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
};

const toLines = (comments: readonly Comment[]): string =>
  comments.map((c) => `${JSON.stringify(c)}\n`).join("");

/**
 * 落ちた拍子に最後の行が途中で切れていたら、その断片を捨てて改行で終わる形に直す。
 * 直さずに追記すると、次のコメントが断片の後ろに続いて読めなくなる (確認済みでサーバーから消えた後なので失われる)。
 * 書き途中で落ちても元のファイルが残るよう、一時ファイルに書いてから置き換える。
 */
const dropTornLastLine = async (file: string, text: string): Promise<string> => {
  if (text === "" || text.endsWith("\n")) return text;
  const kept = text.slice(0, text.lastIndexOf("\n") + 1);
  console.error(`コメントの記録の最後の途中で切れた行を捨てました: ${file}`);
  const temp = `${file}.tmp`;
  await fs.writeFile(temp, kept, "utf8");
  await fs.rename(temp, file);
  return kept;
};

/**
 * 手元で消したコメントの id を覚えておく別ファイル (1 行 1 id)。
 * 消した後に、サーバーへ ack が届く前に再接続すると、同じコメントが snapshot でまた届く。それを加え直さないために使う。
 * 追記専用にして、先頭にも改行を置く: 前回の書き込みが途中で切れていても、次の id と繋がらない。
 */
const readDeletedIds = async (file: string): Promise<Set<string>> =>
  new Set((await readFileIfExists(file)).split("\n").filter((line) => line.trim() !== ""));

export type CommentLog = Readonly<{
  comments: () => readonly Comment[];
  /** まだ記録に無いコメントだけを (id で判定して) 追記し、追記したものを返す。 */
  append: (incoming: readonly Comment[]) => Promise<readonly Comment[]>;
  remove: (id: string) => Promise<void>;
}>;

/**
 * ルーム 1 つぶんのコメントの記録 (1 行 1 コメントの ndjson)。ホストアプリが持つ唯一の正本。
 * 書き込みは 1 本の列に並べ、追記と書き直しが入り混じって行が壊れないようにする。
 */
export const openCommentLog = async (file: string): Promise<CommentLog> => {
  const deletedFile = `${file}.deleted`;
  const deleted = await readDeletedIds(deletedFile);
  // 消す記録を書いた後、本文の書き直しの前に落ちていても、開き直せば消えた状態になる。
  let comments = parseLines(
    await dropTornLastLine(file, await readFileIfExists(file)),
    file,
  ).filter((c) => !deleted.has(c.id));
  let queue: Promise<unknown> = Promise.resolve();

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const result = queue.then(task);
    queue = result.catch(() => undefined);
    return result;
  };

  const append = (incoming: readonly Comment[]): Promise<readonly Comment[]> =>
    enqueue(async () => {
      const known = new Set([...comments.map((c) => c.id), ...deleted]);
      const added: Comment[] = [];
      for (const c of incoming) {
        if (known.has(c.id)) continue;
        known.add(c.id);
        added.push(c);
      }
      if (added.length === 0) return [];
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.appendFile(file, toLines(added), "utf8");
      comments = [...comments, ...added];
      return added;
    });

  const remove = (id: string): Promise<void> =>
    enqueue(async () => {
      const rest = comments.filter((c) => c.id !== id);
      if (rest.length === comments.length) return;
      await fs.appendFile(deletedFile, `\n${id}\n`, "utf8");
      deleted.add(id);
      // 書き途中で落ちても元のファイルが残るよう、一時ファイルに書いてから置き換える。
      const temp = `${file}.tmp`;
      await fs.writeFile(temp, toLines(rest), "utf8");
      await fs.rename(temp, file);
      comments = rest;
    });

  return { comments: () => comments, append, remove };
};
