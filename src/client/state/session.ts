import { create } from "zustand";
import type { Capabilities, MeResponse, Profile, User } from "../../shared/types";
import { ApiError, get, patch, post, setSessionRecovery } from "../lib/api";
import { localTimezone, setHaptics } from "../lib/platform";

type Status = "loading" | "ready" | "error";

interface SessionState {
  status: Status;
  error: string | null;
  user: User | null;
  profile: Profile | null;
  capabilities: Capabilities | null;
  boot(): Promise<void>;
  apply(me: MeResponse): void;
  setProfile(p: Profile): void;
  updateProfile(patch: DeepPartial<Profile>): Promise<Profile>;
  logout(): Promise<void>;
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object | null ? DeepPartial<T[K]> | null : T[K] };

function applyAppearance(p: Profile) {
  const root = document.documentElement;
  root.dataset.accent = p.appearance.accent;
  root.dataset.motion = p.appearance.motion;
  root.lang = p.language;
  setHaptics(p.appearance.haptics);
}

let guestInFlight: Promise<void> | null = null;

export const useSession = create<SessionState>((set, getState) => ({
  status: "loading",
  error: null,
  user: null,
  profile: null,
  capabilities: null,

  async boot() {
    set({ status: "loading", error: null });
    try {
      let me: MeResponse;
      try {
        me = await get<MeResponse>("/api/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) me = await post<MeResponse>("/api/auth/guest", { timezone: localTimezone() });
        else throw e;
      }
      getState().apply(me);
      // Keep the profile timezone in sync with the device (travel, first run as UTC).
      const tz = localTimezone();
      if (me.profile.timezone !== tz && tz !== "UTC") void getState().updateProfile({ timezone: tz });
    } catch (e) {
      set({ status: "error", error: (e as Error).message });
    }
  },

  apply(me) {
    applyAppearance(me.profile);
    set({ status: "ready", user: me.user, profile: me.profile, capabilities: me.capabilities, error: null });
  },

  setProfile(p) {
    applyAppearance(p);
    set({ profile: p });
  },

  async updateProfile(p) {
    const prev = getState().profile;
    const next = await patch<Profile>("/api/profile", p);
    getState().setProfile(next);
    void prev;
    return next;
  },

  async logout() {
    await post("/api/auth/logout");
    set({ user: null, profile: null });
    await getState().boot();
  },
}));

setSessionRecovery(async () => {
  if (!guestInFlight) {
    guestInFlight = post<MeResponse>("/api/auth/guest", { timezone: localTimezone() })
      .then((me) => useSession.getState().apply(me))
      .finally(() => {
        guestInFlight = null;
      });
  }
  await guestInFlight;
});

export const useProfile = () => useSession((s) => s.profile!);
export const useCaps = () => useSession((s) => s.capabilities!);
