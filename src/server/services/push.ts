import * as webpush from "web-push";
import type { Config } from "../config";
import type { Db } from "../db";
import { kvGet, kvSet } from "../repos/users";
import { addNotification, deletePushSubscription, listPushSubscriptions } from "../repos/inbox";

export interface Notifier {
  publicKey: string | null;
  /** Store the notification in the in-app inbox and send Web Push to every subscribed device. */
  notify(userId: string, n: { title: string; body: string; url?: string | null; source: string; tag?: string }): Promise<{ pushed: number; failed: number; transientError: string | null }>;
}

export async function createNotifier(cfg: Config, db: Db): Promise<Notifier> {
  let publicKey = cfg.vapid.publicKey;
  let privateKey = cfg.vapid.privateKey;
  if (!publicKey || !privateKey) {
    const stored = await kvGet(db, "vapid");
    if (stored) ({ publicKey, privateKey } = JSON.parse(stored));
    else {
      ({ publicKey, privateKey } = webpush.generateVAPIDKeys());
      await kvSet(db, "vapid", JSON.stringify({ publicKey, privateKey }));
    }
  }
  webpush.setVapidDetails(cfg.vapid.subject, publicKey, privateKey);

  return {
    publicKey,
    async notify(userId, n) {
      await db.asUser(userId, (q) => addNotification(q, userId, n));
      const subs = await db.asUser(userId, (q) => listPushSubscriptions(q, userId));
      let pushed = 0;
      let failed = 0;
      let transientError: string | null = null;
      const payload = JSON.stringify({ title: n.title, body: n.body, url: n.url ?? "/", tag: n.tag ?? n.source });
      await Promise.all(
        subs.map(async (s) => {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: "high" });
            pushed++;
          } catch (e) {
            failed++;
            const status = (e as { statusCode?: number }).statusCode ?? 0;
            if (status === 404 || status === 410) {
              // Subscription expired or the user revoked permission: forget it.
              await db.asUser(userId, (q) => deletePushSubscription(q, userId, s.endpoint));
            } else {
              transientError = status ? `push service ${status}` : (e as Error).message;
            }
          }
        }),
      );
      return { pushed, failed, transientError };
    },
  };
}
