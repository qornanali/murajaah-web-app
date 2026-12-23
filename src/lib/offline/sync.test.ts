import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { murajaahDB, type AyahProgressRow } from "@/lib/offline/db";
import {
  enqueueAyahProgressSync,
  processSyncQueue,
  startBackgroundSync,
} from "@/lib/offline/sync";
import { useReviewStore } from "@/store/reviewStore";

const USER_A = "00000000-0000-4000-8000-00000000000a";
const USER_B = "00000000-0000-4000-8000-00000000000b";

const makeRow = (userId: string, ayahNumber: number): AyahProgressRow => ({
  id: `${userId}-${ayahNumber}`,
  userId,
  surahNumber: 112,
  ayahNumber,
  easeFactor: 2.5,
  interval: 6,
  repetitions: 2,
  nextReviewDate: "2026-01-07T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const fetchMock = vi.fn<typeof fetch>();

const pushedIds = () =>
  fetchMock.mock.calls.map(
    ([, init]) => (JSON.parse(String(init?.body)) as AyahProgressRow).id,
  );

const queued = async () =>
  (await murajaahDB.syncQueue.toArray()).map((item) => ({
    id: item.entityId,
    status: item.status,
    retryCount: item.retryCount,
  }));

describe("sync queue ownership", () => {
  beforeEach(async () => {
    await murajaahDB.syncQueue.clear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends only the active user's ratings and keeps the rest queued", async () => {
    await enqueueAyahProgressSync(makeRow(USER_A, 1));
    await enqueueAyahProgressSync(makeRow(USER_B, 1));

    await processSyncQueue(USER_B);
    expect(pushedIds()).toEqual([`${USER_B}-1`]);
    expect(await queued()).toEqual([
      { id: `${USER_A}-1`, status: "pending", retryCount: 0 },
    ]);

    await processSyncQueue(USER_A);
    expect(pushedIds()).toEqual([`${USER_B}-1`, `${USER_A}-1`]);
    expect(await queued()).toEqual([]);
  });

  it("sends nothing in guest mode, so signed-out items keep their retries", async () => {
    await enqueueAyahProgressSync(makeRow(USER_A, 1));

    const stop = startBackgroundSync("guest-1");
    window.dispatchEvent(new Event("online"));
    await processSyncQueue("guest-1");
    stop();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await queued()).toEqual([
      { id: `${USER_A}-1`, status: "pending", retryCount: 0 },
    ]);
  });

  it("syncs a user who signs in while another user's sync is running", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock.mockImplementationOnce(async () => {
      await gate;
      return new Response("{}", { status: 200 });
    });
    await enqueueAyahProgressSync(makeRow(USER_A, 1));
    await enqueueAyahProgressSync(makeRow(USER_B, 1));

    const syncA = processSyncQueue(USER_A);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const syncB = processSyncQueue(USER_B);
    release();
    await Promise.all([syncA, syncB]);

    expect(pushedIds().sort()).toEqual([`${USER_A}-1`, `${USER_B}-1`]);
    expect(await queued()).toEqual([]);
  });

  it("stops and keeps items when the server reports a different account", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ error: "USER_MISMATCH" }), {
          status: 409,
        }),
    );
    await enqueueAyahProgressSync(makeRow(USER_A, 1));
    await enqueueAyahProgressSync(makeRow(USER_A, 2));

    await processSyncQueue(USER_A);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await queued()).toEqual([
      { id: `${USER_A}-1`, status: "pending", retryCount: 0 },
      { id: `${USER_A}-2`, status: "pending", retryCount: 0 },
    ]);
  });

  it("also sends ratings queued while a sync is running", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock.mockImplementationOnce(async () => {
      await gate;
      return new Response("{}", { status: 200 });
    });
    await enqueueAyahProgressSync(makeRow(USER_A, 1));
    const first = processSyncQueue(USER_A);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await enqueueAyahProgressSync(makeRow(USER_A, 2));
    const second = processSyncQueue(USER_A);
    release();
    await Promise.all([first, second]);

    expect(pushedIds()).toEqual([`${USER_A}-1`, `${USER_A}-2`]);
    expect(await queued()).toEqual([]);
  });

  it("saves a rating without waiting for the network", async () => {
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    const userId = "00000000-0000-4000-8000-00000000000c";
    await useReviewStore
      .getState()
      .rateAyah({ userId, surahNumber: 112, ayahNumber: 1, rating: 3 });
    expect(useReviewStore.getState().isSaving).toBe(false);
  });
});
