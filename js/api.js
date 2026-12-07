/**
 * DATA LAYER (single source of truth for UI).
 *
 * Every function is async and returns plain JSON. Today this uses localStorage.
 * When the Django + MySQL backend is ready, replace internals with fetch() calls
 * and keep the same function signatures / return shapes so UI code does not change.
 *
 * Storage keys: till_products, till_sales, till_users, till_session, till_settings, till_meta, till_held_sales
 * Money: integer shillings (KES) everywhere.
 */

import { clone, uid, nowISO, todayKey } from './utils.js';

const KEYS = {
  products: 'till_products',
  sales: 'till_sales',
  users: 'till_users',
  session: 'till_session',
  settings: 'till_settings',
  meta: 'till_meta',
  heldSales: 'till_held_sales',
  stockMovements: 'till_stock_movements',
  purchases: 'till_purchases',
  customers: 'till_customers',
  customerPayments: 'till_customer_payments',
};

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : clone(fallback);
  } catch {
    return clone(fallback);
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    throw err('Could not save data on this device. Free some space and try again.', 'STORAGE_ERROR');
  }
}

function delay(value) {
  return Promise.resolve(value);
}

function err(message, code = 'BAD_REQUEST', extra = {}) {
  const e = new Error(message);
  e.code = code;
  e.extra = extra;
  return e;
}

/* ---------- Seeds (testing only) ---------- */

const SEED_PRODUCTS = [
  ['Bread 400g', '6161001', 'Bakery', 65, 40, 'piece'],
  ['Milk 500ml', '6161002', 'Dairy', 60, 60, 'piece'],
  ['Sugar 1kg', '6161003', 'Groceries', 190, 30, 'piece'],
  ['Maize flour 2kg', '6161004', 'Groceries', 160, 35, 'piece'],
  ['Cooking oil 1L', '6161005', 'Groceries', 330, 20, 'piece'],
  ['Rice 1kg', '6161006', 'Groceries', 210, 25, 'piece'],
  ['Eggs (tray)', '6161007', 'Dairy', 480, 12, 'piece'],
  ['Soap bar', '6161008', 'Household', 85, 50, 'piece'],
  ['Tea leaves 250g', '6161009', 'Groceries', 120, 28, 'piece'],
  ['Soda 500ml', '6161010', 'Drinks', 70, 80, 'piece'],
  ['Water 1L', '6161011', 'Drinks', 50, 90, 'piece'],
  ['Airtime KSh 50', '6161012', 'Services', 50, 200, 'piece'],
  ['Toothpaste', '6161013', 'Household', 150, 3, 'piece'],
  ['Matchbox', '6161014', 'Household', 10, 100, 'piece'],
  ['Salt 500g', '6161015', 'Groceries', 45, 0, 'piece'],
  ['Biscuits', '6161016', 'Snacks', 40, 60, 'piece'],
].map((r, i) => normalizeProduct({
  id: i + 1,
  name: r[0],
  barcode: r[1],
  category: r[2],
  price: r[3],
  stock: r[4],
  unit: r[5],
  reorderLevel: 5,
}));

const SEED_USERS = [
  { id: 'u-owner', username: 'owner', pin: '1234', name: 'Miriam', role: 'owner', active: true },
  { id: 'u-manager', username: 'manager', pin: '2345', name: 'Juma', role: 'manager', active: true },
  { id: 'u-cashier', username: 'cashier', pin: '3456', name: 'Wanjiku', role: 'cashier', active: true },
];

const DEFAULT_SETTINGS = {
  shopName: 'Till Shop',
  address: '',
  phone: '',
  kraPin: '',
  receiptFooter: 'Thank you. Karibu again.',
  vatEnabled: false,
  vatRate: 16, // percent
  vatMode: 'inclusive', // inclusive: VAT is part of the charged total (shown on receipt)
  currency: 'KES',
  lowStockDefault: 5,
};

/* ---------- Normalizers (keep old data compatible) ---------- */

function normalizeProduct(p) {
  const now = nowISO();
  const unit = String(p.unit || 'piece').trim().toLowerCase();
  return {
    id: p.id ?? uid(),
    name: String(p.name || '').trim(),
    barcode: String(p.barcode || '').trim(),
    category: String(p.category || p.cat || 'General').trim(),
    unit, // piece | kg | litre | etc.
    buyingPrice: toInt(p.buyingPrice, 0),
    price: toInt(p.price, 0),
    stock: toNum(p.stock, 0),
    reorderLevel: toInt(p.reorderLevel ?? p.min, 5),
    expiryDate: p.expiryDate || '',
    supplier: String(p.supplier || '').trim(),
    image: p.image || '',
    archived: Boolean(p.archived),
    createdAt: p.createdAt || now,
    updatedAt: p.updatedAt || now,
  };
}

function normalizeSale(s) {
  const at = typeof s.at === 'number' ? new Date(s.at).toISOString() : (s.at || nowISO());
  return {
    id: s.id || `sale-${s.no || uid()}`,
    receiptNo: toInt(s.receiptNo ?? s.no, 0),
    at,
    day: s.day || todayKey(at),
    method: s.method || 'cash',
    sub: toInt(s.sub, 0),
    discount: toInt(s.discount ?? s.disc, 0),
    discountType: s.discountType === 'percent' ? 'percent' : 'amount',
    discountValue: toNum(s.discountValue ?? s.discount ?? s.disc, 0),
    tax: toInt(s.tax, 0),
    taxRate: toNum(s.taxRate, 0),
    taxMode: s.taxMode || 'inclusive',
    total: toInt(s.total, 0),
    status: s.status || 'completed', // completed | voided | refunded | partial_refund
    cashierId: s.cashierId || '',
    cashierName: s.cashierName || 'Cashier',
    customerId: s.customerId || '',
    extra: s.extra && typeof s.extra === 'object' ? clone(s.extra) : {},
    lines: Array.isArray(s.lines) ? s.lines.map((l) => ({
      productId: l.productId ?? l.id ?? '',
      name: String(l.name || ''),
      qty: toNum(l.qty, 0),
      unit: l.unit || 'piece',
      price: toInt(l.price, 0),
      buyingPrice: toInt(l.buyingPrice, 0),
      lineDiscount: toInt(l.lineDiscount, 0),
      lineTotal: toInt(l.lineTotal, Math.max(0, Math.round(toNum(l.qty, 0) * toInt(l.price, 0)) - toInt(l.lineDiscount, 0))),
    })) : [],
    payments: Array.isArray(s.payments) ? s.payments.map((p) => ({
      method: p.method || 'cash',
      amount: toInt(p.amount, 0),
      reference: String(p.reference || ''),
      phone: String(p.phone || ''),
    })) : [],
    refundOf: s.refundOf || '',
    refundReason: String(s.refundReason || ''),
    voidReason: String(s.voidReason || ''),
    voidedAt: s.voidedAt || '',
    note: String(s.note || ''),
  };
}

function normalizeHeldSale(h) {
  return {
    id: String(h.id || uid()),
    name: String(h.name || 'Held sale').trim(),
    heldAt: h.heldAt || nowISO(),
    cashierId: h.cashierId || '',
    cashierName: h.cashierName || '',
    cart: Array.isArray(h.cart) ? h.cart.map((l) => ({
      productId: l.productId,
      qty: toNum(l.qty, 0),
      lineDiscount: toInt(l.lineDiscount, 0),
      lineDiscountType: l.lineDiscountType === 'percent' ? 'percent' : 'amount',
      lineDiscountValue: toNum(l.lineDiscountValue ?? l.lineDiscount, 0),
    })) : [],
    discountType: h.discountType === 'percent' ? 'percent' : 'amount',
    discountValue: toNum(h.discountValue ?? 0, 0),
    payMethod: h.payMethod || 'cash',
  };
}

function toInt(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(n);
}

function toNum(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return n;
}

function roundMoney(n) {
  return Math.round((Number(n) || 0) + Number.EPSILON);
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function ensureSeeds() {
  if (!localStorage.getItem(KEYS.products)) write(KEYS.products, SEED_PRODUCTS);
  if (!localStorage.getItem(KEYS.sales)) write(KEYS.sales, []);
  if (!localStorage.getItem(KEYS.users)) write(KEYS.users, SEED_USERS);
  if (!localStorage.getItem(KEYS.settings)) write(KEYS.settings, DEFAULT_SETTINGS);
  if (!localStorage.getItem(KEYS.meta)) write(KEYS.meta, { nextReceiptNo: 1 });
  if (!localStorage.getItem(KEYS.heldSales)) write(KEYS.heldSales, []);
  if (!localStorage.getItem(KEYS.stockMovements)) write(KEYS.stockMovements, []);
  if (!localStorage.getItem(KEYS.purchases)) write(KEYS.purchases, []);
  if (!localStorage.getItem(KEYS.customers)) write(KEYS.customers, []);
  if (!localStorage.getItem(KEYS.customerPayments)) write(KEYS.customerPayments, []);
}

function nextReceiptNo() {
  const meta = read(KEYS.meta, { nextReceiptNo: 1 });
  const sales = read(KEYS.sales, []);
  const maxFromSales = sales.reduce((m, s) => Math.max(m, toInt(s.receiptNo ?? s.no, 0)), 0);
  const no = Math.max(toInt(meta.nextReceiptNo, 1), maxFromSales + 1);
  meta.nextReceiptNo = no + 1;
  write(KEYS.meta, meta);
  return no;
}

function getProductsRaw() { return read(KEYS.products, SEED_PRODUCTS).map(normalizeProduct); }
function setProductsRaw(list) { write(KEYS.products, list.map(normalizeProduct)); }
function getSalesRaw() { return read(KEYS.sales, []).map(normalizeSale); }
function setSalesRaw(list) { write(KEYS.sales, list.map(normalizeSale)); }
function getUsersRaw() {
  return read(KEYS.users, SEED_USERS).map((u) => ({
    id: String(u.id || uid()),
    username: String(u.username || '').trim().toLowerCase(),
    pin: String(u.pin || ''),
    name: String(u.name || '').trim(),
    role: u.role || 'cashier',
    active: u.active !== false,
  }));
}
function setUsersRaw(list) { write(KEYS.users, list); }
function getSettingsRaw() { return { ...DEFAULT_SETTINGS, ...read(KEYS.settings, DEFAULT_SETTINGS) }; }
function setSettingsRaw(settings) { write(KEYS.settings, { ...DEFAULT_SETTINGS, ...settings }); }
function getHeldRaw() { return read(KEYS.heldSales, []).map(normalizeHeldSale); }
function setHeldRaw(list) { write(KEYS.heldSales, list.map(normalizeHeldSale)); }

function normalizeMovement(m) {
  return {
    id: String(m.id || uid()),
    at: m.at || nowISO(),
    day: m.day || todayKey(m.at || nowISO()),
    productId: m.productId ?? '',
    productName: String(m.productName || ''),
    type: String(m.type || 'adjustment'), // adjustment | purchase | sale | refund | void_restore | stock_take
    qtyChange: toNum(m.qtyChange, 0),
    beforeStock: toNum(m.beforeStock, 0),
    afterStock: toNum(m.afterStock, 0),
    reason: String(m.reason || '').trim(),
    note: String(m.note || '').trim(),
    actorId: m.actorId || '',
    actorName: String(m.actorName || '').trim(),
    refId: m.refId || '',
  };
}
function getMovementsRaw() { return read(KEYS.stockMovements, []).map(normalizeMovement); }
function setMovementsRaw(list) { write(KEYS.stockMovements, list.map(normalizeMovement)); }

function normalizePurchase(p) {
  return {
    id: String(p.id || uid()),
    at: p.at || nowISO(),
    day: p.day || todayKey(p.at || nowISO()),
    supplier: String(p.supplier || '').trim(),
    reference: String(p.reference || '').trim(),
    note: String(p.note || '').trim(),
    actorId: p.actorId || '',
    actorName: String(p.actorName || '').trim(),
    totalCost: toInt(p.totalCost, 0),
    lines: Array.isArray(p.lines) ? p.lines.map((l) => ({
      productId: l.productId ?? '',
      name: String(l.name || ''),
      qty: toNum(l.qty, 0),
      buyingPrice: toInt(l.buyingPrice, 0),
      lineCost: toInt(l.lineCost, Math.round(toNum(l.qty, 0) * toInt(l.buyingPrice, 0))),
    })) : [],
  };
}
function getPurchasesRaw() { return read(KEYS.purchases, []).map(normalizePurchase); }
function setPurchasesRaw(list) { write(KEYS.purchases, list.map(normalizePurchase)); }

function normalizeCustomer(c) {
  return {
    id: String(c.id || uid()),
    name: String(c.name || '').trim(),
    phone: String(c.phone || '').trim(),
    creditLimit: toInt(c.creditLimit, 0),
    balance: toInt(c.balance, 0), // amount owed (KES)
    notes: String(c.notes || '').trim(),
    createdAt: c.createdAt || nowISO(),
    updatedAt: c.updatedAt || nowISO(),
    archived: Boolean(c.archived),
  };
}
function getCustomersRaw() { return read(KEYS.customers, []).map(normalizeCustomer); }
function setCustomersRaw(list) { write(KEYS.customers, list.map(normalizeCustomer)); }

function normalizeCustomerPayment(p) {
  return {
    id: String(p.id || uid()),
    at: p.at || nowISO(),
    day: p.day || todayKey(p.at || nowISO()),
    customerId: String(p.customerId || ''),
    customerName: String(p.customerName || '').trim(),
    amount: toInt(p.amount, 0),
    method: ['cash', 'mpesa'].includes(p.method) ? p.method : 'cash',
    reference: String(p.reference || '').trim(),
    note: String(p.note || '').trim(),
    actorId: p.actorId || '',
    actorName: String(p.actorName || '').trim(),
    balanceBefore: toInt(p.balanceBefore, 0),
    balanceAfter: toInt(p.balanceAfter, 0),
  };
}
function getCustomerPaymentsRaw() { return read(KEYS.customerPayments, []).map(normalizeCustomerPayment); }
function setCustomerPaymentsRaw(list) { write(KEYS.customerPayments, list.map(normalizeCustomerPayment)); }

function publicUser(u) {
  return { id: u.id, username: u.username, name: u.name, role: u.role, active: u.active };
}

function calcLineTotal(qty, unitPrice, discountType, discountValue) {
  const gross = roundMoney(toNum(qty, 0) * toInt(unitPrice, 0));
  let discount = 0;
  if (discountType === 'percent') {
    discount = roundMoney(gross * (clamp(toNum(discountValue, 0), 0, 100) / 100));
  } else {
    discount = toInt(discountValue, 0);
  }
  discount = clamp(discount, 0, gross);
  return { gross, discount, total: Math.max(0, gross - discount) };
}

function calcSaleDiscount(sub, discountType, discountValue) {
  if (discountType === 'percent') {
    return clamp(roundMoney(sub * (clamp(toNum(discountValue, 0), 0, 100) / 100)), 0, sub);
  }
  return clamp(toInt(discountValue, 0), 0, sub);
}

ensureSeeds();

export const api = {
  auth: {
    /**
     * POST /api/auth/login/
     * Body: { username, pin }
     * Returns: { user, session }
     */
    async login({ username, pin }) {
      const u = getUsersRaw().find((x) => x.username === String(username || '').trim().toLowerCase() && x.active);
      if (!u || String(pin || '') !== u.pin) {
        throw err('Wrong username or PIN. Check both and try again.', 'INVALID_CREDENTIALS');
      }
      const session = { token: uid(), userId: u.id, createdAt: nowISO(), lastActivityAt: nowISO() };
      write(KEYS.session, session);
      return delay({ user: publicUser(u), session: { ...session } });
    },

    /** POST /api/auth/logout/ */
    async logout() {
      localStorage.removeItem(KEYS.session);
      return delay({ ok: true });
    },

    /** GET /api/auth/me/ */
    async me() {
      const session = read(KEYS.session, null);
      if (!session?.userId) return delay({ user: null, session: null });
      const u = getUsersRaw().find((x) => x.id === session.userId && x.active);
      if (!u) {
        localStorage.removeItem(KEYS.session);
        return delay({ user: null, session: null });
      }
      return delay({ user: publicUser(u), session: { ...session } });
    },

    /** POST /api/auth/unlock/  Body: { pin } */
    async unlock({ pin }) {
      const me = await this.me();
      if (!me.user) throw err('Session expired. Please log in again.', 'NO_SESSION');
      const u = getUsersRaw().find((x) => x.id === me.user.id);
      if (!u || String(pin || '') !== u.pin) throw err('Wrong PIN. Try again.', 'INVALID_PIN');
      const session = { ...me.session, lastActivityAt: nowISO() };
      write(KEYS.session, session);
      return delay({ ok: true, session });
    },

    /**
     * POST /api/auth/verify-manager-pin/
     * Body: { pin }
     * Returns: { ok: true, user }
     * Used for manager/owner approvals (void/refund).
     */
    async verifyManagerPin({ pin }) {
      const u = getUsersRaw().find((x) => x.active && (x.role === 'owner' || x.role === 'manager') && String(pin || '') === x.pin);
      if (!u) throw err('Manager PIN is incorrect.', 'INVALID_MANAGER_PIN');
      return delay({ ok: true, user: publicUser(u) });
    },

    /** POST /api/auth/touch/ */
    async touch() {
      const session = read(KEYS.session, null);
      if (!session) return delay({ ok: false });
      session.lastActivityAt = nowISO();
      write(KEYS.session, session);
      return delay({ ok: true, lastActivityAt: session.lastActivityAt });
    },
  },

  users: {
    /** GET /api/users/ */
    async list() {
      return delay({ users: getUsersRaw().map(publicUser) });
    },

    /**
     * POST /api/users/
     * Body: { username, name, pin, role }
     * Returns: { user }
     */
    async create(payload) {
      const users = getUsersRaw();
      const username = String(payload.username || '').trim().toLowerCase();
      const name = String(payload.name || '').trim();
      const pin = String(payload.pin || '').trim();
      const role = String(payload.role || 'cashier').trim().toLowerCase();
      if (!username) throw err('Enter a username.', 'VALIDATION');
      if (!/^[a-z0-9._-]{3,20}$/.test(username)) throw err('Username must be 3-20 characters (letters, numbers, dot, underscore, dash).', 'VALIDATION');
      if (users.some((u) => u.username === username)) throw err('That username is already in use.', 'DUPLICATE_USERNAME');
      if (!name) throw err('Enter the person\'s name.', 'VALIDATION');
      if (!/^\d{4,6}$/.test(pin)) throw err('PIN must be 4 to 6 digits.', 'VALIDATION');
      if (!['owner', 'manager', 'cashier'].includes(role)) throw err('Choose a valid role.', 'VALIDATION');
      const user = { id: uid(), username, name, pin, role, active: true };
      users.push(user);
      setUsersRaw(users);
      return delay({ user: publicUser(user) });
    },

    /**
     * PATCH /api/users/:id/
     * Body: partial { name, role, active, pin }
     * Returns: { user }
     */
    async update(id, patch) {
      const users = getUsersRaw();
      const idx = users.findIndex((u) => String(u.id) === String(id));
      if (idx < 0) throw err('User not found.', 'NOT_FOUND');
      const next = { ...users[idx] };

      if (patch.name !== undefined) {
        const name = String(patch.name || '').trim();
        if (!name) throw err('Enter the person\'s name.', 'VALIDATION');
        next.name = name;
      }
      if (patch.role !== undefined) {
        const role = String(patch.role || '').trim().toLowerCase();
        if (!['owner', 'manager', 'cashier'].includes(role)) throw err('Choose a valid role.', 'VALIDATION');
        // Prevent removing the last active owner.
        if (next.role === 'owner' && role !== 'owner') {
          const owners = users.filter((u) => u.active && u.role === 'owner' && u.id !== next.id);
          if (owners.length === 0) throw err('There must be at least one active owner.', 'VALIDATION');
        }
        next.role = role;
      }
      if (patch.active !== undefined) {
        const active = Boolean(patch.active);
        if (!active && next.role === 'owner') {
          const owners = users.filter((u) => u.active && u.role === 'owner' && u.id !== next.id);
          if (owners.length === 0) throw err('There must be at least one active owner.', 'VALIDATION');
        }
        next.active = active;
      }
      if (patch.pin !== undefined) {
        const pin = String(patch.pin || '').trim();
        if (!/^\d{4,6}$/.test(pin)) throw err('PIN must be 4 to 6 digits.', 'VALIDATION');
        next.pin = pin;
      }
      users[idx] = next;
      setUsersRaw(users);
      return delay({ user: publicUser(next) });
    },
  },

  products: {
    /** GET /api/products/ */
    async list() {
      return delay({ products: getProductsRaw() });
    },

    /** POST /api/products/ */
    async create(payload) {
      const products = getProductsRaw();
      const barcode = String(payload.barcode || '').trim();
      if (barcode && products.some((p) => p.barcode === barcode && !p.archived)) {
        throw err('That barcode already belongs to another item.', 'DUPLICATE_BARCODE');
      }
      const product = normalizeProduct({ ...payload, id: uid(), createdAt: nowISO(), updatedAt: nowISO() });
      products.push(product);
      setProductsRaw(products);
      return delay({ product });
    },

    /** PATCH /api/products/:id/ */
    async update(id, patch) {
      const products = getProductsRaw();
      const idx = products.findIndex((p) => String(p.id) === String(id));
      if (idx < 0) throw err('Product not found.', 'NOT_FOUND');
      const barcode = String(patch.barcode ?? products[idx].barcode).trim();
      if (barcode && products.some((p, i) => i !== idx && p.barcode === barcode && !p.archived)) {
        throw err('That barcode already belongs to another item.', 'DUPLICATE_BARCODE');
      }
      products[idx] = normalizeProduct({ ...products[idx], ...patch, id: products[idx].id, updatedAt: nowISO() });
      setProductsRaw(products);
      return delay({ product: products[idx] });
    },

    /** POST /api/products/:id/restock/  Body: { qty } */
    async restock(id, qty) {
      const n = toNum(qty, NaN);
      if (!Number.isFinite(n) || n <= 0) throw err('Enter a quantity greater than zero.', 'VALIDATION');
      const products = getProductsRaw();
      const p = products.find((x) => String(x.id) === String(id));
      if (!p) throw err('Product not found.', 'NOT_FOUND');
      p.stock = toNum(p.stock, 0) + n;
      p.updatedAt = nowISO();
      setProductsRaw(products);
      return delay({ product: p });
    },

    async resetSeed() {
      setProductsRaw(SEED_PRODUCTS);
      return delay({ products: getProductsRaw() });
    },

    /**
     * POST /api/products/:id/archive/
     * Body: { archived: true }
     * Returns: { product }
     * Products with sales history are archived, never hard-deleted.
     */
    async archive(id, archived = true) {
      const products = getProductsRaw();
      const p = products.find((x) => String(x.id) === String(id));
      if (!p) throw err('Product not found.', 'NOT_FOUND');
      p.archived = Boolean(archived);
      p.updatedAt = nowISO();
      setProductsRaw(products);
      return delay({ product: p });
    },

    /**
     * POST /api/products/:id/adjust/
     * Body: { qtyChange, reason, note, actorId, actorName }
     * Returns: { product, movement }
     * qtyChange is signed (negative for damage/theft/loss).
     */
    async adjust(payload) {
      const products = getProductsRaw();
      const p = products.find((x) => String(x.id) === String(payload.id));
      if (!p) throw err('Product not found.', 'NOT_FOUND');
      const qtyChange = toNum(payload.qtyChange, NaN);
      if (!Number.isFinite(qtyChange) || qtyChange === 0) throw err('Enter a quantity change (use a negative number for loss).', 'VALIDATION');
      const reason = String(payload.reason || '').trim();
      if (!reason) throw err('Select a reason for the adjustment.', 'VALIDATION');
      const before = toNum(p.stock, 0);
      const after = before + qtyChange;
      if (after < -0.0001) throw err('Adjustment would make stock negative.', 'VALIDATION');
      p.stock = Math.round(after * 1000) / 1000;
      p.updatedAt = nowISO();
      setProductsRaw(products);
      const movement = normalizeMovement({
        id: uid(), at: nowISO(), day: todayKey(), productId: p.id, productName: p.name,
        type: 'adjustment', qtyChange, beforeStock: before, afterStock: p.stock,
        reason, note: payload.note || '', actorId: payload.actorId || '', actorName: payload.actorName || '', refId: '',
      });
      const movements = getMovementsRaw();
      movements.push(movement);
      setMovementsRaw(movements);
      return delay({ product: p, movement });
    },

    /**
     * POST /api/products/import/
     * Body: { rows: [{name,barcode,category,unit,buyingPrice,price,stock,reorderLevel,expiryDate,supplier}] }
     * Returns: { created, updated, errors }
     */
    async importRows(payload) {
      const rows = Array.isArray(payload.rows) ? payload.rows : [];
      if (!rows.length) throw err('No rows to import.', 'VALIDATION');
      const products = getProductsRaw();
      let created = 0;
      let updated = 0;
      const errors = [];
      rows.forEach((row, index) => {
        const name = String(row.name || '').trim();
        const barcode = String(row.barcode || '').trim();
        const category = String(row.category || 'General').trim();
        const price = toInt(row.price, NaN);
        if (!name || !barcode || !Number.isFinite(price) || price <= 0) {
          errors.push(`Row ${index + 1}: name, barcode and a valid price are required.`);
          return;
        }
        const existing = products.find((p) => p.barcode === barcode);
        const patch = {
          name,
          barcode,
          category,
          unit: String(row.unit || existing?.unit || 'piece').trim().toLowerCase(),
          buyingPrice: toInt(row.buyingPrice, existing?.buyingPrice || 0),
          price,
          stock: row.stock === '' || row.stock === undefined ? (existing?.stock ?? 0) : toNum(row.stock, existing?.stock ?? 0),
          reorderLevel: toInt(row.reorderLevel, existing?.reorderLevel ?? 5),
          expiryDate: String(row.expiryDate || existing?.expiryDate || '').trim(),
          supplier: String(row.supplier || existing?.supplier || '').trim(),
          archived: false,
          updatedAt: nowISO(),
        };
        if (existing) {
          Object.assign(existing, normalizeProduct({ ...existing, ...patch, id: existing.id, createdAt: existing.createdAt }));
          updated += 1;
        } else {
          products.push(normalizeProduct({ ...patch, id: uid(), createdAt: nowISO() }));
          created += 1;
        }
      });
      setProductsRaw(products);
      return delay({ created, updated, errors });
    },

    /**
     * GET /api/products/export/
     * Returns: { products } (UI converts to CSV)
     */
    async exportAll() {
      return delay({ products: getProductsRaw() });
    },
  },

  stockMovements: {
    /**
     * GET /api/stock-movements/
     * Returns: { movements: [...] }
     */
    async list() {
      const movements = getMovementsRaw().sort((a, b) => new Date(b.at) - new Date(a.at));
      return delay({ movements });
    },
  },

  purchases: {
    /**
     * GET /api/purchases/
     * Returns: { purchases: [...] }
     */
    async list() {
      const purchases = getPurchasesRaw().sort((a, b) => new Date(b.at) - new Date(a.at));
      return delay({ purchases });
    },

    /**
     * POST /api/purchases/
     * Body: { supplier, reference, note, lines:[{productId, qty, buyingPrice}], actorId, actorName }
     * Returns: { purchase, products }
     * Updates stock and buying price; logs stock movements.
     */
    async create(payload) {
      const supplier = String(payload.supplier || '').trim();
      if (!supplier) throw err('Enter the supplier name.', 'VALIDATION');
      const linesIn = Array.isArray(payload.lines) ? payload.lines : [];
      if (!linesIn.length) throw err('Add at least one item to the purchase.', 'VALIDATION');
      const products = getProductsRaw();
      const movements = getMovementsRaw();
      const lines = [];
      let totalCost = 0;
      for (const line of linesIn) {
        const p = products.find((x) => String(x.id) === String(line.productId));
        if (!p) throw err('A purchase item was not found.', 'NOT_FOUND');
        const qty = toNum(line.qty, NaN);
        if (!Number.isFinite(qty) || qty <= 0) throw err(`Enter a valid quantity for ${p.name}.`, 'VALIDATION');
        const buyingPrice = toInt(line.buyingPrice, NaN);
        if (!Number.isFinite(buyingPrice) || buyingPrice < 0) throw err(`Enter a valid buying price for ${p.name}.`, 'VALIDATION');
        const before = toNum(p.stock, 0);
        p.stock = Math.round((before + qty) * 1000) / 1000;
        p.buyingPrice = buyingPrice;
        p.updatedAt = nowISO();
        const lineCost = Math.round(qty * buyingPrice);
        totalCost += lineCost;
        lines.push({ productId: p.id, name: p.name, qty, buyingPrice, lineCost });
        movements.push(normalizeMovement({
          id: uid(), at: nowISO(), day: todayKey(), productId: p.id, productName: p.name,
          type: 'purchase', qtyChange: qty, beforeStock: before, afterStock: p.stock,
          reason: 'Purchase received', note: `Supplier: ${supplier}`, actorId: payload.actorId || '', actorName: payload.actorName || '', refId: '',
        }));
      }
      const purchase = normalizePurchase({
        id: uid(), at: nowISO(), day: todayKey(), supplier,
        reference: payload.reference || '', note: payload.note || '',
        actorId: payload.actorId || '', actorName: payload.actorName || '',
        totalCost, lines,
      });
      // link movement refId
      movements.slice(-lines.length).forEach((m) => { m.refId = purchase.id; });
      const purchases = getPurchasesRaw();
      purchases.push(purchase);
      setProductsRaw(products);
      setMovementsRaw(movements);
      setPurchasesRaw(purchases);
      return delay({ purchase, products: getProductsRaw() });
    },
  },

  customers: {
    /**
     * GET /api/customers/
     * Returns: { customers: [...] }
     */
    async list() {
      const customers = getCustomersRaw()
        .filter((c) => !c.archived)
        .sort((a, b) => a.name.localeCompare(b.name));
      return delay({ customers });
    },

    /**
     * GET /api/customers/:id/
     * Returns: { customer }
     */
    async get(id) {
      const c = getCustomersRaw().find((x) => String(x.id) === String(id));
      if (!c) throw err('Customer not found.', 'NOT_FOUND');
      return delay({ customer: c });
    },

    /**
     * POST /api/customers/
     * Body: { name, phone, creditLimit, notes }
     * Returns: { customer }
     */
    async create(payload) {
      const name = String(payload.name || '').trim();
      const phone = String(payload.phone || '').trim();
      const creditLimit = toInt(payload.creditLimit, 0);
      if (!name) throw err('Enter the customer name.', 'VALIDATION');
      if (!/^(07|01)\d{8}$/.test(phone)) throw err('Enter a valid phone number (07XXXXXXXX or 01XXXXXXXX).', 'VALIDATION');
      if (!Number.isFinite(creditLimit) || creditLimit < 0) throw err('Credit limit must be zero or more.', 'VALIDATION');
      const customers = getCustomersRaw();
      if (customers.some((c) => !c.archived && c.phone === phone)) throw err('A customer with this phone number already exists.', 'DUPLICATE_PHONE');
      const customer = normalizeCustomer({
        id: uid(), name, phone, creditLimit,
        balance: 0, notes: payload.notes || '',
        createdAt: nowISO(), updatedAt: nowISO(), archived: false,
      });
      customers.push(customer);
      setCustomersRaw(customers);
      return delay({ customer });
    },

    /**
     * PATCH /api/customers/:id/
     * Body: { name, phone, creditLimit, notes }
     * Returns: { customer }
     */
    async update(id, patch) {
      const customers = getCustomersRaw();
      const c = customers.find((x) => String(x.id) === String(id));
      if (!c) throw err('Customer not found.', 'NOT_FOUND');
      const name = String(patch.name ?? c.name).trim();
      const phone = String(patch.phone ?? c.phone).trim();
      const creditLimit = toInt(patch.creditLimit ?? c.creditLimit, 0);
      if (!name) throw err('Enter the customer name.', 'VALIDATION');
      if (!/^(07|01)\d{8}$/.test(phone)) throw err('Enter a valid phone number (07XXXXXXXX or 01XXXXXXXX).', 'VALIDATION');
      if (!Number.isFinite(creditLimit) || creditLimit < 0) throw err('Credit limit must be zero or more.', 'VALIDATION');
      if (customers.some((x) => !x.archived && String(x.id) !== String(id) && x.phone === phone)) throw err('Another customer already uses this phone number.', 'DUPLICATE_PHONE');
      c.name = name; c.phone = phone; c.creditLimit = creditLimit;
      c.notes = String(patch.notes ?? c.notes).trim();
      c.updatedAt = nowISO();
      setCustomersRaw(customers);
      return delay({ customer: c });
    },

    /**
     * POST /api/customers/:id/pay/
     * Body: { amount, method, reference, note, actorId, actorName }
     * Returns: { customer, payment }
     */
    async pay(id, payload) {
      const customers = getCustomersRaw();
      const c = customers.find((x) => String(x.id) === String(id));
      if (!c) throw err('Customer not found.', 'NOT_FOUND');
      const amount = toInt(payload.amount, NaN);
      if (!Number.isFinite(amount) || amount <= 0) throw err('Enter a payment amount greater than zero.', 'VALIDATION');
      if (amount > toInt(c.balance, 0)) throw err('Payment cannot be more than the amount owed.', 'VALIDATION');
      const method = ['cash', 'mpesa'].includes(payload.method) ? payload.method : 'cash';
      const reference = String(payload.reference || '').trim();
      if (method === 'mpesa' && !reference) {
        // reference optional but recommended; don't hard-block
      }
      const before = toInt(c.balance, 0);
      c.balance = Math.max(0, before - amount);
      c.updatedAt = nowISO();
      const payment = normalizeCustomerPayment({
        id: uid(), at: nowISO(), day: todayKey(),
        customerId: c.id, customerName: c.name,
        amount, method, reference,
        note: String(payload.note || '').trim(),
        actorId: payload.actorId || '', actorName: payload.actorName || '',
        balanceBefore: before, balanceAfter: c.balance,
      });
      const payments = getCustomerPaymentsRaw();
      payments.push(payment);
      setCustomersRaw(customers);
      setCustomerPaymentsRaw(payments);
      return delay({ customer: c, payment });
    },

    /**
     * GET /api/customers/:id/statement/
     * Returns: { customer, sales: [...credit sales...], payments: [...] }
     */
    async statement(id) {
      const c = getCustomersRaw().find((x) => String(x.id) === String(id));
      if (!c) throw err('Customer not found.', 'NOT_FOUND');
      const sales = getSalesRaw()
        .filter((s) => String(s.customerId || (s.extra && s.extra.customerId) || '') === String(id) && s.method === 'credit')
        .sort((a, b) => new Date(a.at) - new Date(b.at));
      const payments = getCustomerPaymentsRaw()
        .filter((p) => String(p.customerId) === String(id))
        .sort((a, b) => new Date(a.at) - new Date(b.at));
      return delay({ customer: c, sales, payments });
    },
  },

  heldSales: {
    /**
     * GET /api/held-sales/
     * Returns: { heldSales: [...] }
     */
    async list() {
      const held = getHeldRaw().sort((a, b) => new Date(b.heldAt) - new Date(a.heldAt));
      return delay({ heldSales: held });
    },

    /**
     * POST /api/held-sales/
     * Body: { name, cart, discountType, discountValue, payMethod, cashierId, cashierName }
     * Returns: { heldSale }
     */
    async create(payload) {
      const cart = Array.isArray(payload.cart) ? payload.cart : [];
      if (cart.length === 0) throw err('There is nothing to hold. Add an item first.', 'EMPTY_CART');
      const held = getHeldRaw();
      const item = normalizeHeldSale({
        id: uid(),
        name: String(payload.name || '').trim() || `Held sale ${held.length + 1}`,
        heldAt: nowISO(),
        cashierId: payload.cashierId || '',
        cashierName: payload.cashierName || '',
        cart,
        discountType: payload.discountType || 'amount',
        discountValue: payload.discountValue || 0,
        payMethod: payload.payMethod || 'cash',
      });
      held.push(item);
      setHeldRaw(held);
      return delay({ heldSale: item });
    },

    /**
     * POST /api/held-sales/:id/recall/
     * Returns: { heldSale } (and removes it from held list)
     */
    async recall(id) {
      const held = getHeldRaw();
      const idx = held.findIndex((h) => String(h.id) === String(id));
      if (idx < 0) throw err('Held sale not found.', 'NOT_FOUND');
      const [item] = held.splice(idx, 1);
      setHeldRaw(held);
      return delay({ heldSale: item });
    },

    /**
     * DELETE /api/held-sales/:id/
     * Returns: { ok: true }
     */
    async remove(id) {
      const held = getHeldRaw().filter((h) => String(h.id) !== String(id));
      setHeldRaw(held);
      return delay({ ok: true });
    },
  },

  sales: {
    /** GET /api/sales/ */
    async list() {
      return delay({ sales: getSalesRaw() });
    },

    /** GET /api/sales/next-receipt/ */
    async nextReceipt() {
      const meta = read(KEYS.meta, { nextReceiptNo: 1 });
      const sales = getSalesRaw();
      const maxFromSales = sales.reduce((m, s) => Math.max(m, toInt(s.receiptNo, 0)), 0);
      const receiptNo = Math.max(toInt(meta.nextReceiptNo, 1), maxFromSales + 1);
      return delay({ receiptNo });
    },

    /**
     * POST /api/sales/
     * Body: { lines, discountType, discountValue, method, payments, extra, cashierId, cashierName }
     * lines: [{ productId, qty, lineDiscountType, lineDiscountValue }]
     * Server-side (future): validates stock/prices/totals; decrements stock atomically.
     */
    async create(payload) {
      const settings = getSettingsRaw();
      const products = getProductsRaw();
      const lines = Array.isArray(payload.lines) ? payload.lines : [];
      if (lines.length === 0) throw err('Cart is empty.', 'EMPTY_CART');

      const saleLines = [];
      let sub = 0;
      for (const line of lines) {
        const p = products.find((x) => String(x.id) === String(line.productId));
        if (!p) throw err('An item in the cart was not found. Refresh and try again.', 'PRODUCT_MISSING');
        const qty = toNum(line.qty, 0);
        if (!Number.isFinite(qty) || qty <= 0) throw err(`Invalid quantity for ${p.name}.`, 'VALIDATION');
        const isWeighted = ['kg', 'litre', 'l', 'g'].includes(String(p.unit || 'piece').toLowerCase());
        if (!isWeighted && !Number.isInteger(qty)) throw err(`Quantity for ${p.name} must be a whole number.`, 'VALIDATION');
        if (qty > toNum(p.stock, 0)) throw err(`${p.name} does not have enough stock.`, 'INSUFFICIENT_STOCK');
        const calc = calcLineTotal(qty, p.price, line.lineDiscountType || 'amount', line.lineDiscountValue ?? line.lineDiscount ?? 0);
        sub += calc.total;
        saleLines.push({
          productId: p.id,
          name: p.name,
          qty,
          unit: p.unit || 'piece',
          price: toInt(p.price, 0),
          buyingPrice: toInt(p.buyingPrice, 0),
          lineDiscount: calc.discount,
          lineDiscountType: line.lineDiscountType === 'percent' ? 'percent' : 'amount',
          lineDiscountValue: toNum(line.lineDiscountValue ?? line.lineDiscount ?? 0, 0),
          lineTotal: calc.total,
        });
      }

      const discountType = payload.discountType === 'percent' ? 'percent' : 'amount';
      const discountValue = toNum(payload.discountValue ?? payload.discount ?? 0, 0);
      const discount = calcSaleDiscount(sub, discountType, discountValue);
      const taxable = Math.max(0, sub - discount);

      // VAT: when enabled, prices are treated as VAT-inclusive and VAT is shown on receipt.
      const taxRate = settings.vatEnabled ? toNum(settings.vatRate, 16) : 0;
      const taxMode = settings.vatMode || 'inclusive';
      let tax = 0;
      let total = taxable;
      if (taxRate > 0 && taxMode === 'inclusive') {
        tax = roundMoney(taxable - (taxable / (1 + taxRate / 100)));
        total = taxable; // already inclusive
      } else if (taxRate > 0 && taxMode === 'exclusive') {
        tax = roundMoney(taxable * (taxRate / 100));
        total = taxable + tax;
      }

      const method = ['cash', 'mpesa', 'credit', 'split'].includes(payload.method) ? payload.method : 'cash';
      const extra = payload.extra && typeof payload.extra === 'object' ? clone(payload.extra) : {};
      let payments = [];

      if (method === 'cash') {
        const tendered = toInt(extra.tendered, 0);
        if (tendered < total) throw err('Cash received is less than the total.', 'INSUFFICIENT_CASH');
        extra.change = tendered - total;
        payments = [{ method: 'cash', amount: total, reference: '' }];
      } else if (method === 'mpesa') {
        const phone = String(extra.phone || '').trim();
        if (!/^(07|01)\d{8}$/.test(phone)) throw err('Enter a valid M-Pesa phone number (07XXXXXXXX or 01XXXXXXXX).', 'VALIDATION');
        extra.phone = phone;
        payments = [{ method: 'mpesa', amount: total, reference: String(extra.reference || ''), phone }];
      } else if (method === 'credit') {
        const customerId = String(payload.customerId || extra.customerId || '').trim();
        const name = String(extra.customer || '').trim();
        const phone = String(extra.phone || '').trim();
        if (!customerId) throw err('Select a customer for this credit sale.', 'VALIDATION');
        if (!name) throw err('Enter the customer name for a credit sale.', 'VALIDATION');
        if (!/^(07|01)\d{8}$/.test(phone)) throw err('Enter a valid phone number (07XXXXXXXX or 01XXXXXXXX).', 'VALIDATION');
        const customers = getCustomersRaw();
        const cust = customers.find((c) => String(c.id) === customerId && !c.archived);
        if (!cust) throw err('Selected customer was not found. Refresh and try again.', 'NOT_FOUND');
        const balance = toInt(cust.balance, 0);
        const limit = toInt(cust.creditLimit, 0);
        const available = Math.max(0, limit - balance);
        if (total > available) {
          throw err(`This sale exceeds ${cust.name}'s available credit. Available: KSh ${available.toLocaleString('en-KE')}, sale total: KSh ${total.toLocaleString('en-KE')}.`, 'CREDIT_LIMIT');
        }
        extra.customer = cust.name;
        extra.phone = cust.phone;
        extra.customerId = cust.id;
        payments = [{ method: 'credit', amount: total, reference: '' }];
      } else if (method === 'split') {
        const cashAmount = toInt(extra.cashAmount, 0);
        const mpesaAmount = toInt(extra.mpesaAmount, 0);
        const phone = String(extra.phone || '').trim();
        if (cashAmount < 0 || mpesaAmount < 0) throw err('Split amounts cannot be negative.', 'VALIDATION');
        if (cashAmount + mpesaAmount !== total) throw err(`Split payments must add up to ${total}.`, 'VALIDATION');
        if (mpesaAmount > 0 && !/^(07|01)\d{8}$/.test(phone)) throw err('Enter a valid M-Pesa phone number for the M-Pesa portion.', 'VALIDATION');
        extra.phone = phone;
        extra.cashAmount = cashAmount;
        extra.mpesaAmount = mpesaAmount;
        payments = [
          ...(cashAmount > 0 ? [{ method: 'cash', amount: cashAmount, reference: '' }] : []),
          ...(mpesaAmount > 0 ? [{ method: 'mpesa', amount: mpesaAmount, reference: String(extra.reference || ''), phone }] : []),
        ];
      }

      const receiptNo = nextReceiptNo();
      const at = nowISO();
      const saleId = uid();

      // Deduct stock.
      const movements = getMovementsRaw();
      for (const line of saleLines) {
        const p = products.find((x) => String(x.id) === String(line.productId));
        const before = toNum(p.stock, 0);
        p.stock = Math.round((before - line.qty) * 1000) / 1000;
        p.updatedAt = nowISO();
        movements.push(normalizeMovement({
          id: uid(), at, day: todayKey(at), productId: p.id, productName: p.name,
          type: 'sale', qtyChange: -line.qty, beforeStock: before, afterStock: p.stock,
          reason: 'Sale', note: `Receipt #${receiptNo}`, actorId: payload.cashierId || '', actorName: payload.cashierName || '', refId: saleId,
        }));
      }
      setProductsRaw(products);
      setMovementsRaw(movements);

      const sale = normalizeSale({
        id: saleId,
        receiptNo,
        at,
        day: todayKey(at),
        method,
        sub,
        discount,
        discountType,
        discountValue,
        total,
        tax,
        taxRate,
        taxMode,
        status: 'completed',
        cashierId: payload.cashierId || '',
        cashierName: payload.cashierName || 'Cashier',
        customerId: extra.customerId || payload.customerId || '',
        extra,
        lines: saleLines,
        payments,
      });
      const sales = getSalesRaw();
      sales.push(sale);
      setSalesRaw(sales);

      // Apply credit to customer balance.
      if (sale.method === 'credit' && sale.customerId) {
        const customers = getCustomersRaw();
        const cust = customers.find((c) => String(c.id) === String(sale.customerId));
        if (cust) {
          cust.balance = toInt(cust.balance, 0) + toInt(sale.total, 0);
          cust.updatedAt = nowISO();
          setCustomersRaw(customers);
        }
      }

      return delay({ sale });
    },

    /**
     * POST /api/sales/:id/void/
     * Body: { id, reason, managerPin, actorName }
     * Returns: { sale }
     * Restocks items and marks sale as voided. Manager/owner PIN required.
     */
    async void(payload) {
      const reason = String(payload.reason || '').trim();
      if (!reason) throw err('A reason is required to void a sale.', 'VALIDATION');
      const manager = getUsersRaw().find((x) => x.active && (x.role === 'owner' || x.role === 'manager') && String(payload.managerPin || '') === x.pin);
      if (!manager) throw err('Manager PIN is incorrect.', 'INVALID_MANAGER_PIN');

      const sales = getSalesRaw();
      const sale = sales.find((s) => String(s.id) === String(payload.id));
      if (!sale) throw err('Sale not found.', 'NOT_FOUND');
      if (sale.status === 'voided') throw err('This sale is already voided.', 'ALREADY_VOIDED');
      if (sale.status === 'refunded' || sale.status === 'partial_refund') throw err('Refunded sales cannot be voided. Use the refund record.', 'INVALID_STATE');

      const products = getProductsRaw();
      const movements = getMovementsRaw();
      for (const line of sale.lines) {
        const p = products.find((x) => String(x.id) === String(line.productId));
        if (p) {
          const before = toNum(p.stock, 0);
          p.stock = Math.round((before + toNum(line.qty, 0)) * 1000) / 1000;
          p.updatedAt = nowISO();
          movements.push(normalizeMovement({
            id: uid(), at: nowISO(), day: todayKey(), productId: p.id, productName: p.name,
            type: 'void_restore', qtyChange: toNum(line.qty, 0), beforeStock: before, afterStock: p.stock,
            reason: 'Sale voided', note: reason, actorId: manager.id, actorName: manager.name, refId: sale.id,
          }));
        }
      }
      setProductsRaw(products);
      setMovementsRaw(movements);

      sale.status = 'voided';
      sale.voidReason = reason;
      sale.voidedAt = nowISO();
      sale.extra = { ...sale.extra, voidedBy: manager.name, voidedById: manager.id };
      setSalesRaw(sales);

      // Reverse credit balance if this was a credit sale.
      const creditCustomerId = sale.customerId || (sale.extra && sale.extra.customerId) || '';
      if (sale.method === 'credit' && creditCustomerId) {
        const customers = getCustomersRaw();
        const cust = customers.find((c) => String(c.id) === String(creditCustomerId));
        if (cust) {
          cust.balance = Math.max(0, toInt(cust.balance, 0) - toInt(sale.total, 0));
          cust.updatedAt = nowISO();
          setCustomersRaw(customers);
        }
      }

      return delay({ sale });
    },

    /**
     * POST /api/sales/:id/refund/
     * Body: { saleId, lines: [{lineIndex, qty}], reason, managerPin, cashierId, cashierName }
     * Returns: { sale, refund }
     * Creates a refund sale linked to original and restocks returned quantities.
     */
    async refund(payload) {
      const reason = String(payload.reason || '').trim();
      if (!reason) throw err('A reason is required for a refund.', 'VALIDATION');
      const manager = getUsersRaw().find((x) => x.active && (x.role === 'owner' || x.role === 'manager') && String(payload.managerPin || '') === x.pin);
      if (!manager) throw err('Manager PIN is incorrect.', 'INVALID_MANAGER_PIN');

      const sales = getSalesRaw();
      const sale = sales.find((s) => String(s.id) === String(payload.saleId));
      if (!sale) throw err('Original sale not found.', 'NOT_FOUND');
      if (sale.status === 'voided') throw err('A voided sale cannot be refunded.', 'INVALID_STATE');

      const reqLines = Array.isArray(payload.lines) ? payload.lines : [];
      if (reqLines.length === 0) throw err('Select at least one item to refund.', 'VALIDATION');

      const refundedSoFar = {};
      sales.filter((s) => s.refundOf === sale.id && s.status === 'completed').forEach((r) => {
        r.lines.forEach((l) => {
          const key = String(l.sourceLineIndex ?? l.productId + ':' + l.name);
          refundedSoFar[key] = toNum(refundedSoFar[key], 0) + toNum(l.qty, 0);
        });
      });

      const products = getProductsRaw();
      const movements = getMovementsRaw();
      const refundLines = [];
      let sub = 0;

      for (const req of reqLines) {
        const idx = toInt(req.lineIndex, -1);
        const orig = sale.lines[idx];
        if (!orig) throw err('Refund item not found on the original receipt.', 'VALIDATION');
        const qty = toNum(req.qty, 0);
        if (!Number.isFinite(qty) || qty <= 0) throw err(`Invalid refund quantity for ${orig.name}.`, 'VALIDATION');
        const key = String(idx);
        const already = toNum(refundedSoFar[key], 0);
        if (qty + already > toNum(orig.qty, 0) + 0.0001) {
          throw err(`Cannot refund more than sold for ${orig.name}.`, 'VALIDATION');
        }
        const lineTotal = roundMoney(qty * toInt(orig.price, 0));
        sub += lineTotal;
        refundLines.push({
          productId: orig.productId,
          name: orig.name,
          qty,
          unit: orig.unit || 'piece',
          price: toInt(orig.price, 0),
          buyingPrice: toInt(orig.buyingPrice, 0),
          lineDiscount: 0,
          lineTotal,
          sourceLineIndex: idx,
        });
        const p = products.find((x) => String(x.id) === String(orig.productId));
        if (p) {
          const before = toNum(p.stock, 0);
          p.stock = Math.round((before + qty) * 1000) / 1000;
          p.updatedAt = nowISO();
          movements.push(normalizeMovement({
            id: uid(), at: nowISO(), day: todayKey(), productId: p.id, productName: p.name,
            type: 'refund', qtyChange: qty, beforeStock: before, afterStock: p.stock,
            reason: 'Refund', note: reason, actorId: manager.id, actorName: manager.name, refId: sale.id,
          }));
        }
      }

      setProductsRaw(products);
      setMovementsRaw(movements);

      const receiptNo = nextReceiptNo();
      const at = nowISO();
      const refund = normalizeSale({
        id: uid(),
        receiptNo,
        at,
        day: todayKey(at),
        method: 'cash',
        sub,
        discount: 0,
        discountType: 'amount',
        discountValue: 0,
        total: sub,
        tax: 0,
        status: 'completed',
        cashierId: payload.cashierId || '',
        cashierName: payload.cashierName || 'Cashier',
        extra: { refund: true, originalReceiptNo: sale.receiptNo, approvedBy: manager.name },
        lines: refundLines,
        refundOf: sale.id,
        refundReason: reason,
      });
      sales.push(refund);

      // Mark original as refunded/partial.
      const allRefunded = sale.lines.every((l, i) => {
        const refunded = sales
          .filter((s) => s.refundOf === sale.id && s.status === 'completed')
          .reduce((sum, s) => sum + s.lines.filter((x) => toInt(x.sourceLineIndex, -1) === i).reduce((a, x) => a + toNum(x.qty, 0), 0), 0);
        return refunded >= toNum(l.qty, 0) - 0.0001;
      });
      sale.status = allRefunded ? 'refunded' : 'partial_refund';
      setSalesRaw(sales);

      // If original was credit, reduce customer balance by refunded amount.
      const creditCustomerId = sale.customerId || (sale.extra && sale.extra.customerId) || '';
      if (sale.method === 'credit' && creditCustomerId) {
        const customers = getCustomersRaw();
        const cust = customers.find((c) => String(c.id) === String(creditCustomerId));
        if (cust) {
          cust.balance = Math.max(0, toInt(cust.balance, 0) - toInt(refund.total, 0));
          cust.updatedAt = nowISO();
          setCustomersRaw(customers);
        }
      }

      return delay({ sale, refund });
    },

    async reset() {
      setSalesRaw([]);
      write(KEYS.meta, { ...read(KEYS.meta, { nextReceiptNo: 1 }), nextReceiptNo: 1 });
      return delay({ ok: true });
    },
  },

  settings: {
    /** GET /api/settings/ */
    async get() {
      return delay({ settings: getSettingsRaw() });
    },
    /**
     * PATCH /api/settings/
     * Body: partial settings
     * Returns: { settings }
     */
    async update(patch) {
      const current = getSettingsRaw();
      const next = { ...current, ...patch };
      // sanitize known fields
      next.shopName = String(next.shopName || '').trim() || DEFAULT_SETTINGS.shopName;
      next.address = String(next.address || '').trim();
      next.phone = String(next.phone || '').trim();
      next.kraPin = String(next.kraPin || '').trim();
      next.receiptFooter = String(next.receiptFooter || '').trim();
      next.vatEnabled = Boolean(next.vatEnabled);
      next.vatRate = clamp(toNum(next.vatRate, 16), 0, 100);
      next.vatMode = next.vatMode === 'exclusive' ? 'exclusive' : 'inclusive';
      setSettingsRaw(next);
      return delay({ settings: getSettingsRaw() });
    },
  },

  async resetTestData() {
    setProductsRaw(SEED_PRODUCTS);
    setSalesRaw([]);
    setHeldRaw([]);
    setMovementsRaw([]);
    setPurchasesRaw([]);
    setCustomersRaw([]);
    setCustomerPaymentsRaw([]);
    write(KEYS.meta, { nextReceiptNo: 1 });
    return delay({ ok: true });
  },
};
