import { $, $$, esc } from './utils.js';
import { toast, closeDialog, showDialog } from './ui.js';
import {
  authBus, restoreSession, login, logout, unlock, lock,
  getUser, can, isLocked, allowedTabs,
} from './auth.js';
import { loadSellData, renderSell, bindSellEvents, focusSearch, handleGlobalKeydown, renderMySalesToday, resetSellState, refreshHeldCount, setSettingsCache } from './sell.js';
import { loadStock, renderStock, bindStockEvents } from './stock.js';
import { loadSales, renderSales, bindSalesEvents } from './sales.js';
import { loadCustomers, renderCustomers, bindCustomersEvents } from './customers.js';
import { api } from './api.js';

const TAB_LABELS = {
  sell: 'Sell',
  stock: 'Stock',
  customers: 'Customers',
  sales: 'Sales',
  settings: 'Settings',
};

let activeTab = 'sell';

function showLogin(message = '') {
  $('#app-shell').hidden = true;
  $('#lock-screen').hidden = true;
  $('#login-screen').hidden = false;
  $('#login-error').textContent = message;
  $('#login-pin').value = '';
  $('#login-username').focus();
}

function showApp() {
  $('#login-screen').hidden = true;
  $('#lock-screen').hidden = true;
  $('#app-shell').hidden = false;
}

function showLock() {
  const user = getUser();
  if (!user) {
    showLogin();
    return;
  }
  $('#lock-user-name').textContent = user.name;
  $('#unlock-pin').value = '';
  $('#unlock-error').textContent = '';
  $('#app-shell').hidden = true;
  $('#lock-screen').hidden = false;
  $('#unlock-pin').focus();
}

function hideLock() {
  $('#lock-screen').hidden = true;
  $('#unlock-error').textContent = '';
  $('#unlock-pin').value = '';
  $('#app-shell').hidden = false;
}

function renderUser() {
  const user = getUser();
  if (!user) return;
  $('#who-name').textContent = user.name;
  $('#who-role').textContent = user.role;
}

function renderTabs() {
  const tabs = allowedTabs();
  const nav = $('#tabs');
  nav.innerHTML = tabs.map((tab) => {
    const label = TAB_LABELS[tab] || tab;
    const on = tab === activeTab ? ' on' : '';
    return `<button type="button" data-v="${tab}" class="${on.trim()}">${label}</button>`;
  }).join('');

  if (!tabs.includes(activeTab)) activeTab = tabs[0] || 'sell';
  syncActiveView();
}

function syncActiveView() {
  $$('#tabs button').forEach((btn) => btn.classList.toggle('on', btn.dataset.v === activeTab));
  $$('.view').forEach((view) => view.classList.toggle('on', view.id === activeTab));
}

async function refreshSettings() {
  const { settings } = await api.settings.get();
  setSettingsCache(settings);
  $('#set-shop-name').value = settings.shopName || '';
  $('#set-address').value = settings.address || '';
  $('#set-phone').value = settings.phone || '';
  $('#set-kra').value = settings.kraPin || '';
  $('#set-footer').value = settings.receiptFooter || '';
  $('#set-vat-enabled').checked = Boolean(settings.vatEnabled);
  $('#set-vat-rate').value = String(settings.vatRate ?? 16);
  await renderUsers();
}

async function renderUsers() {
  const card = $('#users-card');
  if (!card) return;
  const allowed = can('manageSettings');
  card.hidden = !allowed;
  if (!allowed) return;

  const { users } = await api.users.list();
  const me = getUser();
  const rows = $('#user-rows');
  rows.innerHTML = users.map((u) => {
    const statusClass = u.active ? 'active' : 'inactive';
    const statusLabel = u.active ? 'Active' : 'Inactive';
    const isSelf = me && me.id === u.id;
    const toggleLabel = u.active ? 'Deactivate' : 'Activate';
    return `<tr>
      <td>${esc(u.name)}${isSelf ? ' <span class="muted">(you)</span>' : ''}</td>
      <td>${esc(u.username)}</td>
      <td><span class="role-pill">${esc(u.role)}</span></td>
      <td><span class="user-status ${statusClass}">${statusLabel}</span></td>
      <td>
        <div class="user-actions">
          <button type="button" class="ghost" data-user-action="reset-pin" data-id="${esc(u.id)}">Reset PIN</button>
          <button type="button" class="ghost ${u.active ? 'danger-link' : ''}" data-user-action="toggle" data-id="${esc(u.id)}">${toggleLabel}</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

async function refreshSell() {
  const { settings } = await api.settings.get();
  setSettingsCache(settings);
  await loadSellData();
  renderSell();
  await renderMySalesToday();
  await refreshHeldCount();
}

async function refreshStock() {
  await loadStock();
  renderStock();
}

async function refreshSales() {
  await loadSales();
  renderSales();
}

async function refreshCustomers() {
  await loadCustomers();
  renderCustomers();
}

async function switchTab(tab) {
  const tabs = allowedTabs();
  if (!tabs.includes(tab)) {
    toast('You do not have access to that section.');
    return;
  }
  activeTab = tab;
  syncActiveView();

  if (tab === 'sell') { await refreshSell(); focusSearch(); }
  if (tab === 'stock') await refreshStock();
  if (tab === 'customers') await refreshCustomers();
  if (tab === 'sales') await refreshSales();
  if (tab === 'settings') await refreshSettings();
}

async function bootApp() {
  const user = getUser();
  if (!user) {
    showLogin();
    return;
  }
  renderUser();
  renderTabs();
  showApp();
  await refreshSell();
  if (can('viewStock')) await refreshStock();
  if (can('viewCustomers')) await refreshCustomers();
  if (can('viewAllSales')) await refreshSales();
  if (can('manageSettings')) await refreshSettings();
  focusSearch();
}

function bindGlobalEvents() {
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('#login-username').value.trim();
    const pin = $('#login-pin').value.trim();
    const errEl = $('#login-error');
    errEl.textContent = '';

    if (!username) { errEl.textContent = 'Enter your username.'; $('#login-username').focus(); return; }
    if (!pin) { errEl.textContent = 'Enter your PIN.'; $('#login-pin').focus(); return; }

    try {
      await login(username, pin);
      $('#login-form').reset();
      activeTab = 'sell';
      await bootApp();
      toast(`Signed in as ${getUser().name}.`);
    } catch (err) {
      errEl.textContent = err.message || 'Could not sign in.';
      $('#login-pin').focus();
      $('#login-pin').select();
    }
  });

  $('#logout-btn').addEventListener('click', async () => {
    closeDialog();
    resetSellState();
    await logout();
    $('#login-form').reset();
    showLogin();
    toast('Signed out.');
  });

  $('#unlock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('#unlock-pin').value.trim();
    const errEl = $('#unlock-error');
    errEl.textContent = '';
    if (!pin) { errEl.textContent = 'Enter your PIN to unlock.'; $('#unlock-pin').focus(); return; }
    try {
      await unlock(pin);
      hideLock();
      toast('Till unlocked.');
      focusSearch();
    } catch (err) {
      errEl.textContent = err.message || 'Could not unlock.';
      $('#unlock-pin').focus();
      $('#unlock-pin').select();
    }
  });

  $('#switch-user-btn').addEventListener('click', async () => {
    closeDialog();
    resetSellState();
    await logout();
    $('#login-form').reset();
    showLogin();
  });

  $('#tabs').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-v]');
    if (!btn) return;
    await switchTab(btn.dataset.v);
  });

  document.addEventListener('keydown', (e) => {
    if (!getUser() || isLocked()) return;
    if ($('#login-screen') && !$('#login-screen').hidden) return;
    if (activeTab === 'sell') handleGlobalKeydown(e);
  });

  document.addEventListener('till:products-changed', async () => {
    if (!getUser() || isLocked()) return;
    await refreshSell();
    if (can('viewStock') && activeTab === 'stock') await refreshStock();
  });

  document.addEventListener('till:sale-completed', async () => {
    if (!getUser() || isLocked()) return;
    if (can('viewAllSales')) await refreshSales();
    if (can('viewCustomers')) await refreshCustomers();
  });

  document.addEventListener('till:customers-changed', async () => {
    if (!getUser() || isLocked()) return;
    if (can('viewCustomers')) await refreshCustomers();
  });

  document.addEventListener('till:sales-changed', async () => {
    if (!getUser() || isLocked()) return;
    resetSellState();
    await refreshSell();
    if (can('viewAllSales')) await refreshSales();
  });

  document.addEventListener('till:settings-changed', async () => {
    if (!getUser() || isLocked()) return;
    const { settings } = await api.settings.get();
    setSettingsCache(settings);
  });

  authBus.on('lock', () => { closeDialog(); showLock(); });
  authBus.on('logout', () => { activeTab = 'sell'; });
}

function bindSettingsEvents() {
  $('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!can('manageSettings')) return;
    const errEl = $('#settings-error');
    errEl.textContent = '';
    const shopName = $('#set-shop-name').value.trim();
    if (!shopName) { errEl.textContent = 'Shop name is required.'; return; }
    try {
      await api.settings.update({
        shopName,
        address: $('#set-address').value.trim(),
        phone: $('#set-phone').value.trim(),
        kraPin: $('#set-kra').value.trim(),
        receiptFooter: $('#set-footer').value.trim(),
      });
      document.dispatchEvent(new CustomEvent('till:settings-changed'));
      toast('Shop settings saved.');
    } catch (err) {
      errEl.textContent = err.message || 'Could not save settings.';
    }
  });

  $('#vat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!can('manageSettings')) return;
    const errEl = $('#vat-error');
    errEl.textContent = '';
    const rate = Number($('#set-vat-rate').value);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) { errEl.textContent = 'Enter a VAT rate between 0 and 100.'; return; }
    try {
      await api.settings.update({
        vatEnabled: $('#set-vat-enabled').checked,
        vatRate: rate,
      });
      document.dispatchEvent(new CustomEvent('till:settings-changed'));
      toast('VAT settings saved.');
    } catch (err) {
      errEl.textContent = err.message || 'Could not save VAT settings.';
    }
  });

  $('#user-add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!can('manageSettings')) return;
    const errEl = $('#user-form-error');
    errEl.textContent = '';
    const name = $('#user-name').value.trim();
    const username = $('#user-username').value.trim();
    const role = $('#user-role').value;
    const pin = $('#user-pin').value.trim();
    if (!name) { errEl.textContent = 'Enter the person\'s name.'; return; }
    if (!username) { errEl.textContent = 'Enter a username.'; return; }
    if (!/^\d{4,6}$/.test(pin)) { errEl.textContent = 'PIN must be 4 to 6 digits.'; return; }
    try {
      await api.users.create({ name, username, role, pin });
      e.target.reset();
      await renderUsers();
      toast('User added.');
    } catch (err) {
      errEl.textContent = err.message || 'Could not add user.';
    }
  });

  $('#user-rows').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-user-action]');
    if (!btn || !can('manageSettings')) return;
    const id = btn.dataset.id;
    const action = btn.dataset.userAction;
    const { users } = await api.users.list();
    const user = users.find((u) => String(u.id) === String(id));
    if (!user) { toast('User not found. Refresh and try again.'); return; }

    if (action === 'toggle') {
      if (user.id === getUser()?.id && user.active) {
        toast('You cannot deactivate the account you are currently using.');
        return;
      }
      try {
        await api.users.update(user.id, { active: !user.active });
        await renderUsers();
        toast(user.active ? 'User deactivated.' : 'User activated.');
      } catch (err) {
        toast(err.message || 'Could not update user.');
      }
      return;
    }

    if (action === 'reset-pin') {
      showDialog(`
        <h3>Reset PIN</h3>
        <p class="muted">Set a new PIN for <strong>${esc(user.name)}</strong> (${esc(user.username)}).</p>
        <label for="reset-pin-input">New PIN (4-6 digits)</label>
        <input id="reset-pin-input" type="password" inputmode="numeric" autocomplete="new-password">
        <div class="err" id="reset-pin-error"></div>
        <div class="row">
          <button type="button" class="alt" id="reset-pin-cancel">Cancel</button>
          <button type="button" class="go" id="reset-pin-save">Save PIN</button>
        </div>
      `);
      $('#reset-pin-cancel').addEventListener('click', closeDialog);
      $('#reset-pin-save').addEventListener('click', async () => {
        const pin = $('#reset-pin-input').value.trim();
        const errEl = $('#reset-pin-error');
        errEl.textContent = '';
        if (!/^\d{4,6}$/.test(pin)) { errEl.textContent = 'PIN must be 4 to 6 digits.'; return; }
        try {
          await api.users.update(user.id, { pin });
          closeDialog();
          toast('PIN updated.');
        } catch (err) {
          errEl.textContent = err.message || 'Could not update PIN.';
        }
      });
      $('#reset-pin-input').focus();
    }
  });
}

async function init() {
  bindGlobalEvents();
  bindSellEvents();
  bindStockEvents();
  bindSalesEvents();
  bindCustomersEvents();
  bindSettingsEvents();
  try { await restoreSession(); } catch { /* ignore */ }
  if (getUser()) await bootApp();
  else showLogin();
}

init().catch((err) => {
  console.error(err);
  showLogin('Something went wrong while starting Till. Refresh the page and try again.');
});
