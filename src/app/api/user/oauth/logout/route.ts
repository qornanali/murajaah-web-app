import { NextResponse } from "next/server";

import { QF_OAUTH_COOKIES } from "@/lib/qf/oauth";
import { clearSessionCookies } from "@/lib/qf/sessionServer";

export async function POST() {
  const response = NextResponse.json({ ok: true }, { status: 200 });

  clearSessionCookies(response);
  response.cookies.delete(QF_OAUTH_COOKIES.state);
  response.cookies.delete(QF_OAUTH_COOKIES.nonce);
  response.cookies.delete(QF_OAUTH_COOKIES.codeVerifier);

  return response;
}
