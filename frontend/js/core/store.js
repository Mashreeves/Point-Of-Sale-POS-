/**
 * Reactive In-Memory State Store.
 * Security Rule: Access JWT is held ONLY in JS memory (never written to localStorage).
 */

const THEME_KEY = "till_theme";
const DEVICE_UUID_KEY = "till_device_uuid";

function readStorage(key, fallback) {
  try {
    return globalThis.localStorage?.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, val) {
  try {
    if (val === null || val === undefined) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, val);
  } catch {
    // Ignore in headless/Node environments
  }
}

const state = {
  accessToken: null,
  user: null,
  tenant: null,
  activeBranch: null,
  branches: [],
  settings: null,
  enabledModules: {},
  capabilities: new Set(),
  device: null,
  deviceUuid: readStorage(DEVICE_UUID_KEY, ""),
  locked: false,
  theme: readStorage(THEME_KEY, "auto"),
  online: typeof navigator !== "undefined" ? navigator.onLine : true,
  pendingSyncCount: 0,
  activeRoute: "sell",
};

const subscribers = new Set();

export const store = {
  getState() {
    return state;
  },

  subscribe(listener) {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
  },

  emit() {
    for (const fn of subscribers) fn(state);
  },

  applySessionPayload(payload) {
    if (payload.access_token) {
      state.accessToken = payload.access_token;
    }
    state.user = payload.user || null;
    state.tenant = payload.tenant || null;
    state.activeBranch = payload.active_branch || null;
    state.branches = payload.branches || [];
    state.settings = payload.settings || null;
    state.enabledModules = payload.enabled_modules || payload.tenant?.resolved_modules || {};
    state.capabilities = new Set(payload.capabilities || []);
    state.device = payload.device || null;
    if (payload.device?.device_uuid) {
      state.deviceUuid = payload.device.device_uuid;
      writeStorage(DEVICE_UUID_KEY, payload.device.device_uuid);
    }
    state.locked = false;
    this.emit();
  },

  clearSession() {
    state.accessToken = null;
    state.user = null;
    state.tenant = null;
    state.activeBranch = null;
    state.branches = [];
    state.settings = null;
    state.enabledModules = {};
    state.capabilities = new Set();
    state.locked = false;
    this.emit();
  },

  setDeviceUuid(uuid) {
    state.deviceUuid = uuid || "";
    writeStorage(DEVICE_UUID_KEY, state.deviceUuid || null);
    this.emit();
  },

  setLocked(locked) {
    state.locked = Boolean(locked);
    this.emit();
  },

  setTheme(theme) {
    const next = ["auto", "light", "dark"].includes(theme) ? theme : "auto";
    state.theme = next;
    writeStorage(THEME_KEY, next);
    applyThemeToDom(next);
    this.emit();
  },

  setNetworkStatus({ online, pendingSyncCount }) {
    if (typeof online === "boolean") state.online = online;
    if (typeof pendingSyncCount === "number") state.pendingSyncCount = pendingSyncCount;
    this.emit();
  },

  setActiveRoute(routeId) {
    state.activeRoute = routeId;
    this.emit();
  },
};

export function applyThemeToDom(theme = state.theme) {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  if (theme === "light" || theme === "dark") {
    root.setAttribute("data-theme", theme);
  } else {
    root.removeAttribute("data-theme");
  }
}
