/**
 * Single Fetch Wrapper for `/api/v1/`
 * - Injects in-memory Bearer token, `X-Branch-ID`, `X-Device-ID`, `Accept-Language`, and `Idempotency-Key`
 * - Performs automatic single-flight token refresh on HTTP 401 `TOKEN_EXPIRED`
 * - Normalizes backend error envelopes and offline network errors into plain-language `ApiError`
 */
import { getLang } from "./i18n.js";
import { store } from "./store.js";
import { uuidv4 } from "./utils.js";

export class ApiError extends Error {
  constructor(message, { code = "API_ERROR", howToFix = "", status = 0, fieldErrors = {}, requestId = "" } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.howToFix = howToFix;
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.requestId = requestId;
  }
}

let refreshPromise = null;

async function refreshAccessToken(branchIdOverride = null) {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const headers = {
      "Content-Type": "application/json",
      "Accept-Language": getLang(),
    };
    const st = store.getState();
    if (st.deviceUuid) headers["X-Device-ID"] = st.deviceUuid;
    const targetBranch = branchIdOverride || st.activeBranch?.id;
    if (targetBranch) headers["X-Branch-ID"] = targetBranch;

    const res = await fetch("/api/v1/auth/refresh/", {
      method: "POST",
      credentials: "same-origin",
      headers,
      body: JSON.stringify(targetBranch ? { branch_id: targetBranch } : {}),
    });
    if (!res.ok) {
      store.clearSession();
      throw new ApiError("Your session has ended.", {
        code: "SESSION_EXPIRED",
        howToFix: "Sign in again to continue.",
        status: res.status,
      });
    }
    const payload = await res.json();
    store.applySessionPayload(payload);
    return payload;
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

export async function apiRequest(path, { method = "GET", body = undefined, idempotencyKey = null, skipAuth = false } = {}) {
  const upperMethod = method.toUpperCase();
  const st = store.getState();
  const headers = {
    Accept: "application/json",
    "Accept-Language": getLang(),
  };

  if (body !== undefined && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }
  if (!skipAuth && st.accessToken) {
    headers.Authorization = `Bearer ${st.accessToken}`;
  }
  if (st.activeBranch?.id) {
    headers["X-Branch-ID"] = st.activeBranch.id;
  }
  if (st.deviceUuid) {
    headers["X-Device-ID"] = st.deviceUuid;
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(upperMethod)) {
    headers["Idempotency-Key"] = idempotencyKey || uuidv4();
  }

  const execFetch = () =>
    fetch(`/api/v1/${path.replace(/^\/+/, "")}`, {
      method: upperMethod,
      credentials: "same-origin",
      headers,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });

  let res;
  try {
    res = await execFetch();
  } catch {
    throw new ApiError("Cannot reach the Till server right now.", {
      code: "NETWORK_OFFLINE",
      howToFix: "Check your internet or Wi-Fi connection. Offline counter queueing activates in Sell mode.",
      status: 0,
    });
  }

  if (res.status === 401 && !skipAuth && !path.startsWith("auth/")) {
    try {
      await refreshAccessToken();
      headers.Authorization = `Bearer ${store.getState().accessToken}`;
      res = await execFetch();
    } catch (refreshErr) {
      throw refreshErr;
    }
  }

  if (res.status === 204) return null;

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errObj = data?.error || {};
    throw new ApiError(errObj.message || "The request could not be completed.", {
      code: errObj.code || "HTTP_ERROR",
      howToFix: errObj.how_to_fix || "Check your inputs and try again.",
      status: res.status,
      fieldErrors: errObj.field_errors || {},
      requestId: errObj.request_id || "",
    });
  }

  return data;
}

export const api = {
  health: () => apiRequest("health/", { skipAuth: true }),
  auth: {
    deviceStatus: () => apiRequest("auth/device-status/", { skipAuth: true }),
    loginPassword: (payload) => apiRequest("auth/login/", { method: "POST", body: payload, skipAuth: true }),
    loginPin: (payload) => apiRequest("auth/pin-login/", { method: "POST", body: payload, skipAuth: true }),
    refresh: (branchId = null) => refreshAccessToken(branchId),
    me: () => apiRequest("auth/me/"),
    unlock: (pin) => apiRequest("auth/unlock/", { method: "POST", body: { pin } }),
    logout: () => apiRequest("auth/logout/", { method: "POST" }),
    overrideToken: (payload) => apiRequest("auth/override-token/", { method: "POST", body: payload }),
  },
  tenant: {
    getProfile: () => apiRequest("tenant/profile/"),
    updateProfile: (patch) => apiRequest("tenant/profile/", { method: "PATCH", body: patch }),
    getSettings: (branchId = "") => apiRequest(`tenant/settings/${branchId ? `?branch_id=${branchId}` : ""}`),
    updateSettings: (patch, branchId = "") =>
      apiRequest(`tenant/settings/${branchId ? `?branch_id=${branchId}` : ""}`, { method: "PATCH", body: patch }),
  },
  branches: {
    list: (includeInactive = false) =>
      apiRequest(`branches/${includeInactive ? "?include_inactive=true" : ""}`),
    create: (payload) => apiRequest("branches/", { method: "POST", body: payload }),
    update: (id, patch) => apiRequest(`branches/${id}/`, { method: "PATCH", body: patch }),
  },
  registers: {
    list: (branchId = "") => apiRequest(`registers/${branchId ? `?branch_id=${branchId}` : ""}`),
    create: (payload) => apiRequest("registers/", { method: "POST", body: payload }),
    update: (id, patch) => apiRequest(`registers/${id}/`, { method: "PATCH", body: patch }),
  },
  devices: {
    list: () => apiRequest("devices/"),
    enroll: (payload) => apiRequest("devices/enroll/", { method: "POST", body: payload }),
    revoke: (id, reason = "") => apiRequest(`devices/${id}/revoke/`, { method: "POST", body: { reason } }),
  },
  users: {
    list: () => apiRequest("users/"),
    create: (payload) => apiRequest("users/", { method: "POST", body: payload }),
    update: (id, patch) => apiRequest(`users/${id}/`, { method: "PATCH", body: patch }),
    unlockAccount: (id) => apiRequest(`users/${id}/unlock/`, { method: "POST", body: {} }),
  },
  roles: {
    list: () => apiRequest("roles/"),
    create: (payload) => apiRequest("roles/", { method: "POST", body: payload }),
    update: (id, payload) => apiRequest(`roles/${id}/`, { method: "PATCH", body: payload }),
    permissions: () => apiRequest("permissions/"),
  },
  auditLogs: {
    list: (params = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v) qs.set(k, v);
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return apiRequest(`audit-logs/${suffix}`);
    },
  },
};
