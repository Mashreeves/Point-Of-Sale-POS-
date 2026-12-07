/**
 * Users, Roles, Registered Devices & Tamper-Evident Audit Log Module.
 */
import { closeDialog, renderErrorBox, showDialog } from "../../components/dialog.js";
import { renderDataTable } from "../../components/table.js";
import { toast } from "../../components/toast.js";
import { api } from "../../core/api.js";
import { hasCapability } from "../../core/permissions.js";
import { store } from "../../core/store.js";
import { esc, formatDateTime, isValidPin } from "../../core/utils.js";

export const usersModule = {
  async render(container) {
    const st = store.getState();
    const canManageUsers = hasCapability(st.capabilities, "accounts.manage_users_roles");
    const canEnrollDevices = hasCapability(st.capabilities, "accounts.enroll_device");
    const canViewAudit = hasCapability(st.capabilities, "accounts.view_audit_logs");

    container.innerHTML = `<p class="muted">Loading users, devices, and security audit trail…</p>`;

    try {
      const [usersRes, rolesRes, devicesRes, registersRes, auditRes] = await Promise.all([
        canManageUsers ? api.users.list() : Promise.resolve({ users: [] }),
        canManageUsers ? api.roles.list() : Promise.resolve({ roles: [] }),
        canEnrollDevices ? api.devices.list() : Promise.resolve({ devices: [] }),
        canEnrollDevices ? api.registers.list() : Promise.resolve({ registers: [] }),
        canViewAudit ? api.auditLogs.list() : Promise.resolve({ results: [] }),
      ]);

      const users = usersRes.users || [];
      const roles = rolesRes.roles || [];
      const devices = devicesRes.devices || [];
      const registers = registersRes.registers || [];
      const audits = auditRes.results || [];

      container.innerHTML = `
        <div class="page-head">
          <div>
            <h1 class="page-title">Users, Devices &amp; Security Audit</h1>
            <p class="page-sub">Role &amp; capability access control, registered counter devices, and hash-chained audit logs.</p>
          </div>
        </div>

        <div class="grid-cards">
          ${canEnrollDevices ? renderDevicesSection(st, devices, registers) : ""}
          ${canManageUsers ? renderUsersSection(st, users, roles) : ""}
          ${canManageUsers ? renderRolesSection(roles) : ""}
          ${canViewAudit ? renderAuditSection(audits) : ""}
        </div>
      `;

      bindUsersHandlers(container, users);
    } catch (err) {
      container.innerHTML = renderErrorBox(err);
    }
  },
};

function renderDevicesSection(st, devices, registers) {
  const currentBanner = st.device
    ? `<div class="device-badge"><strong>This browser is enrolled:</strong> ${esc(st.device.device_name)} (${esc(st.device.register_code)}) — Cashier PIN login active.</div>`
    : `<div class="device-badge warn"><strong>This browser is not enrolled as a till yet.</strong> Enroll it below to enable 4–6 digit Cashier PIN sign-in on this terminal.</div>`;

  return `
    <section class="card card-wide">
      <h2>Registered Till Devices</h2>
      <p class="muted" style="margin:2px 0 10px">PIN login is strictly restricted to enrolled counter devices.</p>
      ${currentBanner}
      <form id="device-enroll-form" class="form-grid" style="margin-bottom:14px;align-items:end" novalidate>
        <label class="field"><span>Assign to register</span>
          <select name="register_id" required>
            ${registers.map((r) => `<option value="${esc(r.id)}">${esc(r.branch_name)} · ${esc(r.name)} (${esc(r.code)})</option>`).join("")}
          </select>
        </label>
        <label class="field"><span>Device label</span>
          <input name="device_name" placeholder="Front Counter Touch PC" required>
        </label>
        <button type="submit" class="go">Register this browser as till</button>
      </form>
      <div id="device-err" style="margin-bottom:10px"></div>
      ${renderDataTable({
        emptyMessage: "No till devices enrolled yet.",
        columns: [
          { key: "device_name", label: "Device" },
          { key: "branch_name", label: "Branch" },
          { key: "register_code", label: "Register" },
          { key: "enrolled_by_name", label: "Enrolled By" },
          { key: "last_seen_at", label: "Last Seen", render: (d) => esc(formatDateTime(d.last_seen_at)) },
          {
            key: "is_active",
            label: "Status",
            render: (d) =>
              `<span class="badge ${d.is_active ? "ok" : "danger"}">${d.is_active ? "Active" : "Revoked"}</span>`,
          },
          {
            key: "actions",
            label: "",
            render: (d) =>
              d.is_active
                ? `<button type="button" class="danger-btn mini-btn" data-revoke-device="${esc(d.id)}">Revoke</button>`
                : "",
          },
        ],
        rows: devices,
      })}
    </section>
  `;
}

function renderUsersSection(st, users, roles) {
  return `
    <section class="card card-wide">
      <h2>Staff Accounts (${users.length})</h2>
      <p class="muted" style="margin:2px 0 10px">Manage passwords, cashier PINs, branch assignments, and lockouts.</p>
      ${renderDataTable({
        columns: [
          {
            key: "full_name",
            label: "Name",
            render: (u) =>
              `<strong>${esc(u.full_name)}</strong>${st.user?.id === u.id ? ' <span class="muted">(you)</span>' : ""}`,
          },
          { key: "username", label: "Username", render: (u) => `<span class="mono">${esc(u.username)}</span>` },
          { key: "role_name", label: "Role", render: (u) => `<span class="badge teal">${esc(u.role_name)}</span>` },
          {
            key: "has_pin",
            label: "PIN",
            render: (u) => (u.has_pin ? '<span class="badge ok">Set</span>' : '<span class="badge warn">None</span>'),
          },
          {
            key: "is_active",
            label: "Status",
            render: (u) => {
              if (!u.is_active) return '<span class="badge warn">Inactive</span>';
              if (u.is_locked) return '<span class="badge danger">Locked out</span>';
              return '<span class="badge ok">Active</span>';
            },
          },
          {
            key: "actions",
            label: "Actions",
            render: (u) => `
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="alt-btn mini-btn" data-user-pin="${esc(u.id)}">Reset PIN</button>
                ${u.is_locked ? `<button type="button" class="alt-btn mini-btn" data-user-unlock="${esc(u.id)}">Unlock</button>` : ""}
                <button type="button" class="${u.is_active ? "danger-btn" : "alt-btn"} mini-btn" data-user-toggle="${esc(u.id)}">
                  ${u.is_active ? "Deactivate" : "Activate"}
                </button>
              </div>
            `,
          },
        ],
        rows: users,
      })}

      <details style="margin-top:16px" open>
        <summary style="cursor:pointer;font-weight:700;font-size:16px">Add staff member</summary>
        <form id="user-create-form" class="form-grid" style="margin-top:12px" novalidate>
          <label class="field"><span>Full name</span><input name="full_name" required></label>
          <label class="field"><span>Username</span><input name="username" autocapitalize="off" required></label>
          <label class="field"><span>Role</span>
            <select name="role_id" required>
              ${roles.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("")}
            </select>
          </label>
          <label class="field"><span>Cashier PIN (4–6 digits)</span><input name="pin" type="password" inputmode="numeric" maxlength="6" placeholder="e.g. 5678"></label>
          <label class="field"><span>Password (optional for cashiers)</span><input name="password" type="password" placeholder="Min 10 characters"></label>
          <label class="check-row" style="align-self:end"><input type="checkbox" name="all_branches"> Access all branches</label>
          <div style="grid-column:1/-1;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <button type="submit" class="go">Create staff user</button>
          </div>
          <div id="user-create-err" style="grid-column:1/-1"></div>
        </form>
      </details>
    </section>
  `;
}

function renderRolesSection(roles) {
  return `
    <section class="card card-wide">
      <h2>Roles &amp; Capability Bundles (${roles.length})</h2>
      <p class="muted" style="margin:2px 0 10px">Access control checks explicit capability codes rather than role names.</p>
      ${renderDataTable({
        columns: [
          { key: "name", label: "Role" },
          { key: "description", label: "Purpose" },
          {
            key: "capabilities",
            label: "Granted Capabilities",
            render: (r) => `<span class="mono">${r.capabilities.length} permissions</span>`,
          },
        ],
        rows: roles,
      })}
    </section>
  `;
}

function renderAuditSection(audits) {
  return `
    <section class="card card-wide">
      <h2>Tamper-Evident Security &amp; Audit Log</h2>
      <p class="muted" style="margin:2px 0 10px">Append-only SHA-256 hash-chained records of logins, settings, user changes, and overrides.</p>
      ${renderDataTable({
        emptyMessage: "No audit events recorded yet.",
        columns: [
          { key: "created_at", label: "Time", render: (a) => esc(formatDateTime(a.created_at)) },
          { key: "action", label: "Action", render: (a) => `<span class="mono"><strong>${esc(a.action)}</strong></span>` },
          { key: "actor_name", label: "Actor", render: (a) => `${esc(a.actor_name)} (${esc(a.actor_username)})` },
          { key: "entity_type", label: "Target", render: (a) => `${esc(a.entity_type)} · <span class="mono">${esc(String(a.entity_id).slice(0, 8))}</span>` },
          { key: "branch_code", label: "Branch", render: (a) => esc(a.branch_code || "All") },
          {
            key: "entry_hash",
            label: "Chain Hash",
            render: (a) => `<span class="mono muted" title="${esc(a.entry_hash)}">#${esc(String(a.entry_hash).slice(0, 10))}</span>`,
          },
        ],
        rows: audits,
      })}
    </section>
  `;
}

function bindUsersHandlers(container, users) {
  container.querySelector("#device-enroll-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = container.querySelector("#device-err");
    errEl.innerHTML = "";
    const fd = new FormData(e.target);
    try {
      const res = await api.devices.enroll({
        register_id: String(fd.get("register_id")),
        device_name: String(fd.get("device_name") || "").trim(),
      });
      store.setDeviceUuid(res.device_uuid);
      const me = await api.auth.me();
      store.applySessionPayload(me);
      toast("This browser is now enrolled as a registered till!");
      await usersModule.render(container);
    } catch (err) {
      errEl.innerHTML = renderErrorBox(err);
    }
  });

  container.addEventListener("click", async (e) => {
    const revokeBtn = e.target.closest("[data-revoke-device]");
    if (revokeBtn) {
      try {
        await api.devices.revoke(revokeBtn.dataset.revokeDevice, "Revoked from security dashboard");
        const me = await api.auth.me();
        store.applySessionPayload(me);
        toast("Device revoked.");
        await usersModule.render(container);
      } catch (err) {
        toast(err.message);
      }
      return;
    }

    const toggleBtn = e.target.closest("[data-user-toggle]");
    if (toggleBtn) {
      const target = users.find((u) => u.id === toggleBtn.dataset.userToggle);
      if (!target) return;
      try {
        await api.users.update(target.id, { is_active: !target.is_active });
        toast(target.is_active ? `${target.full_name} deactivated.` : `${target.full_name} activated.`);
        await usersModule.render(container);
      } catch (err) {
        toast(err.message);
      }
      return;
    }

    const unlockBtn = e.target.closest("[data-user-unlock]");
    if (unlockBtn) {
      try {
        await api.users.unlockAccount(unlockBtn.dataset.userUnlock);
        toast("Account lockout cleared.");
        await usersModule.render(container);
      } catch (err) {
        toast(err.message);
      }
      return;
    }

    const pinBtn = e.target.closest("[data-user-pin]");
    if (pinBtn) {
      const target = users.find((u) => u.id === pinBtn.dataset.userPin);
      if (!target) return;
      showDialog(
        `Reset PIN — ${target.full_name}`,
        `<form id="dlg-pin-form" class="form-stack" novalidate>
          <p class="muted" style="margin:0">Set a new 4–6 digit cashier PIN for <strong>${esc(target.username)}</strong>.</p>
          <label class="field"><span>New PIN</span>
            <input id="dlg-new-pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" required>
          </label>
          <div id="dlg-pin-err"></div>
          <div class="dialog-actions">
            <button type="button" class="alt-btn" id="dlg-cancel-btn">Cancel</button>
            <button type="submit" class="go">Save PIN</button>
          </div>
        </form>`
      );
      document.getElementById("dlg-cancel-btn")?.addEventListener("click", closeDialog);
      document.getElementById("dlg-new-pin")?.focus();
      document.getElementById("dlg-pin-form")?.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const pinVal = document.getElementById("dlg-new-pin").value.trim();
        const errBox = document.getElementById("dlg-pin-err");
        if (!isValidPin(pinVal)) {
          errBox.innerHTML = renderErrorBox({
            message: "PIN must be 4 to 6 numeric digits.",
            howToFix: "Enter numbers only, for example 4829.",
          });
          return;
        }
        try {
          await api.users.update(target.id, { pin: pinVal });
          closeDialog();
          toast(`PIN updated for ${target.full_name}.`);
          await usersModule.render(container);
        } catch (err) {
          errBox.innerHTML = renderErrorBox(err);
        }
      });
    }
  });

  container.querySelector("#user-create-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = container.querySelector("#user-create-err");
    errEl.innerHTML = "";
    const fd = new FormData(e.target);
    const payload = {
      full_name: String(fd.get("full_name") || "").trim(),
      username: String(fd.get("username") || "").trim(),
      role_id: String(fd.get("role_id") || ""),
      all_branches: fd.get("all_branches") === "on",
    };
    const pin = String(fd.get("pin") || "").trim();
    const password = String(fd.get("password") || "");
    if (pin) payload.pin = pin;
    if (password) payload.password = password;

    try {
      await api.users.create(payload);
      toast("Staff user created.");
      await usersModule.render(container);
    } catch (err) {
      errEl.innerHTML = renderErrorBox(err);
    }
  });
}
