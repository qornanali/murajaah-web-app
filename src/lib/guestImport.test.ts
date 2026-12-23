import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  importGuestData,
  isKeptSeparate,
  keepSeparate,
  readGuestData,
} from "@/lib/guestImport";
import { murajaahDB, type AyahProgressRow } from "@/lib/offline/db";
import { fetchPublishedMemorizationPackages } from "@/lib/packages/api";

vi.mock("@/lib/packages/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/packages/api")>()),
  fetchPublishedMemorizationPackages: vi.fn(),
}));

const GUEST = "guest-1";
const USER = "00000000-0000-4000-8000-00000000000a";
const TRACKS_KEY = `murajaah.guest.surahTracks.${GUEST}`;
const PACKAGES_KEY = `murajaah.guest.packageStatus.${GUEST}`;

const makeRow = (
  userId: string,
  ayahNumber: number,
  day: number,
  id = `${userId}-${ayahNumber}`,
): AyahProgressRow => ({
  id,
  userId,
  surahNumber: 112,
  ayahNumber,
  easeFactor: 2.5,
  interval: day,
  repetitions: 2,
  nextReviewDate: "2026-02-01T00:00:00.000Z",
  updatedAt: `2026-01-0${day}T00:00:00.000Z`,
});

/** A minimal account API. Entries in `failing` answer 500. */
const server = {
  sessionUser: USER as string | null,
  progress: [] as AyahProgressRow[],
  tracks: [] as number[],
  enrollments: {} as Record<string, string>,
  failing: new Set<string>(),
};

const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const path = String(input).replace("/api/user/", "");
  if (server.failing.has(path)) return new Response("{}", { status: 500 });
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  switch (path) {
    case "session":
      return Response.json({ linked: true, appUserId: server.sessionUser });
    case "ayah-progress":
      return Response.json(server.progress);
    case "surah-tracks":
      if (!server.tracks.includes(body.surahNumber))
        server.tracks.unshift(body.surahNumber);
      return Response.json({ ok: true });
    case "package-enrollments":
      if (init?.method === "PUT") {
        server.enrollments[body.packageId] = body.status;
        return Response.json({ ok: true });
      }
      return Response.json({
        rows: Object.entries(server.enrollments).map(([package_id, status]) => ({
          package_id,
          status,
          daily_new_target: 0,
        })),
      });
  }
  return new Response("{}", { status: 404 });
});

const rowsOf = async (userId: string) =>
  (await murajaahDB.ayahProgress.toArray())
    .filter((row) => row.userId === userId)
    .sort((a, b) => a.ayahNumber - b.ayahNumber);

const seedGuest = async () => {
  await murajaahDB.ayahProgress.bulkPut([
    makeRow(GUEST, 1, 5),
    makeRow(GUEST, 2, 5),
  ]);
  window.localStorage.setItem(TRACKS_KEY, "[36,18]");
  window.localStorage.setItem(PACKAGES_KEY, '{"p1":"active"}');
};

describe("guest import", () => {
  beforeEach(async () => {
    await murajaahDB.ayahProgress.clear();
    await murajaahDB.syncQueue.clear();
    window.localStorage.clear();
    Object.assign(server, {
      sessionUser: USER,
      progress: [],
      tracks: [],
      enrollments: {},
      failing: new Set(),
    });
    vi.mocked(fetchPublishedMemorizationPackages).mockResolvedValue(
      ["p1", "p2", "p3"].map((id) => ({ id })) as Awaited<
        ReturnType<typeof fetchPublishedMemorizationPackages>
      >,
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("moves progress, tracks and packages and queues the ayahs", async () => {
    await seedGuest();
    await importGuestData(GUEST, USER);

    const rows = await rowsOf(USER);
    expect(rows.map((row) => [row.ayahNumber, row.interval])).toEqual([
      [1, 5],
      [2, 5],
    ]);
    const queue = await murajaahDB.syncQueue.toArray();
    expect(queue.map((item) => item.payload)).toEqual(rows);
    expect(server.tracks).toEqual([36, 18]);
    expect(server.enrollments).toEqual({ p1: "active" });
    expect(await readGuestData(GUEST)).toBeNull();
  });

  it("keeps the newest record per ayah without duplicates", async () => {
    await murajaahDB.ayahProgress.bulkPut([
      makeRow(GUEST, 1, 5),
      makeRow(GUEST, 2, 3),
      makeRow(GUEST, 3, 3),
      // Ayah 2 is newer in the account; ayah 3 only on the server.
      makeRow(USER, 1, 4),
      makeRow(USER, 2, 6),
    ]);
    server.progress = [
      makeRow(USER, 1, 2, "server-1"),
      makeRow(USER, 3, 7, "server-3"),
    ];

    await importGuestData(GUEST, USER);

    expect(
      (await rowsOf(USER)).map((row) => [row.id, row.ayahNumber, row.interval]),
    ).toEqual([
      [`${USER}-1`, 1, 5],
      [`${USER}-2`, 2, 6],
      ["server-3", 3, 7],
    ]);
    const queue = await murajaahDB.syncQueue.toArray();
    expect(queue.map((item) => item.payload.ayahNumber)).toEqual([1]);
  });

  it("does not downgrade packages or add unknown ones", async () => {
    window.localStorage.setItem(
      PACKAGES_KEY,
      '{"p1":"active","p2":"active","p3":"paused","gone":"active"}',
    );
    server.enrollments = { p1: "completed", p2: "paused", p3: "active" };
    await importGuestData(GUEST, USER);
    expect(server.enrollments).toEqual({
      p1: "completed",
      p2: "active",
      p3: "active",
    });
  });

  it.each(["ayah-progress", "surah-tracks", "package-enrollments"])(
    "leaves guest data intact when %s fails, and can be retried",
    async (path) => {
      await seedGuest();
      const before = await readGuestData(GUEST);
      server.failing.add(path);

      await expect(importGuestData(GUEST, USER)).rejects.toThrow();
      expect(await readGuestData(GUEST)).toEqual(before);
      expect(await murajaahDB.syncQueue.count()).toBe(0);

      server.failing.clear();
      await importGuestData(GUEST, USER);
      expect(await rowsOf(USER)).toHaveLength(2);
      expect(server.tracks).toEqual([36, 18]);
    },
  );

  it("rolls back when saving fails partway", async () => {
    await seedGuest();
    const before = await readGuestData(GUEST);
    const add = vi
      .spyOn(murajaahDB.syncQueue, "add")
      .mockRejectedValue(new Error("storage full"));

    await expect(importGuestData(GUEST, USER)).rejects.toThrow("storage full");
    add.mockRestore();

    expect(await readGuestData(GUEST)).toEqual(before);
    expect(await rowsOf(USER)).toEqual([]);
  });

  it("does nothing when repeated", async () => {
    await seedGuest();
    await importGuestData(GUEST, USER);
    const after = await rowsOf(USER);
    await importGuestData(GUEST, USER);
    expect(await rowsOf(USER)).toEqual(after);
    expect(await murajaahDB.syncQueue.count()).toBe(2);
  });

  it("refuses when another account is signed in", async () => {
    await seedGuest();
    server.sessionUser = "someone-else";
    await expect(importGuestData(GUEST, USER)).rejects.toThrow(/account/);
    expect(await rowsOf(GUEST)).toHaveLength(2);
    expect(server.tracks).toEqual([]);
  });

  it("remembers a refusal per account until guest data changes", async () => {
    await seedGuest();
    const data = (await readGuestData(GUEST))!;
    keepSeparate(data, GUEST, USER);
    expect(isKeptSeparate(data, GUEST, USER)).toBe(true);
    expect(isKeptSeparate(data, GUEST, "another-user")).toBe(false);

    await murajaahDB.ayahProgress.put(makeRow(GUEST, 3, 6));
    expect(isKeptSeparate((await readGuestData(GUEST))!, GUEST, USER)).toBe(
      false,
    );
  });

  it("ignores empty or damaged guest storage", async () => {
    window.localStorage.setItem(TRACKS_KEY, "[]");
    window.localStorage.setItem(PACKAGES_KEY, "{}");
    expect(await readGuestData(GUEST)).toBeNull();
    window.localStorage.setItem(TRACKS_KEY, "{broken");
    window.localStorage.setItem(PACKAGES_KEY, '{"p1":"nonsense"}');
    expect(await readGuestData(GUEST)).toBeNull();
  });
});
