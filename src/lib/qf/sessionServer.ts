import "server-only";

import { createHmac, timingSafeEqual } from "crypto";

import { NextRequest, NextResponse } from "next/server";

import { SESSION_COOKIE_MAX_AGE, getSessionSecret } from "@/lib/config";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const SESSION_COOKIE = "murajaah_session";

/** Unsigned ID cookies used before signed sessions. Never read, only cleared. */
const RETIRED_COOKIES = ["qf_user_id", "qf_app_user_id"];

export interface LinkedSession {
  qfUserId: string;
  appUserId: string;
}

function sign(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(payload).digest();
}

/** Throws when SESSION_SECRET is not configured, so sign-in fails closed. */
export function assertSessionConfigured(): string {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error("SESSION_SECRET must be set to at least 32 characters");
  }
  return secret;
}

export function setSessionCookie(
  response: NextResponse,
  { qfUserId, appUserId }: LinkedSession,
): void {
  const secret = assertSessionConfigured();
  const expiresAt = Date.now() + SESSION_COOKIE_MAX_AGE * 1000;
  const payload = Buffer.from(
    JSON.stringify({ qfUserId, appUserId, expiresAt }),
  ).toString("base64url");

  response.cookies.set(
    SESSION_COOKIE,
    `${payload}.${sign(payload, secret).toString("base64url")}`,
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_COOKIE_MAX_AGE,
    },
  );
  clearRetiredCookies(response);
}

export function clearSessionCookies(response: NextResponse): void {
  response.cookies.delete(SESSION_COOKIE);
  clearRetiredCookies(response);
}

function clearRetiredCookies(response: NextResponse): void {
  RETIRED_COOKIES.forEach((name) => response.cookies.delete(name));
}

/**
 * Returns the signed-in user, or null if the session is missing, altered or
 * expired. This is the only place that may turn a cookie into an identity.
 */
export function readSession(request: NextRequest): LinkedSession | null {
  const secret = getSessionSecret();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!secret || !token) {
    return null;
  }

  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) {
    return null;
  }

  const expected = sign(payload, secret);
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }

  try {
    const { qfUserId, appUserId, expiresAt } = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as Record<string, unknown>;

    if (
      typeof qfUserId !== "string" ||
      !qfUserId ||
      typeof appUserId !== "string" ||
      !appUserId ||
      typeof expiresAt !== "number" ||
      expiresAt <= Date.now()
    ) {
      return null;
    }

    return { qfUserId, appUserId };
  } catch {
    return null;
  }
}

/** The signed-in user's app ID, once confirmed to still exist. */
export async function getLinkedAppUserId(
  request: NextRequest,
): Promise<string | null> {
  const session = readSession(request);
  if (!session) {
    return null;
  }

  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from("app_users")
    .select("id")
    .eq("id", session.appUserId)
    .eq("qf_user_id", session.qfUserId)
    .maybeSingle();

  if (error || !data?.id) {
    return null;
  }

  return data.id as string;
}
