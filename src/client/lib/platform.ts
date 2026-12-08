export type Platform = "ios" | "android" | "other";

export function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

export const platform = detectPlatform();

export function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

let hapticsOn = true;
export function setHaptics(on: boolean) {
  hapticsOn = on;
}
/** Vibration API works on Android Chrome; iOS Safari ignores it silently. */
export function haptic(kind: "light" | "medium" | "success" | "error" = "light") {
  if (!hapticsOn || !("vibrate" in navigator)) return;
  const pattern = kind === "light" ? 8 : kind === "medium" ? 16 : kind === "success" ? [10, 40, 18] : [30, 40, 30];
  try {
    navigator.vibrate(pattern);
  } catch {
    /* ignore */
  }
}

export function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
