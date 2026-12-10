import { SELF, env, runInDurableObject } from "cloudflare:test";
import {
  SIGN_IN_CALLBACKS_PER_IP_PER_MINUTE,
  SIGN_IN_STARTS_PER_IP_PER_MINUTE,
} from "@gayagaya/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { clientIpKey } from "./clientIp";
import type { Room } from "./room";
import {
  CALLBACK_URL,
  TEST_CLIENT_ID,
  TEST_CLIENT_SECRET,
  TEST_EMAIL,
  TEST_GOOGLE_SUB,
  callbackWith,
  cookieNamed,
  createGoogleRoom,
  decodePayload,
  envWith,
  getManually,
  signIdToken,
  startPath,
  startSignIn,
  stubGoogle,
  tokenResponseWith,
  type IdTokenOptions,
} from "./google-test-helpers";
import {
  IP_HEADER,
  ORIGIN,
  createRoom,
  joinRequest,
  postComment,
  postJson,
  randomIp,
  type Joined,
} from "./test-helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

/** ログインを最後まで進めた結果。 */
const signInWith = async (roomId: string, token: IdTokenOptions = {}) => {
  const google = stubGoogle(tokenResponseWith(token));
  const ip = randomIp();
  const start = await startSignIn(roomId, ip);
  const state = start.location.searchParams.get("state") ?? "";
  const res = await callbackWith({ code: "auth-code", state }, start.stateCookie, ip);
  return { res, google, start, ip, verifiedCookie: cookieNamed(res, "gverified") };
};

const errorOf = (res: Response): string | null =>
  new URL(res.headers.get("Location") ?? "", ORIGIN).searchParams.get("error");

describe("GET /api/rooms/<id>/auth/google (開始)", () => {
  it("Google の認可画面へ、PKCE と state を付けて 302 で送る", async () => {
    const roomId = await createGoogleRoom();
    const { res, location } = await startSignIn(roomId);
    expect(res.status).toBe(302);
    expect(`${location.origin}${location.pathname}`).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    const params = location.searchParams;
    expect(params.get("client_id")).toBe(TEST_CLIENT_ID);
    expect(params.get("redirect_uri")).toBe(CALLBACK_URL);
    expect(params.get("response_type")).toBe("code");
    expect(params.get("scope")).toBe("openid email");
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("code_challenge")?.length).toBeGreaterThanOrEqual(43);
    expect(params.get("state")?.length).toBeGreaterThanOrEqual(16);
    expect(location.toString()).not.toContain(TEST_CLIENT_SECRET);
  });

  it("state の cookie は __Host- で、HttpOnly・Secure・SameSite=Lax・10 分", async () => {
    const roomId = await createGoogleRoom();
    const { res } = await startSignIn(roomId);
    const header = res.headers.getSetCookie().find((c) => c.includes("gauth")) ?? "";
    expect(header).toMatch(/^__Host-/);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("Secure");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/");
    expect(header).toContain("Max-Age=600");
    expect(header).not.toContain("Domain");
  });

  it("redirect_uri は、要求の URL のオリジンから作る (デプロイ先のホスト名を決め打ちしない)", async () => {
    const roomId = await createGoogleRoom();
    const origin = "https://gayagaya.example.workers.dev";
    const res = await SELF.fetch(`${origin}${startPath(roomId)}`, {
      redirect: "manual",
      headers: { [IP_HEADER]: randomIp() },
    });
    const redirectUri = new URL(res.headers.get("Location") ?? "").searchParams.get("redirect_uri");
    expect(redirectUri).toBe(`${origin}/api/auth/google/callback`);
  });

  it("開始のたびに違う state と verifier を使う", async () => {
    const roomId = await createGoogleRoom();
    const [a, b] = [await startSignIn(roomId), await startSignIn(roomId)];
    expect(a.location.searchParams.get("state")).not.toBe(b.location.searchParams.get("state"));
    expect(a.location.searchParams.get("code_challenge")).not.toBe(
      b.location.searchParams.get("code_challenge"),
    );
  });

  it("ニックネームのルームでは始められず、投稿ページへ error=failed で戻す", async () => {
    const room = await createRoom();
    const { res } = await startSignIn(room.roomId);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(`/r/${room.roomId}?error=failed`);
    expect(cookieNamed(res, "gauth")).toBeUndefined();
  });

  it("無いルームは、投稿ページ (ルームが無いと出す) へ戻す", async () => {
    const res = await getManually(startPath("unknown-room-id-0000000"));
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/r/unknown-room-id-0000000");
  });

  it("Google の資格情報が無いデプロイでは始められない", async () => {
    const roomId = await createGoogleRoom();
    const res = await worker.fetch(
      new Request(`${ORIGIN}${startPath(roomId)}`, { redirect: "manual" }),
      envWith({ GOOGLE_CLIENT_SECRET: "" }),
    );
    expect(res.headers.get("Location")).toBe(`/r/${roomId}?error=failed`);
  });

  it("同じ IP の開始が上限を超えたら、error=limited で戻す", async () => {
    const roomId = await createGoogleRoom();
    const ip = randomIp();
    const key = await clientIpKey(
      new Request(ORIGIN, { headers: { [IP_HEADER]: ip } }),
      env.SESSION_SECRET,
    );
    await runInDurableObject(env.ROOM.getByName(roomId), async (room: Room) => {
      for (let i = 0; i < SIGN_IN_STARTS_PER_IP_PER_MINUTE; i += 1)
        await room.admitSignIn("start", key);
    });
    const { res } = await startSignIn(roomId, ip);
    expect(res.headers.get("Location")).toBe(`/r/${roomId}?error=limited`);
    const other = await startSignIn(roomId);
    expect(other.res.headers.get("Location")).toContain("accounts.google.com");
  });

  it("開始の上限は参加の上限を食わない", async () => {
    const roomId = await createGoogleRoom();
    const ip = randomIp();
    const key = await clientIpKey(
      new Request(ORIGIN, { headers: { [IP_HEADER]: ip } }),
      env.SESSION_SECRET,
    );
    await runInDurableObject(env.ROOM.getByName(roomId), async (room: Room) => {
      for (let i = 0; i < SIGN_IN_STARTS_PER_IP_PER_MINUTE; i += 1)
        await room.admitSignIn("start", key);
      expect((await room.admitJoin(key)).ok).toBe(true);
      expect((await room.admitSignIn("callback", key)).ok).toBe(true);
    });
  });
});

describe("GET /api/auth/google/callback (完了)", () => {
  it("コードを PKCE の verifier つきで換え、確認済みの cookie を渡して投稿ページへ戻す", async () => {
    const roomId = await createGoogleRoom(["example.com"]);
    const { res, google, start, verifiedCookie } = await signInWith(roomId);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(`/r/${roomId}`);
    expect(verifiedCookie).toBeDefined();
    expect(google.tokenRequests).toHaveLength(1);
    const form = google.tokenRequests[0];
    expect(form).toMatchObject({
      grant_type: "authorization_code",
      code: "auth-code",
      redirect_uri: CALLBACK_URL,
      client_id: TEST_CLIENT_ID,
      client_secret: TEST_CLIENT_SECRET,
    });
    // verifier は、開始のときに送った challenge の元になっている。
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(form?.["code_verifier"]),
    );
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    expect(challenge).toBe(start.location.searchParams.get("code_challenge"));
  });

  it("確認済みの cookie は __Host- で、10 分以内に切れ、state の cookie は消す", async () => {
    const roomId = await createGoogleRoom();
    const { res } = await signInWith(roomId);
    const verified = res.headers.getSetCookie().find((c) => c.includes("gverified")) ?? "";
    expect(verified).toMatch(/^__Host-/);
    expect(verified).toContain("HttpOnly");
    expect(verified).toContain("Secure");
    expect(verified).toContain("SameSite=Lax");
    expect(Number(/Max-Age=(\d+)/.exec(verified)?.[1])).toBeLessThanOrEqual(600);
    const cleared = res.headers.getSetCookie().find((c) => c.includes("gauth")) ?? "";
    expect(cleared).toContain("Max-Age=0");
  });

  it("確認済みの cookie にも応答にも、メールアドレスと Google の ID は入らない", async () => {
    const roomId = await createGoogleRoom();
    const { res, verifiedCookie } = await signInWith(roomId);
    const everything = JSON.stringify([
      res.headers.getSetCookie(),
      res.headers.get("Location"),
      decodePayload(verifiedCookie ?? ""),
    ]);
    expect(everything).not.toContain(TEST_EMAIL);
    expect(everything).not.toContain("taro.secret");
    expect(everything).not.toContain(TEST_GOOGLE_SUB);
    expect(Object.keys(decodePayload(verifiedCookie ?? "")).sort()).toEqual([
      "aud",
      "exp",
      "iat",
      "roomId",
    ]);
  });

  it("ログ (console) にメール・トークン・Google の応答を出さない", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level),
    );
    const roomId = await createGoogleRoom(["other.example.org"]);
    await signInWith(roomId); // ドメインが合わず断られる経路
    const bad = await createGoogleRoom();
    stubGoogle(async () => new Response("secret google body ya29.token", { status: 500 }));
    const start = await startSignIn(bad);
    await callbackWith(
      { code: "c", state: start.location.searchParams.get("state") ?? "" },
      start.stateCookie,
    );
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls.map(String)));
    for (const secret of [
      TEST_EMAIL,
      "taro.secret",
      "ya29",
      "secret google body",
      TEST_CLIENT_SECRET,
    ]) {
      expect(logged).not.toContain(secret);
    }
  });

  it.each([
    ["許可ドメインに無い", ["other.example.org"], {}, "domain"],
    ["メールが未確認", [], { emailVerified: false }, "unverified"],
    ["メール確認済みが文字列の true", [], { emailVerified: "true" }, "unverified"],
    ["署名が Google の鍵でない", [], { signWith: "stranger" as const }, "failed"],
    ["aud が自分の client ID でない", [], { audience: "someone-else" }, "failed"],
    ["iss が Google でない", [], { issuer: "https://evil.example.com" }, "failed"],
    ["期限切れ", [], { expiresInSeconds: -120 }, "failed"],
  ])(
    "ID トークンが「%s」なら error=%s で戻し、cookie を渡さない",
    async (_label, domains, token, code) => {
      const roomId = await createGoogleRoom(domains);
      const { res, verifiedCookie } = await signInWith(roomId, token);
      expect(res.headers.get("Location")).toBe(`/r/${roomId}?error=${code}`);
      expect(verifiedCookie).toBeUndefined();
    },
  );

  it("iss は accounts.google.com (https なし) も受け入れる", async () => {
    const roomId = await createGoogleRoom();
    const { res } = await signInWith(roomId, { issuer: "accounts.google.com" });
    expect(res.headers.get("Location")).toBe(`/r/${roomId}`);
  });

  it("許可ドメインは大文字小文字を区別せず、サブドメインや似た名前は通さない", async () => {
    const roomId = await createGoogleRoom(["example.com"]);
    expect((await signInWith(roomId, { email: "A@EXAMPLE.com" })).res.headers.get("Location")).toBe(
      `/r/${roomId}`,
    );
    for (const email of ["a@sub.example.com", "a@evilexample.com", "a@example.com.evil.org"]) {
      const { res } = await signInWith(roomId, { email });
      expect(errorOf(res)).toBe("domain");
    }
  });

  it("許可ドメインが空なら、どの Google アカウントでも通る", async () => {
    const roomId = await createGoogleRoom([]);
    const { res } = await signInWith(roomId, { email: "someone@anywhere.test" });
    expect(res.headers.get("Location")).toBe(`/r/${roomId}`);
  });

  it("Google が error を返した (拒否した) ら denied", async () => {
    const roomId = await createGoogleRoom();
    stubGoogle(tokenResponseWith());
    const start = await startSignIn(roomId);
    const res = await callbackWith(
      { error: "access_denied", state: start.location.searchParams.get("state") ?? "" },
      start.stateCookie,
    );
    expect(res.headers.get("Location")).toBe(`/r/${roomId}?error=denied`);
  });

  it("state が合わなければ、コードを換えずに failed", async () => {
    const roomId = await createGoogleRoom();
    const google = stubGoogle(tokenResponseWith());
    const start = await startSignIn(roomId);
    const res = await callbackWith({ code: "c", state: "forged" }, start.stateCookie);
    expect(res.headers.get("Location")).toBe(`/r/${roomId}?error=failed`);
    expect(google.tokenRequests).toHaveLength(0);
  });

  it("トークンエンドポイントが失敗したら failed", async () => {
    const roomId = await createGoogleRoom();
    stubGoogle(async () => new Response("nope", { status: 400 }));
    const start = await startSignIn(roomId);
    const res = await callbackWith(
      { code: "c", state: start.location.searchParams.get("state") ?? "" },
      start.stateCookie,
    );
    expect(res.headers.get("Location")).toBe(`/r/${roomId}?error=failed`);
  });

  it("state の cookie が無い、壊れている、別の用途の署名なら、トップページへ error=expired で戻す (戻す先のルームが分からない)", async () => {
    const room = await createRoom();
    const joined = await joinRequest(room.roomId, "たろう", randomIp());
    const sessionCookie = cookieNamed(joined, "gayagaya") ?? "";
    const asState = sessionCookie.replace(/^[^=]+/, "__Host-gayagaya-gauth");
    for (const cookie of ["", "__Host-gayagaya-gauth=garbage", asState]) {
      const res = await callbackWith({ code: "c", state: "s" }, cookie);
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe("/?error=expired");
    }
  });

  it("同じ IP の完了が上限を超えたら、error=limited で戻す", async () => {
    const roomId = await createGoogleRoom();
    const google = stubGoogle(tokenResponseWith());
    const ip = randomIp();
    const key = await clientIpKey(
      new Request(ORIGIN, { headers: { [IP_HEADER]: ip } }),
      env.SESSION_SECRET,
    );
    await runInDurableObject(env.ROOM.getByName(roomId), async (room: Room) => {
      for (let i = 0; i < SIGN_IN_CALLBACKS_PER_IP_PER_MINUTE; i += 1)
        await room.admitSignIn("callback", key);
    });
    const start = await startSignIn(roomId, ip);
    const res = await callbackWith(
      { code: "c", state: start.location.searchParams.get("state") ?? "" },
      start.stateCookie,
      ip,
    );
    expect(res.headers.get("Location")).toBe(`/r/${roomId}?error=limited`);
    expect(google.tokenRequests).toHaveLength(0);
  });
});

describe("Google のルームへの参加", () => {
  const joinWith = (roomId: string, cookie: string, ip: string = randomIp()) =>
    postJson(
      `/api/rooms/${roomId}/join`,
      { nickname: "はなこ" },
      { Cookie: cookie, [IP_HEADER]: ip },
    );

  it("確認済みの cookie があれば、いつもどおりの session cookie で参加でき、確認済みの cookie は消える", async () => {
    const roomId = await createGoogleRoom();
    const { verifiedCookie } = await signInWith(roomId);
    const res = await joinWith(roomId, verifiedCookie ?? "");
    expect(res.status).toBe(200);
    const cookies = res.headers.getSetCookie();
    expect(cookies[0]).toMatch(new RegExp(`^__Host-gayagaya-${roomId}=`));
    const cleared = cookies.find((c) => c.includes("gverified")) ?? "";
    expect(cleared).toContain("Max-Age=0");
    const me = (await res.json()) as { user: { id: string; name: string } };
    expect(me.user.name).toBe("はなこ");
    // 参加者の ID は、Google の ID ともメールとも関係のない乱数。
    expect(me.user.id).not.toContain(TEST_GOOGLE_SUB);
  });

  it("確認済みの cookie が無ければ 403", async () => {
    const roomId = await createGoogleRoom();
    const res = await joinWith(roomId, "");
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toHaveLength(0);
  });

  it("別のルームの確認済みの cookie では 403", async () => {
    const [a, b] = [await createGoogleRoom(), await createGoogleRoom()];
    const { verifiedCookie } = await signInWith(a);
    const forged = (verifiedCookie ?? "").replace(a, b);
    expect((await joinWith(b, forged)).status).toBe(403);
    expect((await joinWith(b, verifiedCookie ?? "")).status).toBe(403);
  });

  it("開始時の state の cookie を、確認済みの cookie として出しても 403 (用途の取り違え)", async () => {
    const roomId = await createGoogleRoom();
    const { stateCookie } = await startSignIn(roomId);
    const asVerified = stateCookie.replace(/^[^=]+/, `__Host-gayagaya-gverified-${roomId}`);
    expect((await joinWith(roomId, asVerified)).status).toBe(403);
  });

  it("ほかの種類の署名付きトークン (参加者の session) を、確認済みの cookie として出しても 403", async () => {
    const roomId = await createGoogleRoom();
    const { verifiedCookie } = await signInWith(roomId);
    const joined = await joinWith(roomId, verifiedCookie ?? "");
    const session = cookieNamed(joined, `gayagaya-${roomId}`) ?? "";
    const asVerified = session.replace(/^[^=]+/, `__Host-gayagaya-gverified-${roomId}`);
    expect((await joinWith(roomId, asVerified)).status).toBe(403);
  });

  it("Google の ID トークンのような、別の鍵で署名したものは確認済みにならない", async () => {
    const roomId = await createGoogleRoom();
    const fake = await signIdToken({ signWith: "stranger" });
    expect((await joinWith(roomId, `__Host-gayagaya-gverified-${roomId}=${fake}`)).status).toBe(
      403,
    );
  });

  it("ニックネームのルームは、確認済みの cookie なしで今までどおり参加できる", async () => {
    const room = await createRoom();
    const res = await joinWith(room.roomId, "");
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toHaveLength(1);
  });

  it("期限切れの確認済みの cookie は使えない", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const roomId = await createGoogleRoom();
      const { verifiedCookie } = await signInWith(roomId);
      vi.setSystemTime(Date.now() + 11 * 60 * 1000);
      expect((await joinWith(roomId, verifiedCookie ?? "")).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("GET /api/rooms/<id>/me (Google のルーム)", () => {
  const meWith = (roomId: string, cookie: string) =>
    SELF.fetch(`${ORIGIN}/api/rooms/${roomId}/me`, { headers: { Cookie: cookie } });

  it("ログイン前は 401 で verified: false", async () => {
    const roomId = await createGoogleRoom();
    const res = await meWith(roomId, "");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ verified: false });
  });

  it("確認済みの cookie があれば 401 のまま verified: true", async () => {
    const roomId = await createGoogleRoom();
    const { verifiedCookie } = await signInWith(roomId);
    const res = await meWith(roomId, verifiedCookie ?? "");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ verified: true });
  });

  it("確認済みの cookie や state の cookie を、参加者の session の cookie として出しても 401 (用途の取り違え)", async () => {
    const roomId = await createGoogleRoom();
    const { verifiedCookie } = await signInWith(roomId);
    const { stateCookie } = await startSignIn(roomId);
    for (const cookie of [verifiedCookie ?? "", stateCookie]) {
      const asSession = cookie.replace(/^[^=]+/, `__Host-gayagaya-${roomId}`);
      expect((await meWith(roomId, asSession)).status).toBe(401);
    }
  });

  it("確認済みの cookie や state の cookie を、参加者の session の cookie として出しても投稿できない", async () => {
    const roomId = await createGoogleRoom();
    const { verifiedCookie } = await signInWith(roomId);
    const { stateCookie } = await startSignIn(roomId);
    for (const cookie of [verifiedCookie ?? "", stateCookie]) {
      const asSession = cookie.replace(/^[^=]+/, `__Host-gayagaya-${roomId}`);
      const res = await postComment({ roomId, cookie: asSession, ip: randomIp() } as Joined);
      expect(res.status).toBe(401);
    }
  });

  it("ニックネームのルームでは、確認済みの cookie があっても verified: false", async () => {
    const room = await createRoom();
    const forged = `__Host-gayagaya-gverified-${room.roomId}=${await signIdToken()}`;
    expect(await (await meWith(room.roomId, forged)).json()).toMatchObject({ verified: false });
  });
});
