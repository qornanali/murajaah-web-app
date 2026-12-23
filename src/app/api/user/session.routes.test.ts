// @vitest-environment node
import { randomBytes } from "crypto";

import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as progress from "@/app/api/user/ayah-progress/route";
import * as bookmarks from "@/app/api/user/bookmarks/route";
import * as bookmarksCheck from "@/app/api/user/bookmarks/check/route";
import * as callback from "@/app/api/user/oauth/callback/route";
import * as logout from "@/app/api/user/oauth/logout/route";
import * as start from "@/app/api/user/oauth/start/route";
import * as status from "@/app/api/user/oauth/status/route";
import * as enrollments from "@/app/api/user/package-enrollments/route";
import * as profile from "@/app/api/user/profile/route";
import * as session from "@/app/api/user/session/route";
import * as tracks from "@/app/api/user/surah-tracks/route";
import { SESSION_COOKIE, setSessionCookie } from "@/lib/qf/sessionServer";

vi.hoisted(() => {
  process.env.QF_CLIENT_ID = "test-client";
  process.env.QF_CLIENT_SECRET = "test-placeholder";
});

// Every query finds a matching user, so only the session check can refuse.
vi.mock("@/lib/supabase/server", () => {
  const row = {
    id: "app-user",
    qf_user_id: "qf-user",
    access_token: "stored-token",
    access_token_expires_at: "2999-01-01T00:00:00.000Z",
  };
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    upsert: () => query,
    delete: () => query,
    single: async () => ({ data: row, error: null }),
    maybeSingle: async () => ({ data: row, error: null }),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolve),
  };
  return { getSupabaseAdminClient: () => ({ from: () => query }) };
});

vi.mock("@/lib/qf/oauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/qf/oauth")>()),
  exchangeAuthorizationCode: async () => ({
    access_token: "new-token",
    expires_in: 3600,
  }),
  resolveQfIdentity: async () => ({ qfUserId: "qf-user", qfSub: null }),
}));

type Handler = (request: NextRequest) => Promise<Response>;

const RAW_ID_COOKIES = "qf_user_id=qf-user; qf_app_user_id=app-user";

const call = (
  handler: Handler,
  method: string,
  cookie: string,
  body?: unknown,
  path = "/",
) =>
  handler(
    new NextRequest(`http://localhost${path}`, {
      method,
      headers: { cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

const signedCookie = () => {
  const response = NextResponse.json({});
  setSessionCookie(response, { qfUserId: "qf-user", appUserId: "app-user" });
  return `${SESSION_COOKIE}=${response.cookies.get(SESSION_COOKIE)?.value}`;
};

const verse = { verse_key: "112:1" };
const protectedRoutes: Array<[string, Handler, string, unknown?]> = [
  ["read progress", progress.GET, "GET"],
  ["write progress", progress.POST, "POST", {}],
  ["read bookmarks", bookmarks.GET, "GET"],
  ["add bookmark", bookmarks.POST, "POST", verse],
  ["delete bookmark", bookmarks.DELETE, "DELETE", verse],
  ["check bookmark", bookmarksCheck.POST, "POST", verse],
  ["read profile", profile.GET, "GET"],
  ["read tracks", tracks.GET, "GET"],
  ["add track", tracks.POST, "POST", { surahNumber: 1 }],
  ["delete track", tracks.DELETE, "DELETE", { surahNumber: 1 }],
  ["read enrollments", enrollments.GET, "GET"],
  ["write enrollment", enrollments.PUT, "PUT", { packageId: "p" }],
];

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("base64"));
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ data: [] }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("user routes", () => {
  it.each(protectedRoutes)(
    "%s: refuses raw ID and forged cookies",
    async (_name, handler, method, body) => {
      for (const cookie of [
        RAW_ID_COOKIES,
        `${RAW_ID_COOKIES}; ${SESSION_COOKIE}=forged.value`,
      ]) {
        const response = await call(handler, method, cookie, body);
        expect(response.status).toBe(401);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(protectedRoutes)(
    "%s: accepts a signed session",
    async (_name, handler, method, body) => {
      const response = await call(handler, method, signedCookie(), body);
      expect(response.status).not.toBe(401);
    },
  );

  it.each([
    ["session", session.GET],
    ["status", status.GET],
  ] as Array<[string, Handler]>)(
    "%s check: reports the user only for a signed session",
    async (_name, handler) => {
      const raw = await call(handler, "GET", RAW_ID_COOKIES);
      const rawBody = await raw.json();
      expect(rawBody.linked).toBe(false);
      expect(rawBody.appUserId ?? null).toBeNull();

      const signed = await call(handler, "GET", signedCookie());
      expect(await signed.json()).toMatchObject({
        linked: true,
        qfUserId: "qf-user",
        appUserId: "app-user",
      });
    },
  );
});

describe("signing in and out", () => {
  const finishSignIn = () =>
    call(
      callback.GET,
      "GET",
      "qf_oauth_state=s; qf_oauth_nonce=n; qf_oauth_code_verifier=v",
      undefined,
      "/api/user/oauth/callback?code=c&state=s",
    ) as Promise<NextResponse>;

  it("issues a session that the user routes accept", async () => {
    const response = await finishSignIn();
    expect(response.headers.get("location")).toContain("qf_link=linked");
    // Leftover raw ID cookies are cleared, not renewed.
    expect(response.cookies.get("qf_user_id")?.value).toBe("");
    expect(response.cookies.get("qf_app_user_id")?.value).toBe("");

    const token = response.cookies.get(SESSION_COOKIE)?.value;
    const check = await call(session.GET as Handler, "GET", `${SESSION_COOKIE}=${token}`);
    expect(await check.json()).toMatchObject({ linked: true });
  });

  it("fails closed without a secret", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    const started = await call(start.GET, "GET", "");
    expect(started.status).toBe(500);

    const finished = await finishSignIn();
    expect(finished.headers.get("location")).toContain("qf_link=error");
    expect(finished.cookies.get(SESSION_COOKIE)?.value ?? "").toBe("");
  });

  it("clears the session on sign-out", async () => {
    const response = await logout.POST();
    expect(response.cookies.get(SESSION_COOKIE)?.value).toBe("");
  });
});
