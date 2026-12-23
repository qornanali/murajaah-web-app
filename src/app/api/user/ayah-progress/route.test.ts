// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/user/ayah-progress/route";
import { getLinkedAppUserId } from "@/lib/qf/sessionServer";

const db = vi.hoisted(() => ({ upsert: vi.fn() }));

vi.mock("@/lib/qf/sessionServer", () => ({ getLinkedAppUserId: vi.fn() }));
vi.mock("@/lib/supabase/server", () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: null, error: null }),
    upsert: db.upsert,
  };
  return { getSupabaseAdminClient: () => ({ from: () => query }) };
});

const USER_A = "00000000-0000-4000-8000-00000000000a";
const USER_B = "00000000-0000-4000-8000-00000000000b";

const post = (userId: string) =>
  POST(
    new NextRequest("http://localhost/api/user/ayah-progress", {
      method: "POST",
      body: JSON.stringify({
        id: "row-1",
        userId,
        surahNumber: 112,
        ayahNumber: 1,
        easeFactor: 2.5,
        interval: 6,
        repetitions: 2,
        nextReviewDate: "2026-01-07T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    }),
  );

describe("POST /api/user/ayah-progress", () => {
  beforeEach(() => {
    db.upsert.mockReset();
    db.upsert.mockResolvedValue({ error: null });
    vi.mocked(getLinkedAppUserId).mockReset();
    vi.mocked(getLinkedAppUserId).mockResolvedValue(USER_B);
  });

  it("rejects a rating that belongs to another user", async () => {
    const response = await post(USER_A);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "USER_MISMATCH" });
    expect(db.upsert).not.toHaveBeenCalled();
  });

  it("saves the signed-in user's own rating", async () => {
    const response = await post(USER_B);
    expect(response.status).toBe(200);
    expect(db.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: USER_B, surah_number: 112 }),
      expect.anything(),
    );
  });
});
