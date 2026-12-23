import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Home from "@/app/(main)/page";
import { getGuestUserId } from "@/lib/guest";
import { murajaahDB } from "@/lib/offline/db";
import { useAuthStore } from "@/store/authStore";
import { useThemeStore } from "@/store/themeStore";
import { useUIStore } from "@/store/uiStore";

const USER = "00000000-0000-4000-8000-00000000000a";
const router = vi.hoisted(() => ({ push: () => undefined }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/packages/api", () => ({
  fetchPublishedMemorizationPackages: async () => [],
  fetchUserPackageEnrollments: async () => ({}),
  setUserPackageEnrollmentStatus: async () => undefined,
}));
vi.mock("@/components/home/HeaderBar", () => ({
  HeaderBar: ({ onSignOut }: { onSignOut: () => void }) => (
    <button onClick={onSignOut}>Sign out</button>
  ),
}));

let tracks: number[];
let pushed: string[];

const tracksKey = () => `murajaah.guest.surahTracks.${getGuestUserId()}`;

beforeEach(async () => {
  await murajaahDB.ayahProgress.clear();
  await murajaahDB.syncQueue.clear();
  window.localStorage.clear();
  window.localStorage.setItem("murajaah.onboarding.seen", "true");
  window.localStorage.setItem("murajaah.locale", "en");
  tracks = [];
  pushed = [];
  useAuthStore.setState({
    user: null,
    isInitialized: true,
    isLoading: false,
    initializeAuth: async () => undefined,
  });
  useUIStore.setState({ hasSeenOnboardingModal: true });
  // jsdom has no matchMedia, which theme detection needs.
  useThemeStore.setState({ initializeTheme: () => undefined });
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      switch (String(input)) {
        case "/api/user/session":
          return Response.json({ linked: true, qfUserId: "q", appUserId: USER });
        case "/api/user/surah-tracks":
          if (init?.method === "POST") tracks.unshift(body.surahNumber);
          return Response.json({ tracks });
        case "/api/user/ayah-progress":
          if (init?.method === "POST") pushed.push(body.userId);
          return Response.json([]);
      }
      return Response.json({});
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const seedGuest = async () => {
  window.localStorage.setItem(tracksKey(), "[112]");
  await murajaahDB.ayahProgress.put({
    id: "guest-row",
    userId: getGuestUserId(),
    surahNumber: 112,
    ayahNumber: 1,
    easeFactor: 2.5,
    interval: 6,
    repetitions: 2,
    nextReviewDate: "2026-01-07T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
};

describe("Home after sign-in", () => {
  it("adds guest progress to the account on request and syncs it", async () => {
    await seedGuest();
    render(<Home />);
    expect((await screen.findByRole("alertdialog")).textContent).toContain(
      "1 ayahs and 1 tracks",
    );

    fireEvent.click(screen.getByRole("button", { name: "Add to my account" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(pushed).toEqual([USER]));
    await waitFor(() => expect(screen.getByText("Al-Ikhlas")).toBeTruthy());
    expect(tracks).toEqual([112]);
  });

  it("waits until onboarding is closed before asking", async () => {
    await seedGuest();
    window.localStorage.removeItem("murajaah.onboarding.seen");
    useUIStore.setState({ hasSeenOnboardingModal: false });
    render(<Home />);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps guest progress separate and does not ask again", async () => {
    await seedGuest();
    render(<Home />);
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Keep separate" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    cleanup();

    render(<Home />);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await murajaahDB.ayahProgress.get("guest-row")).toBeTruthy();
    expect(window.localStorage.getItem(tracksKey())).toBe("[112]");
    expect(tracks).toEqual([]);
  });

  it("does not copy the account's tracks into guest mode on sign-out", async () => {
    tracks = [36];
    render(<Home />);
    await screen.findByText("Ya-Sin");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.queryByText("Ya-Sin")).toBeNull());
    expect(JSON.parse(window.localStorage.getItem(tracksKey()) ?? "[]")).toEqual(
      [],
    );
  });
});
