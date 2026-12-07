/**
 * Pure utilities: exact fixed-point money formatting/parsing (ZERO float arithmetic),
 * HTML output escaping, UUIDv4 generation, and validators.
 */

const CURRENCY_PREFIX = {
  KES: "KSh",
  UGX: "USh",
  TZS: "TSh",
  RWF: "FRw",
  USD: "US$",
};

/** Escape untrusted text before inserting into HTML templates. */
export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

/**
 * Parse a decimal string or integer (e.g. "1250.50", "65", 65) into BigInt minor units (cents).
 * Rejects JavaScript floats with non-integer IEEE-754 representation or malformed text.
 */
export function parseMinorUnits(input) {
  if (typeof input === "bigint") return input;
  if (typeof input === "number") {
    if (!Number.isSafeInteger(input)) {
      throw new TypeError("Floats are forbidden for money; pass a decimal string or integer.");
    }
    return BigInt(input) * 100n;
  }
  if (typeof input !== "string") {
    throw new TypeError("Invalid monetary value.");
  }
  const trimmed = input.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2})\d*)?$/.exec(trimmed);
  if (!match) {
    throw new ValueError(`Invalid money format: '${trimmed}'`);
  }
  const sign = match[1] === "-" ? -1n : 1n;
  const whole = BigInt(match[2]);
  const fracStr = (match[3] || "").padEnd(2, "0");
  const frac = BigInt(fracStr);
  return sign * (whole * 100n + frac);
}

class ValueError extends Error {}

/** Convert BigInt minor units (cents) back to canonical 2-decimal string ("1250.50"). */
export function minorUnitsToDecimalString(minorUnits) {
  const value = typeof minorUnits === "bigint" ? minorUnits : parseMinorUnits(minorUnits);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const cents = String(abs % 100n).padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${cents}`;
}

/** Format a decimal string or BigInt cents for human display without float math. */
export function formatMoney(amount, currencyCode = "KES") {
  let cents;
  try {
    cents = typeof amount === "bigint" ? amount : parseMinorUnits(String(amount ?? "0.00"));
  } catch {
    cents = 0n;
  }
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const wholeStr = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fracStr = String(abs % 100n).padStart(2, "0");
  const prefix = CURRENCY_PREFIX[currencyCode] || currencyCode;
  return `${negative ? "-" : ""}${prefix} ${wholeStr}.${fracStr}`;
}

export function uuidv4() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  // RFC 4122 fallback for older environments
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isValidPin(pin) {
  return /^\d{4,6}$/.test(String(pin ?? "").trim());
}

export function isValidPhone(phone) {
  return /^(?:\+?254|0)(?:7|1)\d{8}$/.test(String(phone ?? "").trim());
}

export function formatDateTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-KE", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

export function debounce(fn, ms = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
