/**
 * Permission- and Business-Type-Aware Hash Router (`#/sell`, `#/users`, `#/settings`, etc.).
 */
import { t } from "./i18n.js";
import { resolveAllowedScreens } from "./permissions.js";
import { store } from "./store.js";

const routes = new Map();
let onDeniedCallback = null;
let mountContainer = null;

export function registerRoute(routeId, moduleHandler) {
  routes.set(routeId, moduleHandler);
}

export function initRouter({ container, onDenied }) {
  mountContainer = container;
  onDeniedCallback = onDenied;
  window.addEventListener("hashchange", () => navigateCurrentHash());
}

export async function navigateTo(routeId) {
  const targetHash = `#/${routeId}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  } else {
    await navigateCurrentHash();
  }
}

export async function navigateCurrentHash() {
  const st = store.getState();
  if (!st.user || !mountContainer) return;

  const allowedScreens = resolveAllowedScreens({
    capabilities: st.capabilities,
    enabledModules: st.enabledModules,
  });
  const allowedIds = allowedScreens.map((s) => s.id);
  const fallbackId = allowedIds[0] || "sell";

  const rawHash = (window.location.hash || "").replace(/^#\/?/, "").split("?")[0].trim();
  const requested = rawHash || fallbackId;

  if (!allowedIds.includes(requested)) {
    if (rawHash && onDeniedCallback) {
      onDeniedCallback(t("route.denied"));
    }
    if (window.location.hash !== `#/${fallbackId}`) {
      window.location.hash = `#/${fallbackId}`;
      return;
    }
  }

  const activeId = allowedIds.includes(requested) ? requested : fallbackId;
  store.setActiveRoute(activeId);

  const handler = routes.get(activeId);
  if (handler && typeof handler.render === "function") {
    await handler.render(mountContainer);
  }
}
