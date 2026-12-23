"use client";

import { useEffect, useState } from "react";

import { toUserError } from "@/lib/errorHandling";
import {
  importGuestData,
  isKeptSeparate,
  keepSeparate,
  readGuestData,
  type GuestData,
} from "@/lib/guestImport";
import { t, type AppLocale } from "@/lib/i18n";

interface GuestImportPromptProps {
  guestUserId: string;
  userId: string;
  locale: AppLocale;
  onImported: () => void;
}

/** After sign-in, offers to move this device's guest data into the account. */
export function GuestImportPrompt({
  guestUserId,
  userId,
  locale,
  onImported,
}: GuestImportPromptProps) {
  const [data, setData] = useState<GuestData | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void readGuestData(guestUserId).then((found) => {
      if (isCurrent && found && !isKeptSeparate(found, guestUserId, userId)) {
        setData(found);
      }
    });
    return () => {
      isCurrent = false;
      setData(null);
    };
  }, [guestUserId, userId]);

  useEffect(() => {
    if (!data || isImporting) return;
    // Escape only closes the prompt; it is offered again on the next visit.
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setData(null);
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [data, isImporting]);

  if (!data) return null;

  const handleImport = async () => {
    setIsImporting(true);
    setError(null);
    try {
      await importGuestData(guestUserId, userId);
      setData(null);
      onImported();
    } catch (err) {
      setError(toUserError("GUEST-IMPORT-001", err));
    } finally {
      setIsImporting(false);
    }
  };

  const handleKeepSeparate = () => {
    keepSeparate(data, guestUserId, userId);
    setData(null);
  };

  const trackCount = data.surahNumbers.length + data.packages.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-emerald-950/55 p-4 backdrop-blur-sm">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="guest-import-title"
        aria-describedby="guest-import-body"
        className="w-full max-w-sm rounded-[28px] border border-emerald-900/15 bg-white/95 p-6 text-emerald-950 shadow-[0_24px_80px_-40px_rgba(6,78,59,0.65)] dark:border-emerald-100/15 dark:bg-emerald-950/95 dark:text-emerald-100"
      >
        <p id="guest-import-title" className="mb-2 text-base font-semibold">
          {t("guestImport.title", locale)}
        </p>
        <p
          id="guest-import-body"
          className="mb-4 text-sm text-emerald-900/75 dark:text-emerald-100/70"
        >
          {t("guestImport.body", locale)
            .replace("{ayahs}", String(data.rows.length))
            .replace("{tracks}", String(trackCount))}
        </p>
        {error && (
          <p
            role="alert"
            className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2.5">
          <button
            type="button"
            disabled={isImporting}
            onClick={handleKeepSeparate}
            className="rounded-xl border border-emerald-900/15 bg-emerald-900/5 px-4 py-2 text-sm font-semibold text-emerald-900 transition-all duration-200 hover:bg-emerald-900/10 active:scale-95 disabled:opacity-60 dark:border-emerald-100/15 dark:bg-emerald-100/5 dark:text-emerald-100 dark:hover:bg-emerald-100/10"
          >
            {t("guestImport.keepSeparate", locale)}
          </button>
          <button
            type="button"
            autoFocus
            disabled={isImporting}
            onClick={() => void handleImport()}
            className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition-all duration-200 hover:bg-emerald-800 active:scale-95 disabled:opacity-60"
          >
            {t(
              isImporting ? "guestImport.importing" : "guestImport.confirm",
              locale,
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
