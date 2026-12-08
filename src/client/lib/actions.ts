// Carrying out ClientActions on the device. Browsers only let a web app hand off
// to another app through a link, so every action also has a visible button the
// user can tap if the automatic attempt is blocked.
import type { ClientAction } from "../../shared/types";
import { platform } from "./platform";

export type ActionOutcome = "opened" | "unknown" | "blocked";

export function appUrlFor(action: Extract<ClientAction, { type: "open_app" }>): string | null {
  const { ios, android, web } = action.urls;
  if (platform === "ios") return ios ?? web;
  if (platform === "android") return android ?? web;
  return web ?? ios ?? android;
}

/** Watch whether the page lost visibility shortly after a hand-off (= another app opened). */
function watchHandOff(timeout = 1800): Promise<boolean> {
  return new Promise((resolve) => {
    let left = false;
    const onHide = () => {
      if (document.visibilityState === "hidden") left = true;
    };
    const onBlur = () => {
      left = true;
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onBlur);
    window.addEventListener("blur", onBlur);
    window.setTimeout(() => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onBlur);
      window.removeEventListener("blur", onBlur);
      resolve(left);
    }, timeout);
  });
}

function isWebUrl(url: string) {
  return /^https?:\/\//i.test(url);
}

export async function runAction(action: ClientAction): Promise<ActionOutcome> {
  if (action.type === "share") return "blocked"; // the share sheet needs a direct tap
  const url = action.type === "open_app" ? appUrlFor(action) : action.url;
  if (!url) return "blocked";
  if (isWebUrl(url)) {
    const w = window.open(url, "_blank", "noopener,noreferrer");
    // With noopener most browsers return null even on success; treat as unknown.
    return w ? "opened" : "unknown";
  }
  const watcher = watchHandOff();
  try {
    window.location.href = url;
  } catch {
    return "blocked";
  }
  return (await watcher) ? "opened" : "blocked";
}

/** Called from a tap: the most reliable way to open an app or link. */
export function openFromTap(url: string) {
  if (isWebUrl(url)) window.open(url, "_blank", "noopener,noreferrer");
  else window.location.href = url;
}

export async function shareText(text: string, title?: string): Promise<boolean> {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ text, title });
      return true;
    } catch {
      return false;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
