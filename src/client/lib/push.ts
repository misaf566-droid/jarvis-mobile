// Web Push subscription. On iPhone this only works for the app installed to the
// Home Screen (iOS 16.4+); in a Safari tab the API is not available.
import { post } from "./api";
import { isStandalone, platform } from "./platform";

export type PushSupport = "supported" | "needs_install" | "unsupported";

export function pushSupport(): PushSupport {
  const has = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (has) return "supported";
  if (platform === "ios" && !isStandalone()) return "needs_install";
  return "unsupported";
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== "supported") return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Ask permission (must be called from a tap) and register this device. */
export async function enablePush(publicKey: string): Promise<void> {
  if (pushSupport() === "needs_install") throw new Error("На iPhone уведомления работают только после установки на экран «Домой»: Поделиться → «На экран Домой».");
  if (pushSupport() !== "supported") throw new Error("Этот браузер не поддерживает push-уведомления.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Уведомления запрещены. Разрешите их в настройках браузера или телефона.");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await post("/api/push/subscribe", { endpoint: json.endpoint, keys: json.keys });
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await post("/api/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}
