import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { MAX_COMMENT_BODY_CHARS, NICKNAME_MAX_CHARS } from "./constants";
import { MAX_QUIZ_RESULTS, quizChoicesFor } from "./quiz";
import { createRoomRequestSchema } from "./roomAccess";
import {
  commentTextSchema,
  createCommentRequestSchema,
  hostMessageSchema,
  joinRequestSchema,
  participantMessageSchema,
  roomIdSchema,
  serverEventSchema,
} from "./schemas";
import {
  MAX_SEALED_BODY_LENGTH,
  MIN_SEALED_BODY_LENGTH,
  encodeBase64Url,
  generateRoomKeyPair,
  seal,
} from "./sealedBody";

describe("joinRequestSchema", () => {
  it("前後の空白を取り除く", () => {
    expect(v.parse(joinRequestSchema, { nickname: "  たろう  " }).nickname).toBe("たろう");
  });

  it("空、空白だけ、21 文字は落ち、絵文字はコードポイントで数えて 20 文字まで通る", () => {
    expect(v.is(joinRequestSchema, { nickname: "   " })).toBe(false);
    expect(v.is(joinRequestSchema, { nickname: "あ".repeat(NICKNAME_MAX_CHARS + 1) })).toBe(false);
    expect(v.is(joinRequestSchema, { nickname: "🎉".repeat(NICKNAME_MAX_CHARS) })).toBe(true);
  });
});

describe("joinRequestSchema の文字種", () => {
  it.each([
    ["ゼロ幅スペース", "\u200b"],
    ["ゼロ幅スペースだけ混じった名前", "た\u200bろう"],
    ["右から左への上書き", "abc\u202edef"],
    ["ZWJ", "た\u200dろう"],
    ["NUL", "た\u0000ろう"],
    ["途中の改行", "た\nろう"],
    ["タブ", "た\tろう"],
  ])("ニックネームに %s を含むと落ちる", (_label, nickname) => {
    expect(v.is(joinRequestSchema, { nickname })).toBe(false);
  });

  it("日本語・アラビア語・絵文字のニックネームは通る", () => {
    for (const nickname of ["たろう", "مرحبا", "🎉たろう"]) {
      expect(v.is(joinRequestSchema, { nickname })).toBe(true);
    }
  });
});

describe("commentTextSchema (封をする前と開けた後の本文)", () => {
  const accepts = (body: string): boolean => v.is(commentTextSchema, body);

  it.each([
    ["NUL", "a\u0000b"],
    ["途中の改行", "a\nb"],
    ["タブ", "a\tb"],
    ["右から左への上書き", "a\u202eb"],
    ["左から右への埋め込み", "a\u202ab"],
    ["方向の分離 (isolate)", "a\u2066b"],
    ["方向の分離の終わり", "a\u2069b"],
    ["空白だけ", "   "],
  ])("本文に %s を含むと落ちる", (_label, body) => {
    expect(accepts(body)).toBe(false);
  });

  it("ZWJ や異体字セレクタを使う絵文字、日本語、アラビア語は通る", () => {
    for (const body of ["👨\u200d👩\u200d👧", "❤\ufe0f", "こんにちは！", "مرحبا بالعالم"]) {
      expect(accepts(body)).toBe(true);
    }
  });

  it("前後の空白を取り除き、140 文字 (コードポイント) まで通る", () => {
    expect(v.parse(commentTextSchema, "  やあ  ")).toBe("やあ");
    expect(accepts("🎉".repeat(MAX_COMMENT_BODY_CHARS))).toBe(true);
    expect(accepts("🎉".repeat(MAX_COMMENT_BODY_CHARS + 1))).toBe(false);
  });
});

describe("createCommentRequestSchema の本文 (封をした文字列)", () => {
  const parseBody = (body: string): boolean =>
    v.is(createCommentRequestSchema, { body, clientId: crypto.randomUUID() });

  it("封をした本文は通り、平文や短すぎる・長すぎる・base64url でない文字列は落ちる", async () => {
    const pair = await generateRoomKeyPair();
    expect(parseBody(await seal("こんにちは", pair.publicKey, "room-0123456789abcdef"))).toBe(true);
    expect(parseBody("こんにちは")).toBe(false);
    expect(parseBody("hello")).toBe(false);
    expect(parseBody("a".repeat(MIN_SEALED_BODY_LENGTH - 1))).toBe(false);
    expect(parseBody("a".repeat(MAX_SEALED_BODY_LENGTH + 1))).toBe(false);
    expect(parseBody(`${"a".repeat(MIN_SEALED_BODY_LENGTH)}=`)).toBe(false);
  });
});

describe("createRoomRequestSchema の公開鍵", () => {
  it("65 バイトの非圧縮の点だけ通し、無い・形が違う鍵は落とす", async () => {
    const { publicKey } = await generateRoomKeyPair();
    const valid = encodeBase64Url(publicKey);
    expect(v.is(createRoomRequestSchema, { publicKey: valid })).toBe(true);
    expect(v.is(createRoomRequestSchema, {})).toBe(false);
    expect(v.is(createRoomRequestSchema, { publicKey: encodeBase64Url(publicKey.slice(1)) })).toBe(
      false,
    );
    const compressedPrefix = Uint8Array.from(publicKey);
    compressedPrefix[0] = 0x02;
    expect(v.is(createRoomRequestSchema, { publicKey: encodeBase64Url(compressedPrefix) })).toBe(
      false,
    );
    expect(v.is(createRoomRequestSchema, { publicKey: "not base64url!" })).toBe(false);
  });
});

describe("hostMessageSchema", () => {
  it("ack は 0 以上の整数の seq を持つものだけ通す", () => {
    expect(v.is(hostMessageSchema, { type: "ack", seq: 3 })).toBe(true);
    expect(v.is(hostMessageSchema, { type: "ack", seq: -1 })).toBe(false);
    expect(v.is(hostMessageSchema, { type: "ack", seq: 1.5 })).toBe(false);
    expect(v.is(hostMessageSchema, { type: "ping" })).toBe(false);
  });
});

describe("roomIdSchema", () => {
  it("URL-safe な 16 文字以上だけ通す", () => {
    expect(v.is(roomIdSchema, "abcdefghij_klmn-op")).toBe(true);
    expect(v.is(roomIdSchema, "short")).toBe(false);
    expect(v.is(roomIdSchema, "abcdefghij/klmnopq")).toBe(false);
  });
});

describe("クイズのメッセージ", () => {
  const quizId = "quiz-0123456789";

  it("ホストの open は、形の正しい ID と範囲内の制限時間だけを通す", () => {
    expect(v.is(hostMessageSchema, { type: "quiz-open", quizId, durationMs: 20_000 })).toBe(true);
    expect(v.is(hostMessageSchema, { type: "quiz-open", quizId: "a b", durationMs: 20_000 })).toBe(
      false,
    );
    expect(v.is(hostMessageSchema, { type: "quiz-open", quizId, durationMs: 0 })).toBe(false);
    for (const choiceCount of [2, 3, 4]) {
      const open = { type: "quiz-open", quizId, durationMs: 20_000, choiceCount };
      expect(v.is(hostMessageSchema, open)).toBe(true);
    }
    for (const choiceCount of [1, 5, 2.5, "2", null]) {
      const open = { type: "quiz-open", quizId, durationMs: 20_000, choiceCount };
      expect(v.is(hostMessageSchema, open)).toBe(false);
    }
    expect(v.is(hostMessageSchema, { type: "quiz-open", quizId, durationMs: 3_600_000 })).toBe(
      false,
    );
  });

  it("ホストの close は、正解の文字と上限以内の結果だけを通す", () => {
    const close = (correct: unknown, results: unknown) => ({
      type: "quiz-close",
      quizId,
      correct,
      results,
    });
    const entry = { userId: "u1", rank: 1, streak: 1 };
    expect(v.is(hostMessageSchema, close("B", [entry]))).toBe(true);
    expect(v.is(hostMessageSchema, close("E", [entry]))).toBe(false);
    expect(v.is(hostMessageSchema, close("B", [{ ...entry, rank: 0 }]))).toBe(false);
    expect(
      v.is(
        hostMessageSchema,
        close(
          "B",
          Array.from({ length: MAX_QUIZ_RESULTS + 1 }, () => entry),
        ),
      ),
    ).toBe(false);
  });

  it("参加者の答えは、A から D だけを通す", () => {
    expect(v.is(participantMessageSchema, { type: "quiz-answer", quizId, choice: "D" })).toBe(true);
    expect(v.is(participantMessageSchema, { type: "quiz-answer", quizId, choice: "a" })).toBe(
      false,
    );
  });

  it("quiz-open への返事 (quiz-open-result) は、出題 ID と受理したかだけを持つ", () => {
    expect(v.is(serverEventSchema, { type: "quiz-open-result", quizId, accepted: true })).toBe(
      true,
    );
    expect(v.is(serverEventSchema, { type: "quiz-open-result", quizId, accepted: false })).toBe(
      true,
    );
    expect(v.is(serverEventSchema, { type: "quiz-open-result", quizId })).toBe(false);
    expect(
      v.is(serverEventSchema, { type: "quiz-open-result", quizId: "a b", accepted: true }),
    ).toBe(false);
  });

  it("参加者が quiz-open や quiz-close を送ることはできない", () => {
    expect(v.is(participantMessageSchema, { type: "quiz-open", quizId, durationMs: 20_000 })).toBe(
      false,
    );
  });
});

describe("quizChoicesFor", () => {
  it("選択肢の数だけ、A から順に返す", () => {
    expect(quizChoicesFor(2)).toEqual(["A", "B"]);
    expect(quizChoicesFor(3)).toEqual(["A", "B", "C"]);
    expect(quizChoicesFor(4)).toEqual(["A", "B", "C", "D"]);
  });
});
