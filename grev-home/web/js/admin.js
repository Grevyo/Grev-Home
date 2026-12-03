// @ts-check
// Admin approval: some changes (adding family members, linking grev.dad, adding or removing apps) need an
// admin's PIN.
import { api } from './api.js';
import { askPin } from './ui.js';
import { state } from './main.js';

/**
 * Ask an admin to approve a change: the admin who unlocked, or else the first admin.
 * @returns {Promise<{ adminGrevId: string, adminPin: string | null } | null>} null when cancelled
 */
export async function adminApproval() {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const admin = state.member && state.member.isAdmin ? state.member : status.members.find((m) => m.isAdmin);
  if (!admin) return null;
  if (!admin.hasPin) return { adminGrevId: admin.grevId, adminPin: null };
  const pin = await askPin(admin, `${admin.name}, enter your ${admin.pinKind === 'words' ? 'password' : 'PIN'}`,
    async (p) => { try { await api.unlock(admin.grevId, p); return null; } catch (e) { return /** @type {Error} */ (e).message; } });
  return pin ? { adminGrevId: admin.grevId, adminPin: pin } : null;
}
