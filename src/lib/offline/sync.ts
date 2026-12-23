import { murajaahDB, type AyahProgressRow } from "./db";
import { isGuestUserId } from "@/lib/guest";

const activeSyncs = new Map<string, Promise<void>>();
const rerunRequested = new Set<string>();

/** The browser is signed in as someone other than the rating's owner. */
class UserMismatchError extends Error {}

function validateAyahProgressRecord(record: AyahProgressRow) {
  if (isGuestUserId(record.userId)) {
    throw new Error("Guest progress is local-only and cannot be synced");
  }

  if (
    !Number.isInteger(record.surahNumber) ||
    record.surahNumber < 1 ||
    record.surahNumber > 114
  ) {
    throw new Error("Invalid surah number in sync payload");
  }

  if (
    !Number.isInteger(record.ayahNumber) ||
    record.ayahNumber < 1 ||
    record.ayahNumber > 300
  ) {
    throw new Error("Invalid ayah number in sync payload");
  }

  if (
    !Number.isFinite(record.easeFactor) ||
    record.easeFactor < 1.3 ||
    record.easeFactor > 3.5
  ) {
    throw new Error("Invalid ease factor in sync payload");
  }

  if (
    !Number.isInteger(record.interval) ||
    record.interval < 0 ||
    record.interval > 36500
  ) {
    throw new Error("Invalid interval in sync payload");
  }

  if (
    !Number.isInteger(record.repetitions) ||
    record.repetitions < 0 ||
    record.repetitions > 10000
  ) {
    throw new Error("Invalid repetitions in sync payload");
  }

  if (Number.isNaN(new Date(record.nextReviewDate).getTime())) {
    throw new Error("Invalid next review date in sync payload");
  }
}

async function pushAyahProgress(record: AyahProgressRow) {
  validateAyahProgressRecord(record);

  const response = await fetch("/api/user/ayah-progress", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(record),
  });

  if (response.status === 409) {
    throw new UserMismatchError("Rating belongs to another user");
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message =
      typeof data.message === "string"
        ? data.message
        : `HTTP ${response.status}`;
    throw new Error(message);
  }
}

export async function hydrateFromServer(userId: string): Promise<void> {
  if (isGuestUserId(userId)) {
    return;
  }

  const response = await fetch("/api/user/ayah-progress");

  if (!response.ok) {
    throw new Error(`Hydration failed: HTTP ${response.status}`);
  }

  const rows: AyahProgressRow[] = await response.json();

  await murajaahDB.transaction("rw", murajaahDB.ayahProgress, async () => {
    for (const row of rows) {
      const current = await murajaahDB.ayahProgress
        .where("[userId+surahNumber+ayahNumber]")
        .equals([userId, row.surahNumber, row.ayahNumber])
        .first();

      if (current && !isNewerProgress(row, current)) {
        continue;
      }
      // Devices give the same ayah different IDs, so replace rather than add.
      if (current) {
        await murajaahDB.ayahProgress.delete(current.id);
      }
      await murajaahDB.ayahProgress.put(row);
    }
  });
}

/** Compares as times: the server and browser format timestamps differently. */
export function isNewerProgress(
  candidate: AyahProgressRow,
  current: AyahProgressRow,
): boolean {
  return Date.parse(candidate.updatedAt) > Date.parse(current.updatedAt);
}

export async function enqueueAyahProgressSync(record: AyahProgressRow) {
  if (isGuestUserId(record.userId)) {
    return;
  }

  const now = new Date().toISOString();

  await murajaahDB.syncQueue.add({
    entity: "ayah_progress",
    entityId: record.id,
    payload: record,
    status: "pending",
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * Sends the given user's queued ratings. Items queued by other users of this
 * browser are left alone until their owner signs in again.
 */
export async function processSyncQueue(userId: string) {
  const running = activeSyncs.get(userId);
  if (running) {
    // Pick up ratings queued since the current pass started.
    rerunRequested.add(userId);
    return running;
  }

  const sync = (async () => {
    do {
      rerunRequested.delete(userId);
      await runSyncPass(userId);
    } while (rerunRequested.has(userId));
  })();

  activeSyncs.set(userId, sync);
  try {
    await sync;
  } finally {
    activeSyncs.delete(userId);
  }
}

async function runSyncPass(userId: string) {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return;
  }

  const pendingItems = await murajaahDB.syncQueue
    .where("status")
    .equals("pending")
    .and((item) => item.payload.userId === userId)
    .sortBy("createdAt");

  for (const item of pendingItems) {
    if (!item.localId) {
      continue;
    }

    await murajaahDB.syncQueue.update(item.localId, {
      status: "syncing",
      updatedAt: new Date().toISOString(),
    });

    try {
      await pushAyahProgress(item.payload);
      await murajaahDB.syncQueue.delete(item.localId);
    } catch (error) {
      if (error instanceof UserMismatchError) {
        // The account changed mid-sync. Not the item's fault, so keep it
        // pending without using a retry; the rest would fail the same way.
        await murajaahDB.syncQueue.update(item.localId, {
          status: "pending",
          updatedAt: new Date().toISOString(),
        });
        break;
      }

      const message =
        error instanceof Error ? error.message : "Unknown sync error";
      await murajaahDB.syncQueue.update(item.localId, {
        status: "failed",
        retryCount: item.retryCount + 1,
        errorMessage: message,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  const failedItems = await murajaahDB.syncQueue
    .where("status")
    .equals("failed")
    .and((item) => item.payload.userId === userId)
    .toArray();

  for (const item of failedItems) {
    if (!item.localId) {
      continue;
    }

    if (item.retryCount >= 3) {
      continue;
    }

    await murajaahDB.syncQueue.update(item.localId, {
      status: "pending",
      updatedAt: new Date().toISOString(),
    });
  }
}

export function startBackgroundSync(userId: string) {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  const onOnline = () => {
    void processSyncQueue(userId);
  };

  window.addEventListener("online", onOnline);

  if (navigator.onLine) {
    void processSyncQueue(userId);
  }

  return () => {
    window.removeEventListener("online", onOnline);
  };
}
