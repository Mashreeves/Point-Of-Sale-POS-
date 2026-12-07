/**
 * Authentication, session, roles, and inactivity lock.
 * UI code asks this module "who is logged in?" and "can they do X?".
 */

import { api } from './api.js';
import { createBus } from './utils.js';

export const authBus = createBus();

const LOCK_AFTER_MS = 5 * 60 * 1000; // 5 minutes
const ACTIVITY_EVENTS = ['click', 'keydown', 'mousemove', 'touchstart', 'scroll'];

let currentUser = null;
let locked = false;
let lastActivity = Date.now();
let lockTimer = null;
let listenersBound = false;

export const ROLES = {
  owner: 'owner',
  manager: 'manager',
  cashier: 'cashier',
};

export function getUser() {
  return currentUser;
}

export function isLoggedIn() {
  return Boolean(currentUser);
}

export function isLocked() {
  return locked;
}

export function role() {
  return currentUser?.role || '';
}

export function hasRole(...roles) {
  return Boolean(currentUser && roles.includes(currentUser.role));
}

export function can(permission) {
  if (!currentUser) return false;
  const r = currentUser.role;
  const rules = {
    sell: ['owner', 'manager', 'cashier'],
    viewOwnSales: ['owner', 'manager', 'cashier'],
    viewAllSales: ['owner', 'manager'],
    viewStock: ['owner', 'manager'],
    manageStock: ['owner', 'manager'],
    editPrices: ['owner', 'manager'],
    viewCustomers: ['owner', 'manager'],
    viewReports: ['owner', 'manager'],
    viewProfit: ['owner', 'manager'],
    manageUsers: ['owner'],
    manageSettings: ['owner'],
    voidSale: ['owner', 'manager'],
  };
  return (rules[permission] || []).includes(r);
}

export async function restoreSession() {
  const res = await api.auth.me();
  currentUser = res.user;
  locked = false;
  lastActivity = Date.now();
  if (currentUser) startLockWatch();
  return currentUser;
}

export async function login(username, pin) {
  const res = await api.auth.login({ username, pin });
  currentUser = res.user;
  locked = false;
  lastActivity = Date.now();
  startLockWatch();
  authBus.emit('login', currentUser);
  return currentUser;
}

export async function logout() {
  stopLockWatch();
  await api.auth.logout();
  currentUser = null;
  locked = false;
  authBus.emit('logout');
}

export async function unlock(pin) {
  await api.auth.unlock({ pin });
  locked = false;
  lastActivity = Date.now();
  startLockWatch();
  authBus.emit('unlock', currentUser);
}

export function lock() {
  if (!currentUser || locked) return;
  locked = true;
  stopLockTimerOnly();
  authBus.emit('lock', currentUser);
}

function markActivity() {
  if (!currentUser || locked) return;
  lastActivity = Date.now();
  scheduleLock();
}

function scheduleLock() {
  clearTimeout(lockTimer);
  lockTimer = setTimeout(() => {
    const idleMs = Date.now() - lastActivity;
    if (idleMs >= LOCK_AFTER_MS) lock();
    else scheduleLock();
  }, Math.max(250, LOCK_AFTER_MS - (Date.now() - lastActivity)));
}

function onActivity() {
  markActivity();
}

function startLockWatch() {
  if (!listenersBound) {
    ACTIVITY_EVENTS.forEach((evt) => document.addEventListener(evt, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        // If we came back after being away, lock immediately if overdue.
        if (currentUser && !locked && Date.now() - lastActivity >= LOCK_AFTER_MS) lock();
      }
    });
    listenersBound = true;
  }
  scheduleLock();
}

function stopLockTimerOnly() {
  clearTimeout(lockTimer);
  lockTimer = null;
}

function stopLockWatch() {
  stopLockTimerOnly();
  // Keep listeners bound (harmless) to avoid complexity; they no-op when logged out.
}

export function allowedTabs() {
  if (!currentUser) return [];
  if (can('manageSettings')) return ['sell', 'stock', 'customers', 'sales', 'settings'];
  if (can('viewCustomers')) return ['sell', 'stock', 'customers', 'sales'];
  return ['sell'];
}
