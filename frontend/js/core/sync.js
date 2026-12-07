/**
 * Network & Offline Outbox Status Monitor.
 */
import { countPendingOutbox, openPosDb } from "./db.js";
import { store } from "./store.js";

export async function initSyncMonitor() {
  await openPosDb().catch(() => null);
  const pending = await countPendingOutbox();
  store.setNetworkStatus({
    online: typeof navigator !== "undefined" ? navigator.onLine : true,
    pendingSyncCount: pending,
  });

  if (typeof window !== "undefined") {
    window.addEventListener("online", async () => {
      const count = await countPendingOutbox();
      store.setNetworkStatus({ online: true, pendingSyncCount: count });
    });
    window.addEventListener("offline", async () => {
      const count = await countPendingOutbox();
      store.setNetworkStatus({ online: false, pendingSyncCount: count });
    });
  }
}
