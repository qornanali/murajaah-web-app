// @vitest-environment node
import { randomBytes } from "crypto";

import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SESSION_COOKIE_MAX_AGE } from "@/lib/config";
import {
  SESSION_COOKIE,
  readSession,
  setSessionCookie,
} from "@/lib/qf/sessionServer";

const USER = { qfUserId: "qf-user", appUserId: "app-user" };

const issueToken = (user = USER) => {
  const response = NextResponse.json({});
  setSessionCookie(response, user);
  return response.cookies.get(SESSION_COOKIE)?.value ?? "";
};

const readToken = (token: string) =>
  readSession(
    new NextRequest("http://localhost/", {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    }),
  );

describe("signed session", () => {
  beforeEach(() => {
    vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("base64"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("returns the user it was issued for", () => {
    expect(readToken(issueToken())).toEqual(USER);
  });

  it("is hidden from scripts and expires with the session", () => {
    const response = NextResponse.json({});
    setSessionCookie(response, USER);
    expect(response.cookies.get(SESSION_COOKIE)).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_COOKIE_MAX_AGE,
    });
  });

  it("rejects a payload swapped under another user's signature", () => {
    const [, signature] = issueToken().split(".");
    const [victimPayload] = issueToken({
      qfUserId: "victim",
      appUserId: "victim-app",
    }).split(".");
    expect(readToken(`${victimPayload}.${signature}`)).toBeNull();
  });

  it("rejects missing, malformed and unsigned values", () => {
    const [payload] = issueToken().split(".");
    for (const token of ["", "qf-user", ".", payload, `${payload}.`, "a.b.c"]) {
      expect(readToken(token), token).toBeNull();
    }
  });

  it("rejects a session signed with a different secret", () => {
    const token = issueToken();
    vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("base64"));
    expect(readToken(token)).toBeNull();
  });

  it("rejects an expired session even if the browser still sends it", () => {
    vi.useFakeTimers();
    const token = issueToken();
    vi.advanceTimersByTime((SESSION_COOKIE_MAX_AGE - 1) * 1000);
    expect(readToken(token)).toEqual(USER);
    vi.advanceTimersByTime(2000);
    expect(readToken(token)).toBeNull();
  });

  it.each(["", "too-short"])("fails closed when the secret is '%s'", (secret) => {
    const token = issueToken();
    vi.stubEnv("SESSION_SECRET", secret);
    expect(readToken(token)).toBeNull();
    expect(() => issueToken()).toThrow(/SESSION_SECRET/);
  });
});
