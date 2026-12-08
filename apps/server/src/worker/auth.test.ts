import { env, SELF } from "cloudflare:test";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";
import type { GoogleAuthDependencies, TokenExchangeInput } from "./auth";
import { createWorkerFetch } from "./index";

const ORIGIN = "http://example.com";
const TEST_CLIENT_ID = "test-client-id";
const TEST_CLIENT_SECRET = "test-google-client-secret";
const TEST_HOST_TOKEN = "test-host-token-for-worker-tests-only";
const TEST_KEY_ID = "test-google-key";

// GOOGLE_CLIENT_ID は wrangler.jsonc では空文字プレースホルダーのため型が "" になる。テストでは文字列として扱う。
type TestEnv = Omit<Env, "GOOGLE_CLIENT_ID"> & { GOOGLE_CLIENT_ID: string };

const testEnv = (): TestEnv => ({
  ...env,
  GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: TEST_CLIENT_SECRET,
});

const decodeJwtPayload = (token: string): Record<string, unknown> => {
  const base64 = token.split(".")[1] ?? "";
  const padded = base64
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
};

const cookiePairFrom = (setCookie: string | null): string => {
  if (!setCookie) throw new Error("Set-Cookie が無い");
  return setCookie.split(";")[0] ?? "";
};

/** ローカル鍵対で署名した ID トークンと、それを検証する JWKS を作る。Google は呼ばない。 */
const makeTestGoogle = async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  const jwks = createLocalJWKSet({
    keys: [{ ...jwk, kid: TEST_KEY_ID, alg: "RS256", use: "sig" }],
  });

  const signIdToken = async (
    claims: Readonly<{ nonce: string; emailVerified?: boolean; sub?: string }>,
  ): Promise<string> => {
    const sub = claims.sub ?? `google-${crypto.randomUUID()}`;
    return new SignJWT({
      email: `${sub}@example.com`,
      name: "Google テストユーザー",
      email_verified: claims.emailVerified ?? true,
      nonce: claims.nonce,
    })
      .setProtectedHeader({ alg: "RS256", kid: TEST_KEY_ID })
      .setIssuer("https://accounts.google.com")
      .setAudience(TEST_CLIENT_ID)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);
  };

  return { jwks, signIdToken };
};

type StartedLogin = Readonly<{
  cookiePair: string;
  state: string;
  nonce: string;
  codeVerifier: string;
  location: URL;
}>;

const startLogin = async (
  fetchHandler: ReturnType<typeof createWorkerFetch>,
  bindings: TestEnv,
): Promise<{ response: Response; started: StartedLogin }> => {
  const response = await fetchHandler(new Request(`${ORIGIN}/auth/google/start`), bindings);
  const location = new URL(response.headers.get("Location") ?? "");
  const cookiePair = cookiePairFrom(response.headers.get("Set-Cookie"));
  const cookieToken = cookiePair.slice(cookiePair.indexOf("=") + 1);
  const payload = decodeJwtPayload(cookieToken);
  return {
    response,
    started: {
      cookiePair,
      state: location.searchParams.get("state") ?? "",
      nonce: String(payload.nonce ?? ""),
      codeVerifier: String(payload.code_verifier ?? ""),
      location,
    },
  };
};

const callCallback = async (
  fetchHandler: ReturnType<typeof createWorkerFetch>,
  bindings: TestEnv,
  cookiePair: string,
  state: string,
): Promise<Response> =>
  fetchHandler(
    new Request(
      `${ORIGIN}/auth/google/callback?code=test-code&state=${encodeURIComponent(state)}`,
      {
        headers: { Cookie: cookiePair },
      },
    ),
    bindings,
  );

describe("Google ログイン", () => {
  it("start は state、nonce、PKCE を作り Google へリダイレクトし短命 cookie を付ける", async () => {
    const { jwks } = await makeTestGoogle();
    const fetchHandler = createWorkerFetch({
      jwks,
      exchangeCodeForIdToken: async () => {
        throw new Error("start ではトークン交換をしない");
      },
    });
    const { response, started } = await startLogin(fetchHandler, testEnv());

    expect(response.status).toBe(302);
    expect(started.location.origin + started.location.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(started.location.searchParams.get("response_type")).toBe("code");
    expect(started.location.searchParams.get("scope")).toBe("openid email profile");
    expect(started.location.searchParams.get("redirect_uri")).toBe(
      `${ORIGIN}/auth/google/callback`,
    );
    expect(started.location.searchParams.get("client_id")).toBe(TEST_CLIENT_ID);
    expect(started.location.searchParams.get("state")?.length).toBeGreaterThan(0);
    expect(started.location.searchParams.get("nonce")).toBe(started.nonce);
    expect(started.location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(started.location.searchParams.get("code_challenge")?.length).toBeGreaterThan(0);

    const setCookie = response.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("__Host-google-oauth=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Max-Age=600");
    expect(started.codeVerifier.length).toBeGreaterThanOrEqual(43);
  });

  it("state 不一致を拒否し、トークン交換も session cookie 発行もしない", async () => {
    const { jwks } = await makeTestGoogle();
    let exchangeCalled = false;
    const fetchHandler = createWorkerFetch({
      jwks,
      exchangeCodeForIdToken: async () => {
        exchangeCalled = true;
        return "unused";
      },
    });
    const bindings = testEnv();
    const { started } = await startLogin(fetchHandler, bindings);

    const res = await callCallback(
      fetchHandler,
      bindings,
      started.cookiePair,
      `${started.state}-wrong`,
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error.length).toBeGreaterThan(0);
    expect(exchangeCalled).toBe(false);
    expect(res.headers.get("Set-Cookie") ?? "").not.toContain("__Host-session=");
  });

  it("nonce 不一致を拒否し、session cookie を付けない", async () => {
    const { jwks, signIdToken } = await makeTestGoogle();
    const fetchHandler = createWorkerFetch({
      jwks,
      exchangeCodeForIdToken: async () => signIdToken({ nonce: "wrong-nonce" }),
    });
    const bindings = testEnv();
    const { started } = await startLogin(fetchHandler, bindings);

    const res = await callCallback(fetchHandler, bindings, started.cookiePair, started.state);

    expect(res.status).toBe(401);
    expect(res.headers.get("Set-Cookie") ?? "").not.toContain("__Host-session=");
  });

  it("email_verified が false の ID トークンを拒否し、session cookie を付けない", async () => {
    const { jwks, signIdToken } = await makeTestGoogle();
    let expectedNonce = "";
    const fetchHandler = createWorkerFetch({
      jwks,
      exchangeCodeForIdToken: async () =>
        signIdToken({ nonce: expectedNonce, emailVerified: false }),
    });
    const bindings = testEnv();
    const { started } = await startLogin(fetchHandler, bindings);
    expectedNonce = started.nonce;

    const res = await callCallback(fetchHandler, bindings, started.cookiePair, started.state);

    expect(res.status).toBe(401);
    expect(res.headers.get("Set-Cookie") ?? "").not.toContain("__Host-session=");
  });

  it("正しい ID トークンで upsert され、session cookie を付けて / へリダイレクトする", async () => {
    const { jwks, signIdToken } = await makeTestGoogle();
    const sub = `google-${crypto.randomUUID()}`;
    let nextIdToken = "";
    let exchangeInput: TokenExchangeInput | null = null;
    const deps: GoogleAuthDependencies = {
      jwks,
      exchangeCodeForIdToken: async (input) => {
        exchangeInput = input;
        return nextIdToken;
      },
    };
    const fetchHandler = createWorkerFetch(deps);
    const bindings = testEnv();
    const { started } = await startLogin(fetchHandler, bindings);
    nextIdToken = await signIdToken({ nonce: started.nonce, sub });

    const res = await callCallback(fetchHandler, bindings, started.cookiePair, started.state);

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(`${ORIGIN}/`);
    const setCookies = res.headers.getSetCookie();
    const sessionCookie = setCookies.find((value) => value.startsWith("__Host-session=")) ?? "";
    expect(sessionCookie).toContain("__Host-session=");
    expect(sessionCookie).toContain("HttpOnly");
    expect(sessionCookie).toContain("Secure");
    expect(exchangeInput).toEqual({
      code: "test-code",
      codeVerifier: started.codeVerifier,
      redirectUri: `${ORIGIN}/auth/google/callback`,
      clientId: TEST_CLIENT_ID,
      clientSecret: TEST_CLIENT_SECRET,
    });

    // 発行されたセッションで /api/me が読める。
    const meRes = await fetchHandler(
      new Request(`${ORIGIN}/api/me`, {
        headers: { Cookie: sessionCookie.split(";")[0] ?? "" },
      }),
      bindings,
    );
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as {
      user: { name: string; email: string; superchatTotal: number };
    };
    expect(me.user).toEqual({
      name: "Google テストユーザー",
      email: `${sub}@example.com`,
      superchatTotal: 0,
    });

    // ログイン時にユーザーが Durable Object へ upsert されている (snapshot で観測する)。
    const ticketRes = await SELF.fetch(`${ORIGIN}/api/host/ws-ticket`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TEST_HOST_TOKEN}` },
    });
    expect(ticketRes.status).toBe(200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    const wsRes = await SELF.fetch(`${ORIGIN}/api/host/ws?ticket=${encodeURIComponent(ticket)}`, {
      headers: { Upgrade: "websocket" },
    });
    expect(wsRes.status).toBe(101);
    const ws = wsRes.webSocket;
    if (!ws) throw new Error("WebSocket upgrade did not return a webSocket");
    ws.accept();
    const snapshot = await new Promise<{ users: { id: string }[] }>((resolve, reject) => {
      ws.addEventListener("message", (event) =>
        resolve(JSON.parse(event.data as string) as { users: { id: string }[] }),
      );
      ws.addEventListener("error", reject);
    });
    ws.close();
    expect(snapshot.users.map((user) => user.id)).toContain(sub);
  });

  it("ログアウトは Origin 不一致を拒否し、一致すれば cookie を消して 204 を返す", async () => {
    const { jwks } = await makeTestGoogle();
    const fetchHandler = createWorkerFetch({
      jwks,
      exchangeCodeForIdToken: async () => "unused",
    });
    const bindings = testEnv();

    const wrongOrigin = await fetchHandler(
      new Request(`${ORIGIN}/auth/logout`, {
        method: "POST",
        headers: { Origin: "http://evil.example.com" },
      }),
      bindings,
    );
    expect(wrongOrigin.status).toBe(403);

    const ok = await fetchHandler(
      new Request(`${ORIGIN}/auth/logout`, {
        method: "POST",
        headers: { Origin: ORIGIN },
      }),
      bindings,
    );
    expect(ok.status).toBe(204);
    const setCookie = ok.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("__Host-session=");
    expect(setCookie).toContain("Max-Age=0");
  });
});
