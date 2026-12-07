/**
 * Main Application Bootstrap (`/index.html`).
 * Restores session via HttpOnly refresh cookie, renders permission- & business-type-driven
 * navigation, enforces inactivity PIN lock, and mounts modular screens.
 */
import { closeDialog, renderErrorBox } from "./components/dialog.js";
import { mountKeypad } from "./components/keypad.js";
import { toast } from "./components/toast.js";
import { api } from "./core/api.js";
import { getLang, setLang, t } from "./core/i18n.js";
import { resolveAllowedScreens } from "./core/permissions.js";
import { initRouter, navigateCurrentHash, registerRoute } from "./core/router.js";
import { applyThemeToDom, store } from "./core/store.js";
import { initSyncMonitor } from "./core/sync.js";
import { esc } from "./core/utils.js";

import { customersModule } from "./modules/customers/index.js";
import { hospitalityModule } from "./modules/hospitality/index.js";
import { inventoryModule } from "./modules/inventory/index.js";
import { pharmacyModule } from "./modules/pharmacy/index.js";
import { purchasingModule } from "./modules/purchasing/index.js";
import { reportsModule } from "./modules/reports/index.js";
import { sellModule } from "./modules/sell/index.js";
import { servicesModule } from "./modules/services/index.js";
import { settingsModule } from "./modules/settings/index.js";
import { usersModule } from "./modules/users/index.js";

registerRoute("sell", sellModule);
registerRoute("hospitality", hospitalityModule);
registerRoute("pharmacy", pharmacyModule);
registerRoute("services", servicesModule);
registerRoute("inventory", inventoryModule);
registerRoute("purchasing", purchasingModule);
registerRoute("customers", customersModule);
registerRoute("reports", reportsModule);
registerRoute("users", usersModule);
registerRoute("settings", settingsModule);

let lastActivityTs = Date.now();
let lockInterval = null;

function renderChrome() {
  const st = store.getState();
  if (!st.user) return;

  const lockScreen = document.getElementById("lock-screen");
  const appShell = document.getElementById("app-shell");

  if (st.locked) {
    closeDialog();
    appShell.hidden = true;
    lockScreen.hidden = false;
    document.getElementById("lock-title").textContent = t("lock.title");
    document.getElementById("lock-subtitle").textContent = t("lock.subtitle", { name: st.user.full_name });
    document.getElementById("unlock-submit").textContent = t("lock.unlock_btn");
    document.getElementById("switch-user-btn").textContent = t("lock.switch_user");
    return;
  }

  lockScreen.hidden = true;
  appShell.hidden = false;

  document.getElementById("header-biz-badge").textContent = `${st.tenant?.name || "Till"} · ${st.tenant?.business_type || "RETAIL"}`;
  document.getElementById("who-name").textContent = st.user.full_name;
  document.getElementById("who-role").textContent = st.user.role_name || st.user.role;
  document.getElementById("lang-toggle-btn").textContent = getLang().toUpperCase();
  document.getElementById("theme-toggle-btn").textContent = t(`header.theme.${st.theme}`);
  document.getElementById("lock-btn").textContent = t("header.lock");
  document.getElementById("logout-btn").textContent = t("header.logout");

  // Online / Offline sync pill
  const syncPill = document.getElementById("sync-status-pill");
  const syncText = document.getElementById("sync-status-text");
  syncPill.classList.toggle("offline", !st.online);
  if (st.online) {
    syncText.textContent = st.pendingSyncCount > 0 ? `${st.pendingSyncCount} Pending` : t("header.online");
  } else {
    syncText.textContent =
      st.pendingSyncCount > 0 ? `${t("header.offline")} (${st.pendingSyncCount})` : t("header.offline");
  }

  // Branch switcher
  const branchSelect = document.getElementById("branch-switcher");
  if (st.branches.length > 1) {
    branchSelect.hidden = false;
    branchSelect.innerHTML = st.branches
      .map(
        (b) =>
          `<option value="${esc(b.id)}" ${st.activeBranch?.id === b.id ? "selected" : ""}>${esc(b.name)}</option>`
      )
      .join("");
  } else {
    branchSelect.hidden = true;
  }

  // Permission- & Business-Type-driven navigation tabs
  const allowedScreens = resolveAllowedScreens({
    capabilities: st.capabilities,
    enabledModules: st.enabledModules,
  });
  const nav = document.getElementById("nav-tabs");
  nav.innerHTML = allowedScreens
    .map((scr) => {
      const active = st.activeRoute === scr.id ? "on" : "";
      return `<a href="#/${esc(scr.id)}" class="${active}" data-route="${esc(scr.id)}">${esc(t(scr.labelKey))}</a>`;
    })
    .join("");
}

function startInactivityWatcher() {
  const bump = () => {
    if (!store.getState().locked) lastActivityTs = Date.now();
  };
  ["click", "keydown", "mousemove", "touchstart"].forEach((ev) =>
    document.addEventListener(ev, bump, { passive: true })
  );

  clearInterval(lockInterval);
  lockInterval = setInterval(() => {
    const st = store.getState();
    if (!st.user || st.locked) return;
    const limitMs = Math.max(30, Number(st.settings?.inactivity_lock_seconds || 300)) * 1000;
    if (Date.now() - lastActivityTs >= limitMs) {
      lockTill();
    }
  }, 5000);
}

function lockTill() {
  if (!store.getState().user) return;
  store.setLocked(true);
  const input = document.getElementById("unlock-pin");
  input.value = "";
  document.getElementById("unlock-error").innerHTML = "";
  setTimeout(() => input.focus(), 30);
}

function bindShellEvents() {
  document.getElementById("theme-toggle-btn").addEventListener("click", () => {
    const order = ["auto", "light", "dark"];
    const next = order[(order.indexOf(store.getState().theme) + 1) % order.length];
    store.setTheme(next);
  });

  document.getElementById("lang-toggle-btn").addEventListener("click", async () => {
    setLang(getLang() === "en" ? "sw" : "en");
    renderChrome();
    await navigateCurrentHash();
  });

  document.getElementById("branch-switcher").addEventListener("change", async (e) => {
    try {
      await api.auth.refresh(e.target.value);
      toast(`Switched active branch to ${store.getState().activeBranch?.name}.`);
      await navigateCurrentHash();
    } catch (err) {
      toast(err.message);
    }
  });

  document.getElementById("lock-btn").addEventListener("click", lockTill);

  document.getElementById("logout-btn").addEventListener("click", async () => {
    closeDialog();
    await api.auth.logout().catch(() => null);
    store.clearSession();
    window.location.replace("/login.html");
  });

  document.getElementById("switch-user-btn").addEventListener("click", async () => {
    await api.auth.logout().catch(() => null);
    store.clearSession();
    window.location.replace("/login.html");
  });

  document.getElementById("unlock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("unlock-error");
    errEl.innerHTML = "";
    const pin = document.getElementById("unlock-pin").value.trim();
    if (!pin) {
      errEl.innerHTML = renderErrorBox({
        message: "Enter your PIN to unlock.",
        howToFix: "Type your 4–6 digit PIN or click Switch user.",
      });
      return;
    }
    try {
      await api.auth.unlock(pin);
      lastActivityTs = Date.now();
      store.setLocked(false);
      toast("Till unlocked.");
    } catch (err) {
      errEl.innerHTML = renderErrorBox(err);
      document.getElementById("unlock-pin").value = "";
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeDialog();
      return;
    }
    if (store.getState().locked) return;
    if (e.altKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      lockTill();
      return;
    }
    if (e.key === "F2") {
      const search = document.getElementById("pos-search-input");
      if (search) {
        e.preventDefault();
        search.focus();
      }
    }
  });
}

async function boot() {
  applyThemeToDom();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => null);
  }

  mountKeypad(document.getElementById("unlock-keypad"), document.getElementById("unlock-pin"), { maxLength: 6 });

  try {
    await api.auth.refresh();
  } catch {
    window.location.replace("/login.html");
    return;
  }

  await initSyncMonitor();
  store.subscribe(renderChrome);
  bindShellEvents();
  initRouter({
    container: document.getElementById("workspace-view"),
    onDenied: (msg) => toast(msg),
  });

  renderChrome();
  startInactivityWatcher();
  await navigateCurrentHash();
}

boot();
