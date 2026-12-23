import {
  GUEST_PACKAGE_STATUS_PREFIX,
  GUEST_SURAH_TRACKS_PREFIX,
} from "@/lib/guest";
import { murajaahDB, type AyahProgressRow } from "@/lib/offline/db";
import {
  enqueueAyahProgressSync,
  hydrateFromServer,
  isNewerProgress,
} from "@/lib/offline/sync";
import {
  fetchPublishedMemorizationPackages,
  fetchUserPackageEnrollments,
  setUserPackageEnrollmentStatus,
} from "@/lib/packages/api";
import type { PackageEnrollmentStatus } from "@/lib/packages/types";
import { fetchQfSessionStatus } from "@/lib/qf/sessionBrowser";
import { toVerseKey } from "@/lib/quranApi";
import { addUserSurahTrack } from "@/lib/surahTracks";

const KEEP_SEPARATE_PREFIX = "murajaah.guest.keepSeparate";
const PACKAGE_STATUSES: unknown[] = ["active", "paused", "completed"];

export interface GuestData {
  rows: AyahProgressRow[];
  surahNumbers: number[];
  packages: Array<[id: string, status: PackageEnrollmentStatus]>;
}

const surahTracksKey = (guestUserId: string) =>
  `${GUEST_SURAH_TRACKS_PREFIX}.${guestUserId}`;
const packageStatusKey = (guestUserId: string) =>
  `${GUEST_PACKAGE_STATUS_PREFIX}.${guestUserId}`;
const keepSeparateKey = (guestUserId: string, userId: string) =>
  `${KEEP_SEPARATE_PREFIX}.${guestUserId}.${userId}`;

function readJson(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

const progressOf = (userId: string) =>
  murajaahDB.ayahProgress.filter((row) => row.userId === userId).toArray();

const verseKeyOf = (row: AyahProgressRow) =>
  toVerseKey(row.surahNumber, row.ayahNumber);

/** Everything saved on this device in guest mode, or null if there is none. */
export async function readGuestData(
  guestUserId: string,
): Promise<GuestData | null> {
  const rows = await progressOf(guestUserId);

  const tracks = readJson(surahTracksKey(guestUserId));
  const surahNumbers = (Array.isArray(tracks) ? tracks : []).filter(
    (value): value is number =>
      Number.isInteger(value) && value >= 1 && value <= 114,
  );

  const packages = Object.entries(
    readJson(packageStatusKey(guestUserId)) ?? {},
  ).filter((entry): entry is [string, PackageEnrollmentStatus] =>
    PACKAGE_STATUSES.includes(entry[1]),
  );

  if (!rows.length && !surahNumbers.length && !packages.length) {
    return null;
  }
  return { rows, surahNumbers, packages };
}

/** Changes whenever guest data does, so new guest activity is offered again. */
function fingerprint({ rows, surahNumbers, packages }: GuestData): string {
  const latest = rows.reduce(
    (max, row) => (row.updatedAt > max ? row.updatedAt : max),
    "",
  );
  return JSON.stringify([rows.length, latest, surahNumbers, packages]);
}

export function isKeptSeparate(
  data: GuestData,
  guestUserId: string,
  userId: string,
): boolean {
  return (
    window.localStorage.getItem(keepSeparateKey(guestUserId, userId)) ===
    fingerprint(data)
  );
}

export function keepSeparate(
  data: GuestData,
  guestUserId: string,
  userId: string,
): void {
  window.localStorage.setItem(
    keepSeparateKey(guestUserId, userId),
    fingerprint(data),
  );
}

/**
 * Moves this device's guest data into the signed-in account. Guest data is
 * deleted only once everything has been saved or queued, so a failure at any
 * point leaves it in place and the import can simply be run again.
 */
export async function importGuestData(
  guestUserId: string,
  userId: string,
): Promise<void> {
  const session = await fetchQfSessionStatus();
  if (session.appUserId !== userId) {
    throw new Error("The signed-in account changed");
  }

  const data = await readGuestData(guestUserId);
  if (!data) {
    return;
  }

  await hydrateFromServer(userId);
  await importTracks(data, userId);
  await importPackages(data, userId);
  await importProgress(guestUserId, userId);

  window.localStorage.removeItem(surahTracksKey(guestUserId));
  window.localStorage.removeItem(packageStatusKey(guestUserId));
}

async function importTracks({ surahNumbers }: GuestData, userId: string) {
  // The account lists its newest track first, so add the oldest one first.
  for (const surahNumber of [...surahNumbers].reverse()) {
    await addUserSurahTrack(userId, surahNumber);
  }
}

async function importPackages({ packages }: GuestData, userId: string) {
  if (packages.length === 0) {
    return;
  }

  const [published, enrolled] = await Promise.all([
    fetchPublishedMemorizationPackages(),
    fetchUserPackageEnrollments(userId),
  ]);
  const publishedIds = new Set(published.map((item) => item.id));

  for (const [packageId, status] of packages) {
    // The server refuses unknown packages, and an existing enrollment wins
    // unless the guest was actively using a package the account had paused.
    const current = enrolled[packageId]?.status;
    const isResumed = current === "paused" && status === "active";
    if (publishedIds.has(packageId) && (!current || isResumed)) {
      await setUserPackageEnrollmentStatus(userId, packageId, status);
    }
  }
}

async function importProgress(guestUserId: string, userId: string) {
  await murajaahDB.transaction(
    "rw",
    murajaahDB.ayahProgress,
    murajaahDB.syncQueue,
    async () => {
      const guestRows = await progressOf(guestUserId);
      const accountRows = new Map(
        (await progressOf(userId)).map((row) => [verseKeyOf(row), row]),
      );

      for (const guestRow of guestRows) {
        const current = accountRows.get(verseKeyOf(guestRow));
        if (current && !isNewerProgress(guestRow, current)) {
          continue;
        }

        const row = {
          ...guestRow,
          userId,
          id: current?.id ?? crypto.randomUUID(),
        };
        accountRows.set(verseKeyOf(row), row);
        await murajaahDB.ayahProgress.put(row);
        await enqueueAyahProgressSync(row);
      }

      await murajaahDB.ayahProgress.bulkDelete(guestRows.map((row) => row.id));
    },
  );
}
