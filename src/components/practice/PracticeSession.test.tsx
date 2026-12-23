import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PracticeSession from "@/components/practice/PracticeSession";
import { getGuestUserId } from "@/lib/guest";
import { murajaahDB } from "@/lib/offline/db";
import { fetchQfSessionStatus } from "@/lib/qf/sessionBrowser";
import { checkBookmarkStatus } from "@/lib/qf/userBrowser";
import { fetchAyahByKey } from "@/lib/quranApi";
import { useAuthStore } from "@/store/authStore";
import { useReviewStore } from "@/store/reviewStore";

const router = vi.hoisted(() => ({ push: () => undefined }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/packages/api", () => ({
  fetchPublishedMemorizationPackages: async () => [],
}));
vi.mock("@/lib/qf/sessionBrowser", () => ({ fetchQfSessionStatus: vi.fn() }));
vi.mock("@/lib/qf/userBrowser", () => ({
  checkBookmarkStatus: vi.fn(),
  createBookmarkForVerse: vi.fn(),
  deleteBookmarkForVerse: vi.fn(),
}));
vi.mock("@/lib/quranApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quranApi")>()),
  fetchAyahByKey: vi.fn(),
}));

const LINKED_USER_ID = "00000000-0000-4000-8000-000000000001";
const SEEDED_AT = "2020-01-01T00:00:00.000Z";

type Ayah = Awaited<ReturnType<typeof fetchAyahByKey>>;

const makeAyah = (verseKey: string): Ayah => {
  const [surahNumber, ayahNumber] = verseKey.split(":").map(Number);
  return {
    surahNumber,
    ayahNumber,
    textUthmani: `text ${verseKey}`,
  } as Ayah;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Seeds ayahs 112:1..count as due, in order, each with a distinct interval. */
async function seedDue(userId: string, count: number) {
  await murajaahDB.ayahProgress.bulkPut(
    Array.from({ length: count }, (_, index) => ({
      id: `row-${index + 1}`,
      userId,
      surahNumber: 112,
      ayahNumber: index + 1,
      easeFactor: 2.5,
      interval: 10 * (index + 1),
      repetitions: 3,
      nextReviewDate: `2020-01-0${index + 1}T00:00:00.000Z`,
      updatedAt: SEEDED_AT,
    })),
  );
}

const ratedIds = async () =>
  (await murajaahDB.ayahProgress.toArray())
    .filter((row) => row.updatedAt !== SEEDED_AT)
    .map((row) => row.id)
    .sort();

const goodButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: /^Good/ });

const waitForAyah = (ayahNumber: number) =>
  waitFor(() => {
    expect(screen.getByText(`Al-Ikhlas · Ayah ${ayahNumber}`)).toBeTruthy();
    expect(goodButton().disabled).toBe(false);
  });

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

describe("PracticeSession rating guard", () => {
  beforeEach(async () => {
    await murajaahDB.ayahProgress.clear();
    await murajaahDB.syncQueue.clear();
    useAuthStore.setState({
      user: null,
      isInitialized: true,
      initializeAuth: async () => undefined,
    });
    useReviewStore.setState({
      dueQueue: [],
      sessionRelearnQueue: [],
      latestProgress: null,
      isSaving: false,
    });
    vi.mocked(fetchAyahByKey).mockReset();
    vi.mocked(fetchAyahByKey).mockImplementation(async (key) => makeAyah(key));
    vi.mocked(checkBookmarkStatus).mockReset();
    vi.mocked(fetchQfSessionStatus).mockReset();
    vi.mocked(fetchQfSessionStatus).mockResolvedValue({
      linked: false,
      qfUserId: null,
      appUserId: null,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("saves one rating per ayah when tapped repeatedly while the next loads", async () => {
    const second = deferred<Ayah>();
    vi.mocked(fetchAyahByKey).mockImplementation((key) =>
      key === "112:2" ? second.promise : Promise.resolve(makeAyah(key)),
    );
    await seedDue(getGuestUserId(), 3);
    render(<PracticeSession kind="all" id="due" />);
    await waitForAyah(1);

    fireEvent.click(goodButton());
    await waitFor(() =>
      expect(fetchAyahByKey).toHaveBeenCalledWith("112:2"),
    );
    await settle();
    const first = await murajaahDB.ayahProgress.get("row-1");

    expect(goodButton().disabled).toBe(true);
    fireEvent.click(goodButton());
    fireEvent.click(goodButton());
    await settle();

    expect(await murajaahDB.ayahProgress.get("row-1")).toEqual(first);
    expect(await ratedIds()).toEqual(["row-1"]);

    second.resolve(makeAyah("112:2"));
    await waitForAyah(2);
    fireEvent.click(goodButton());
    await waitForAyah(3);
    expect(await ratedIds()).toEqual(["row-1", "row-2"]);
  });

  it("disables rating after a failed load and retries the same ayah", async () => {
    let failSecond = true;
    vi.mocked(fetchAyahByKey).mockImplementation(async (key) => {
      if (key === "112:2" && failSecond) throw new Error("offline");
      return makeAyah(key);
    });
    await seedDue(getGuestUserId(), 2);
    render(<PracticeSession kind="all" id="due" />);
    await waitForAyah(1);

    fireEvent.click(goodButton());
    const retry = await screen.findByRole("button", { name: /retry|try again/i });
    expect(goodButton().disabled).toBe(true);
    fireEvent.click(goodButton());
    await settle();
    expect(await ratedIds()).toEqual(["row-1"]);

    failSecond = false;
    fireEvent.click(retry);
    await waitForAyah(2);
  });

  it.each(["hangs", "fails"])(
    "keeps rating available when the bookmark check %s",
    async (outcome) => {
      vi.mocked(fetchQfSessionStatus).mockResolvedValue({
        linked: true,
        qfUserId: "qf-user",
        appUserId: LINKED_USER_ID,
      });
      vi.mocked(checkBookmarkStatus).mockImplementation(() =>
        outcome === "hangs"
          ? new Promise(() => undefined)
          : Promise.reject(new Error("unavailable")),
      );
      await seedDue(LINKED_USER_ID, 2);
      render(<PracticeSession kind="all" id="due" />);

      await waitForAyah(1);
      await waitFor(() => expect(checkBookmarkStatus).toHaveBeenCalled());
      await settle();
      expect(goodButton().disabled).toBe(false);
    },
  );

  it("ignores a slow response for an ayah that undo has left", async () => {
    const second = deferred<Ayah>();
    vi.mocked(fetchAyahByKey).mockImplementation((key) =>
      key === "112:2" ? second.promise : Promise.resolve(makeAyah(key)),
    );
    await seedDue(getGuestUserId(), 2);
    render(<PracticeSession kind="all" id="due" />);
    await waitForAyah(1);

    fireEvent.click(goodButton());
    await waitFor(() =>
      expect(fetchAyahByKey).toHaveBeenCalledWith("112:2"),
    );
    fireEvent.click(await screen.findByRole("button", { name: /undo/i }));
    await settle();
    await waitForAyah(1);

    second.resolve(makeAyah("112:2"));
    await settle();
    await waitForAyah(1);
    expect(await ratedIds()).toEqual([]);
  });

  it("waits for the ayah's own progress before allowing a rating", async () => {
    await seedDue(getGuestUserId(), 2);
    const original = useReviewStore.getState().loadAyahProgress;
    const gate = deferred<void>();
    useReviewStore.setState({
      loadAyahProgress: async (userId, surahNumber, ayahNumber) => {
        if (ayahNumber === 2) await gate.promise;
        return original(userId, surahNumber, ayahNumber);
      },
    });

    try {
      render(<PracticeSession kind="all" id="due" />);
      await waitForAyah(1);
      fireEvent.click(goodButton());
      await screen.findByText("Al-Ikhlas · Ayah 2");
      await settle();
      expect(goodButton().disabled).toBe(true);

      gate.resolve();
      await waitForAyah(2);
      expect(useReviewStore.getState().latestProgress?.id).toBe("row-2");
    } finally {
      useReviewStore.setState({ loadAyahProgress: original });
    }
  });

  it("previews the saved schedule and does not extend it on a retry", async () => {
    await seedDue(getGuestUserId(), 2);
    render(<PracticeSession kind="all" id="due" />);
    await waitForAyah(1);
    fireEvent.click(
      screen.getByRole("button", { name: /What do these mean/ }),
    );
    // Each date shows twice: in the guide and under its button.
    expect(screen.getAllByText(/in 12 days/)).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: /^Hard/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip ahead" }));
    await settle();
    await waitForAyah(1);
    const afterHard = await murajaahDB.ayahProgress.get("row-1");
    expect(afterHard).toMatchObject({ interval: 12, easeFactor: 2.36 });
    // Hard, Good and Easy all keep the date set by the first rating.
    expect(screen.getAllByText(/in 12 days/)).toHaveLength(6);

    fireEvent.click(goodButton());
    await waitForAyah(2);
    expect(await murajaahDB.ayahProgress.get("row-1")).toMatchObject({
      interval: 12,
      easeFactor: 2.36,
      repetitions: 3,
    });
  });
});
