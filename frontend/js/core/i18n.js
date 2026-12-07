/**
 * Bilingual Dictionary & Translation Engine — English (en) + Kiswahili (sw).
 */

export const DICTIONARY = {
  en: {
    "app.brand": "Till",
    "nav.sell": "Sell",
    "nav.hospitality": "Tables & Kitchen",
    "nav.pharmacy": "Pharmacy & Rx",
    "nav.services": "Appointments",
    "nav.inventory": "Inventory",
    "nav.purchasing": "Purchasing",
    "nav.customers": "Customers",
    "nav.reports": "Reports",
    "nav.users": "Users & Audit",
    "nav.settings": "Settings",
    "header.online": "Online · Synced",
    "header.offline": "Offline Mode",
    "header.lock": "Lock",
    "header.logout": "Log out",
    "header.theme.auto": "Theme: Auto",
    "header.theme.light": "Theme: Light",
    "header.theme.dark": "Theme: Dark",
    "lock.title": "Till locked",
    "lock.subtitle": "Signed in as {name}. Enter your PIN to unlock.",
    "lock.unlock_btn": "Unlock till",
    "lock.switch_user": "Switch user",
    "auth.signin_title": "Sign in to Till",
    "auth.tab_pin": "Cashier PIN",
    "auth.tab_password": "Password",
    "auth.username": "Username",
    "auth.password": "Password",
    "auth.pin": "PIN (4–6 digits)",
    "auth.business_slug": "Business ID",
    "auth.submit": "Sign in",
    "route.denied": "You do not have permission to open that section.",
  },
  sw: {
    "app.brand": "Till",
    "nav.sell": "Mauzo",
    "nav.hospitality": "Meza na Jiko",
    "nav.pharmacy": "Famasia na Dawa",
    "nav.services": "Miadi na Huduma",
    "nav.inventory": "Bidhaa na Stoo",
    "nav.purchasing": "Manunuzi",
    "nav.customers": "Wateja",
    "nav.reports": "Ripoti",
    "nav.users": "Watumiaji na Ukaguzi",
    "nav.settings": "Mipangilio",
    "header.online": "Mtandaoni · Sawa",
    "header.offline": "Bila Mtandao",
    "header.lock": "Funga",
    "header.logout": "Toka",
    "header.theme.auto": "Mandhari: Otomatiki",
    "header.theme.light": "Mandhari:angavu",
    "header.theme.dark": "Mandhari: Giza",
    "lock.title": "Keshia imefungwa",
    "lock.subtitle": "Umeingia kama {name}. Weka PIN kuendelea.",
    "lock.unlock_btn": "Fungua",
    "lock.switch_user": "Badili mtumiaji",
    "auth.signin_title": "Ingia kwenye Till",
    "auth.tab_pin": "PIN ya Keshia",
    "auth.tab_password": "Nenosiri",
    "auth.username": "Jina la mtumiaji",
    "auth.password": "Nenosiri",
    "auth.pin": "PIN (tarakimu 4–6)",
    "auth.business_slug": "Kitambulisho cha Biashara",
    "auth.submit": "Ingia",
    "route.denied": "Huna ruhusa ya kufungua sehemu hiyo.",
  },
};

const STORAGE_KEY = "till_lang";
let currentLang = "en";

try {
  const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
  if (saved && DICTIONARY[saved]) currentLang = saved;
} catch {
  // Non-browser test environment
}

export function getLang() {
  return currentLang;
}

export function setLang(lang) {
  if (!DICTIONARY[lang]) return currentLang;
  currentLang = lang;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, lang);
    if (globalThis.document?.documentElement) {
      globalThis.document.documentElement.lang = lang;
    }
  } catch {
    // Ignore in pure Node tests
  }
  return currentLang;
}

export function t(key, params = {}, lang = currentLang) {
  const dict = DICTIONARY[lang] || DICTIONARY.en;
  let template = dict[key] ?? DICTIONARY.en[key] ?? key;
  for (const [k, v] of Object.entries(params)) {
    template = template.replaceAll(`{${k}}`, String(v));
  }
  return template;
}
