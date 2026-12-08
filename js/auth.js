/**
 * auth.js
 * Dual-mode authentication:
 *   - Supabase mode  (when js/config.js is filled in): real server-side
 *     auth, secure sessions, and per-user data isolation enforced by
 *     Row Level Security.
 *   - Local mode     (fallback when Supabase is not configured): the
 *     original localStorage prototype. Kept so the app still runs with
 *     zero setup, but NOT secure — see README.
 */

// ── Utility (local mode only) ────────────────────────────────────────────────

function hashPassword(password) {
  // Simple obfuscation for the local prototype — NOT cryptographically secure.
  let hash = 0;
  for (let i = 0; i < password.length; i++) {
    const chr = password.charCodeAt(i);
    hash = ((hash << 5) - hash) + chr;
    hash |= 0;
  }
  return hash.toString(16);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Store the session user object (works for both modes — the whole UI reads this). */
function persistSessionUser(user) {
  saveCurrentUserRaw(user);
}

function dbActive() {
  return typeof DB !== 'undefined' && DB.isConfigured();
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Register a new user.
 * Resolves { success: true, user } or { success: false, error: 'key' }
 * In local mode resolves immediately; in DB mode it is async.
 */
async function registerUser({ fullName, username, email, password }) {
  fullName = fullName.trim(); username = username.trim();
  email = email.trim().toLowerCase();

  if (dbActive()) {
    // Prevent duplicate username/email (profile + index rows are unique)
    const existing = getUsersRaw().find(u =>
      u.email === email || u.username.toLowerCase() === username.toLowerCase());
    const res = await DB.signUp({ email, password, fullName, username });
    if (!res.success) {
      if (res.error === 'emailNotConfirmed') {
        return { success: false, error: 'emailNotConfirmed' };
      }
      const msg = (res.error || '').toLowerCase();
      if (msg.includes('already') || msg.includes('duplicate')) {
        return { success: false, error: 'userExists' };
      }
      if (msg.includes('password')) return { success: false, error: 'passwordShort' };
      console.warn('[auth] signUp error:', res.error);
      return { success: false, error: existing ? 'userExists' : 'loginFailed' };
    }
    const user = {
      id: res.user.id, fullName, username, email,
      avatar: null, createdAt: new Date().toISOString(),
      bio: '', school: '', grade: '',
    };
    persistSessionUser(user);
    return { success: true, user };
  }

  // ── Local mode (original prototype behaviour) ──
  const users = getUsersRaw();
  if (users.find(u => u.username.toLowerCase() === username.toLowerCase() ||
                      u.email.toLowerCase() === email.toLowerCase())) {
    return { success: false, error: 'userExists' };
  }
  const user = {
    id:          generateId(),
    fullName:    fullName,
    username:    username,
    email:       email,
    passwordHash: hashPassword(password),
    avatar:      null,
    createdAt:   new Date().toISOString(),
    bio:         '',
    school:      '',
    grade:       '',
  };
  users.push(user);
  saveUsersRaw(users);
  const sessionUser = { ...user };
  delete sessionUser.passwordHash;
  persistSessionUser(sessionUser);
  return { success: true, user: sessionUser };
}

/**
 * Login an existing user. Accepts email or username.
 * Async in both modes.
 */
async function loginUser({ emailOrUsername, password, remember }) {
  const ident = emailOrUsername.trim().toLowerCase();

  if (dbActive()) {
    const email = await DB.resolveEmail(ident);
    let result = await DB.signIn(email, password);
    if (!result.success) {
      // Possibly an old local account that has not been migrated yet.
      const localUser = getUsersRaw().find(u =>
        u.email === ident || u.username.toLowerCase() === ident);
      if (localUser && localUser.passwordHash === hashPassword(password) && password.length >= 6) {
        const mig = await DB.migrateLocalAccount({
          email: localUser.email, password,
          fullName: localUser.fullName, username: localUser.username,
        });
        if (mig.success) {
          // Load the (already uploaded) profile and refresh the pointer
          await DB.pullAll();
          const prof = await DB.getProfile();
          if (prof) persistSessionUser(prof);
          else persistSessionUser({ ...localUser, id: DB.currentUid(), passwordHash: undefined });
          return { success: true, user: getCurrentUserRaw() };
        }
      }
      return { success: false, error: 'loginFailed' };
    }
    await DB.pullAll();
    const prof = await DB.getProfile();
    const user = prof || {
      id: result.user.id,
      fullName: result.user.user_metadata?.full_name || result.user.email,
      username: result.user.user_metadata?.username || '',
      email: result.user.email,
      avatar: null, createdAt: new Date().toISOString(),
      bio: '', school: '', grade: '',
    };
    persistSessionUser(user);
    return { success: true, user };
  }

  // ── Local mode ──
  const users = getUsersRaw();
  const found = users.find(u => u.email === ident || u.username.toLowerCase() === ident);
  if (!found || found.passwordHash !== hashPassword(password)) {
    return { success: false, error: 'loginFailed' };
  }
  const sessionUser = { ...found };
  delete sessionUser.passwordHash;
  persistSessionUser(sessionUser);
  if (remember) localStorage.setItem('mh_remember', '1');
  else          localStorage.removeItem('mh_remember');
  return { success: true, user: sessionUser };
}

/** Logout current user. NEVER deletes data — local or remote. */
async function logoutUser() {
  if (dbActive()) await DB.signOut();
  clearCurrentUser();
  localStorage.removeItem('mh_remember');
}

/** Get current logged-in user (or null). Synchronous. */
function getCurrentUser() {
  return getCurrentUserRaw();
}

/** Check if a user session exists. */
function isLoggedIn() {
  return getCurrentUserRaw() !== null;
}

/**
 * Update the current user's profile fields.
 * Does NOT update password — use changePassword() for that.
 */
async function updateProfile(fields) {
  const current = getCurrentUserRaw();
  if (!current) return { success: false };

  if (dbActive()) {
    const res = await DB.updateProfileRemote(fields);
    if (res.success) {
      const allowed = ['fullName', 'username', 'email', 'bio', 'school', 'grade', 'avatar'];
      const updated = { ...current };
      allowed.forEach(k => { if (fields[k] !== undefined) updated[k] = fields[k]; });
      persistSessionUser(updated);
      return { success: true, user: updated };
    }
    return { success: false };
  }

  const users = getUsersRaw();
  const idx = users.findIndex(u => u.id === current.id);
  if (idx === -1) return { success: false };
  const allowed = ['fullName', 'username', 'email', 'bio', 'school', 'grade', 'avatar'];
  allowed.forEach(k => {
    if (fields[k] !== undefined) users[idx][k] = fields[k];
  });
  saveUsersRaw(users);
  const updated = { ...users[idx] };
  delete updated.passwordHash;
  persistSessionUser(updated);
  return { success: true, user: updated };
}

/**
 * Change current user's password.
 */
async function changePassword({ currentPassword, newPassword }) {
  const current = getCurrentUserRaw();
  if (!current) return { success: false, error: 'fieldRequired' };

  if (dbActive()) {
    // Verify current password by re-signing in
    const email = current.email;
    const check = await DB.signIn(email, currentPassword);
    if (!check.success) return { success: false, error: 'loginFailed' };
    const res = await DB.changePasswordRemote(newPassword);
    return res.success ? { success: true } : { success: false, error: 'loginFailed' };
  }

  const users = getUsersRaw();
  const idx = users.findIndex(u => u.id === current.id);
  if (idx === -1) return { success: false };
  if (users[idx].passwordHash !== hashPassword(currentPassword)) {
    return { success: false, error: 'loginFailed' };
  }
  users[idx].passwordHash = hashPassword(newPassword);
  saveUsersRaw(users);
  return { success: true };
}

// ── Demo account seeder (LOCAL MODE ONLY) ────────────────────────────────────

/**
 * Seed a demo account if no users exist and Supabase is not configured.
 * Demo: email: demo@memoryhelper.app  password: demo1234
 */
async function seedDemoAccount() {
  if (dbActive()) return; // real backend — no demo account
  const users = getUsersRaw();
  if (users.length > 0) return;

  await registerUser({
    fullName: 'Demo Student',
    username: 'demostudent',
    email:    'demo@memoryhelper.app',
    password: 'demo1234',
  });
  clearCurrentUser();
}
