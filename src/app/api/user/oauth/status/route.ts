import { NextRequest, NextResponse } from "next/server";

import { clearSessionCookies, readSession } from "@/lib/qf/sessionServer";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { TOKEN_EXPIRY_SOON_MS } from "@/lib/config";

function toNotLinked() {
  const response = NextResponse.json({ linked: false }, { status: 200 });
  clearSessionCookies(response);
  return response;
}

export async function GET(request: NextRequest) {
  const session = readSession(request);

  if (!session) {
    return NextResponse.json({ linked: false }, { status: 200 });
  }

  try {
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("qf_user_identities")
      .select("qf_user_id, access_token_expires_at")
      .eq("qf_user_id", session.qfUserId)
      .maybeSingle();

    if (error || !data) {
      return toNotLinked();
    }

    const expiresAtMs = Date.parse(data.access_token_expires_at as string);
    const expiresSoon = Number.isFinite(expiresAtMs)
      ? expiresAtMs - Date.now() < TOKEN_EXPIRY_SOON_MS
      : true;

    return NextResponse.json(
      {
        linked: true,
        qfUserId: session.qfUserId,
        appUserId: session.appUserId,
        expiresSoon,
      },
      { status: 200 },
    );
  } catch {
    return toNotLinked();
  }
}
