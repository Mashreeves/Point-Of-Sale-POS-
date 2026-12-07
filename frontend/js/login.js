/**
 * Standalone Login Page Controller (`/login.html`).
 * Supports Password sign-in on any browser and 4–6 digit Cashier PIN sign-in on enrolled devices.
 */
import { renderErrorBox } from "./components/dialog.js";
import { mountKeypad } from "./components/keypad.js";
import { api } from "./core/api.js";
import { getLang, setLang, t } from "./core/i18n.js";
import { applyThemeToDom, store } from "./core/store.js";
import { esc, isValidPin } from "./core/utils.js";

let mode = "password";
let deviceEnrolled = false;

function setMode(nextMode) {
  mode = nextMode;
  const isPin = mode === "pin";
  document.getElementById("tab-pin").classList.toggle("on", isPin);
  document.getElementById("tab-pin").setAttribute("aria-selected", String(isPin));
  document.getElementById("tab-password").classList.toggle("on", !isPin);
  document.getElementById("tab-password").setAttribute("aria-selected", String(!isPin));
  document.getElementById("pin-login-form").hidden = !isPin;
  document.getElementById("password-login-form").hidden = isPin;

  if (isPin) {
    document.getElementById("pin-username").focus();
  } else {
    document.getElementById("pwd-username").focus();
  }
}

function applyTranslations() {
  const lang = getLang();
  document.getElementById("login-lang-btn").textContent = lang.toUpperCase();
  document.getElementById("login-heading").textContent = t("auth.signin_title");
  document.getElementById("tab-pin").textContent = t("auth.tab_pin");
  document.getElementById("tab-password").textContent = t("auth.tab_password");
  document.getElementById("lbl-pwd-user").textContent = t("auth.username");
  document.getElementById("lbl-pin-user").textContent = t("auth.username");
  document.getElementById("lbl-pwd-pass").textContent = t("auth.password");
  document.getElementById("lbl-pin-code").textContent = t("auth.pin");
  document.getElementById("lbl-slug").textContent = t("auth.business_slug");
  document.getElementById("pwd-submit").textContent = t("auth.submit");
  document.getElementById("pin-submit").textContent = t("auth.submit");
}

function updateThemeButton() {
  const th = store.getState().theme;
  document.getElementById("login-theme-btn").textContent =
    th === "dark" ? "Dark" : th === "light" ? "Light" : "Auto";
}

async function initLogin() {
  applyThemeToDom();
  updateThemeButton();
  applyTranslations();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => null);
  }

  // If already signed in via valid HttpOnly refresh cookie, go straight to workspace.
  try {
    await api.auth.refresh();
    window.location.replace("/#/sell");
    return;
  } catch {
    // Expected when not logged in
  }

  mountKeypad(document.getElementById("pin-keypad"), document.getElementById("pin-code"), { maxLength: 6 });

  try {
    const status = await api.auth.deviceStatus();
    const banner = document.getElementById("device-status-banner");
    if (status.enrolled) {
      deviceEnrolled = true;
      store.setDeviceUuid(status.device_uuid);
      banner.hidden = false;
      banner.className = "device-badge";
      banner.innerHTML = `<span><strong>${esc(status.business_name)}</strong> · ${esc(status.branch_name)} · <span class="mono">${esc(status.register_code)}</span></span>`;
      setMode("pin");
    } else {
      deviceEnrolled = false;
      document.getElementById("slug-field").hidden = !status.requires_business_slug;
      setMode("password");
    }
  } catch {
    setMode("password");
  }

  document.getElementById("tab-password").addEventListener("click", () => setMode("password"));
  document.getElementById("tab-pin").addEventListener("click", () => {
    setMode("pin");
    if (!deviceEnrolled) {
      document.getElementById("pin-error").innerHTML = renderErrorBox({
        message: "This browser is not registered as a till device yet.",
        howToFix: "Sign in with an Owner or Manager password first, then enroll this browser under Users & Audit -> Registered Till Devices.",
      });
    }
  });

  document.getElementById("login-lang-btn").addEventListener("click", () => {
    setLang(getLang() === "en" ? "sw" : "en");
    applyTranslations();
  });

  document.getElementById("login-theme-btn").addEventListener("click", () => {
    const order = ["auto", "light", "dark"];
    const next = order[(order.indexOf(store.getState().theme) + 1) % order.length];
    store.setTheme(next);
    updateThemeButton();
  });

  document.getElementById("password-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("pwd-error");
    errEl.innerHTML = "";
    const username = document.getElementById("pwd-username").value.trim();
    const password = document.getElementById("pwd-password").value;
    const businessSlug = document.getElementById("pwd-slug").value.trim();

    if (!username || !password) {
      errEl.innerHTML = renderErrorBox({
        message: "Enter both your username and password.",
        howToFix: "Fill in your staff credentials and press Sign in.",
      });
      return;
    }

    const btn = document.getElementById("pwd-submit");
    btn.disabled = true;
    try {
      const payload = { username, password };
      if (businessSlug) payload.business_slug = businessSlug;
      const res = await api.auth.loginPassword(payload);
      store.applySessionPayload(res);
      window.location.replace("/#/sell");
    } catch (err) {
      if (err.code === "BUSINESS_SLUG_REQUIRED") {
        document.getElementById("slug-field").hidden = false;
      }
      errEl.innerHTML = renderErrorBox(err);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("pin-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("pin-error");
    errEl.innerHTML = "";
    const username = document.getElementById("pin-username").value.trim();
    const pin = document.getElementById("pin-code").value.trim();

    if (!username || !isValidPin(pin)) {
      errEl.innerHTML = renderErrorBox({
        message: "Enter your username and a 4 to 6 digit PIN.",
        howToFix: "Use numeric digits only for your cashier PIN.",
      });
      return;
    }

    const btn = document.getElementById("pin-submit");
    btn.disabled = true;
    try {
      const res = await api.auth.loginPin({ username, pin });
      store.applySessionPayload(res);
      window.location.replace("/#/sell");
    } catch (err) {
      errEl.innerHTML = renderErrorBox(err);
      document.getElementById("pin-code").value = "";
    } finally {
      btn.disabled = false;
    }
  });
}

initLogin();
