import { NextRequest, NextResponse } from "next/server";

import { readSession } from "@/lib/qf/sessionServer";

export async function GET(request: NextRequest) {
  const session = readSession(request);

  return NextResponse.json(
    {
      linked: Boolean(session),
      qfUserId: session?.qfUserId ?? null,
      appUserId: session?.appUserId ?? null,
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
