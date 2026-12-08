/**
 * storage.js
 * localStorage abstraction layer for Memory Helper.
 * All keys prefixed with 'mh_' to avoid collisions.
 * Schools / Subjects / Teachers / Homework have been removed.
 */

const STORAGE_KEYS = {
  reminders:   'mh_reminders',
  users:       'mh_users',
  currentUser: 'mh_current_user',
  theme:       'mh_theme',
  lang:        'mh_lang',
  messages:    'mh_messages',
  readNotifs:  'mh_read_notifs',
  subjects:    'mh_subjects',
  teachers:    'mh_teachers',
};

// ── Generic helpers ───────────────────────────────────────────────────────────

function storageGet(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    console.error('Storage write failed for key:', key);
    return false;
  }
}

function storageRemove(key) {
  localStorage.removeItem(key);
}

// ── Reminder storage ──────────────────────────────────────────────────────────

function getRemindersRaw()        { return storageGet(STORAGE_KEYS.reminders, []); }
function saveRemindersRaw(data)   { return storageSet(STORAGE_KEYS.reminders, data); }

// ── User storage ──────────────────────────────────────────────────────────────

function getUsersRaw()            { return storageGet(STORAGE_KEYS.users, []); }
function saveUsersRaw(users)      { return storageSet(STORAGE_KEYS.users, users); }
function getCurrentUserRaw()      { return storageGet(STORAGE_KEYS.currentUser, null); }
function saveCurrentUserRaw(user) { return storageSet(STORAGE_KEYS.currentUser, user); }
function clearCurrentUser()       { storageRemove(STORAGE_KEYS.currentUser); }

// ── Notification read-state ───────────────────────────────────────────────────

function getReadNotifIds()        { return storageGet(STORAGE_KEYS.readNotifs, []); }
function saveReadNotifIds(ids)    { return storageSet(STORAGE_KEYS.readNotifs, ids); }

// ── Message storage ───────────────────────────────────────────────────────────

function getMessagesRaw()         { return storageGet(STORAGE_KEYS.messages, []); }
function saveMessagesRaw(msgs)    { return storageSet(STORAGE_KEYS.messages, msgs); }

// ── Subject / Teacher storage (user-created only, no seed data) ───────────────

function getSubjectsRaw()         { return storageGet(STORAGE_KEYS.subjects, []); }
function saveSubjectsRaw(data)    { return storageSet(STORAGE_KEYS.subjects, data); }
function getTeachersRaw()         { return storageGet(STORAGE_KEYS.teachers, []); }
function saveTeachersRaw(data)    { return storageSet(STORAGE_KEYS.teachers, data); }

// ── Theme / Lang ──────────────────────────────────────────────────────────────

function getTheme()               { return storageGet(STORAGE_KEYS.theme, 'light'); }
function saveTheme(theme)         { return storageSet(STORAGE_KEYS.theme, theme); }

// ── Export / Import ───────────────────────────────────────────────────────────

/**
 * Export only the current user's data.
 * Pass userId to scope the export — avoids leaking other accounts' data.
 */
function exportAllData(userId = null) {
  const reminders = userId ? getRemindersRaw().filter(r => r.userId === userId) : getRemindersRaw();
  const subjects  = userId ? getSubjectsRaw().filter(s => s.userId === userId)  : getSubjectsRaw();
  const teachers  = userId ? getTeachersRaw().filter(t => t.userId === userId)  : getTeachersRaw();
  const messages  = getMessagesRaw(); // messages are not user-scoped in this build

  return {
    reminders,
    messages,
    subjects,
    teachers,
    exportedAt: new Date().toISOString(),
    version:    '2.2',
  };
}

/**
 * Import data back in, scoped to a specific user.
 * Any records in the import file that already belong to another userId are
 * re-stamped with the current user's id so they don't contaminate other
 * accounts or get invisible when filtered by userId.
 */
function importAllData(data, userId = null) {
  if (Array.isArray(data.reminders)) {
    const existing = getRemindersRaw();
    const importedIds = new Set(existing.map(r => r.id));
    data.reminders.forEach(r => {
      if (!importedIds.has(r.id)) {
        // Re-stamp with current user's id so it appears under their account
        existing.push({ ...r, userId: userId || r.userId });
        importedIds.add(r.id);
      }
    });
    saveRemindersRaw(existing);
  }
  if (Array.isArray(data.subjects)) {
    const existing = getSubjectsRaw();
    const importedIds = new Set(existing.map(s => s.id));
    data.subjects.forEach(s => {
      if (!importedIds.has(s.id)) {
        existing.push({ ...s, userId: userId || s.userId });
        importedIds.add(s.id);
      }
    });
    saveSubjectsRaw(existing);
  }
  if (Array.isArray(data.teachers)) {
    const existing = getTeachersRaw();
    const importedIds = new Set(existing.map(t => t.id));
    data.teachers.forEach(tc => {
      if (!importedIds.has(tc.id)) {
        existing.push({ ...tc, userId: userId || tc.userId });
        importedIds.add(tc.id);
      }
    });
    saveTeachersRaw(existing);
  }
  if (Array.isArray(data.messages)) saveMessagesRaw(data.messages);
}

// ── Clear app data (keeps user accounts) ─────────────────────────────────────
// Wipes tasks, subjects, teachers, and notification read-state only for the
// specified user — other users' data is preserved.
// Pass userId = null to wipe ALL users (admin/full reset only).

function clearAppData(userId = null) {
  if (userId) {
    // Scoped wipe: remove only the current user's records from each array
    saveRemindersRaw(getRemindersRaw().filter(r => r.userId !== userId));
    saveSubjectsRaw(getSubjectsRaw().filter(s => s.userId !== userId));
    saveTeachersRaw(getTeachersRaw().filter(t => t.userId !== userId));
    // Read-state ids are derived from reminder ids; prune them too
    const remaining   = new Set(getRemindersRaw().filter(r => r.userId !== userId).map(r => r.id));
    const prunedReads = getReadNotifIds().filter(id => {
      // Notif ids are prefixed: 'o-remId', 'd-remId', etc.
      const remId = id.replace(/^[a-z]-/, '');
      return remaining.has(remId);
    });
    saveReadNotifIds(prunedReads);
    // Wipe messages (not user-scoped in this build — same as before)
    storageRemove(STORAGE_KEYS.messages);
  } else {
    // Full wipe (original behaviour, preserved for clearAllStorage path)
    storageRemove(STORAGE_KEYS.reminders);
    storageRemove(STORAGE_KEYS.messages);
    storageRemove(STORAGE_KEYS.readNotifs);
    storageRemove(STORAGE_KEYS.subjects);
    storageRemove(STORAGE_KEYS.teachers);
  }
  // Also wipe legacy keys from old versions so no leftover demo data appears
  ['mh_schools','mh_homework','mh_notifications','mh_sent_notifs'].forEach(k => localStorage.removeItem(k));
}

// ── Wipe everything including accounts ───────────────────────────────────────

function clearAllStorage() {
  Object.values(STORAGE_KEYS).forEach(k => storageRemove(k));
  ['mh_schools','mh_homework','mh_notifications','mh_sent_notifs'].forEach(k => localStorage.removeItem(k));
}

// ── ID generator ─────────────────────────────────────────────────────────────

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
}

// ── Stubs for legacy calls from removed School/Homework entities ─────────────
// Schools and Homework-as-a-separate-entity have been intentionally left out
// (their functionality lives in Tasks + Subjects + Teachers now). These no-op
// stubs just prevent reference errors if anything still calls them.

function getSchoolsRaw()       { return []; }
function saveSchoolsRaw()      {}
function getHomeworkRaw()      { return []; }
function saveHomeworkRaw()     {}
