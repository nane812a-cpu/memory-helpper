/**
 * Integration test for Memory Helper persistence + sync.
 * Simulates a browser (localStorage + window) and a Supabase backend
 * (in-memory tables with user_id isolation / RLS-like checks).
 *
 * Run: node test-integration.js
 */

// ── Browser environment mocks ────────────────────────────────────────────────
function makeLocalStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    key: i => [...m.keys()][i],
    get length() { return m.size; },
    clear: () => m.clear(),
    _dump: () => Object.fromEntries(m),
  };
}

globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.showToast = (msg, type) => { globalThis.__lastToast = { msg, type }; };
globalThis.t = k => k;
globalThis.renderPage = () => {};
globalThis.App = { currentPage: 'dashboard', dataLoading: false };
globalThis.localStorage = makeLocalStorage();  // needed during module-load eval

// ── Fake Supabase ────────────────────────────────────────────────────────────
function makeFakeSupabase() {
  const st = {
    users: [],               // {id, email, pw, user_metadata}
    session: null,
    tables: { reminders: [], subjects: [], teachers: [], profiles: [], user_index: [] },
  };

  const sessionUid = () => st.session?.user?.id || null;

  function builder(table, mode, fields) {
    const conds = [];
    const b = {
      eq(c, v) { conds.push([c, v]); return b; },
      maybeSingle: async () => {
        const res = await b;
        return { data: res.data?.[0] ?? null, error: null };
      },
      then: async (resolve) => {
        const arr = st.tables[table];
        let matching;
        if (mode === 'select') {
          matching = arr.filter(r => conds.every(([c, v]) => r[c] === v));
          resolve({ data: matching.map(r => ({ ...r })), error: null });
        } else if (mode === 'delete') {
          // RLS: delete only allowed on rows owned by the session user
          const uidNow = sessionUid();
          const allowed = arr.filter(r => conds.every(([c, v]) => r[c] === v) &&
                                          (r.user_id === undefined || r.user_id === uidNow));
          st.tables[table] = arr.filter(r => !allowed.includes(r));
          resolve({ data: null, error: null });
        } else if (mode === 'update') {
          const uidNow = sessionUid();
          const allowed = arr.filter(r => conds.every(([c, v]) => r[c] === v) &&
                                          (r.user_id === undefined || r.user_id === uidNow));
          allowed.forEach(r => Object.assign(r, fields));
          resolve({ data: null, error: null });
        }
      },
    };
    return b;
  }

  const client = {
    auth: {
      async signUp({ email, password, options }) {
        if (st.users.find(u => u.email === email.toLowerCase()))
          return { data: {}, error: { message: 'User already registered' } };
        if ((password || '').length < 6) return { data: {}, error: { message: 'Password should be at least 6 characters' } };
        const user = { id: 'uuid-' + (st.users.length + 1), email: email.toLowerCase(), pw: password, user_metadata: options?.data || {} };
        st.users.push(user);
        st.session = { user };
        return { data: { user, session: st.session }, error: null };
      },
      async signInWithPassword({ email, password }) {
        const u = st.users.find(u => u.email === email.toLowerCase());
        if (!u || u.pw !== password) return { data: {}, error: { message: 'Invalid login credentials' } };
        st.session = { user: u };
        return { data: { user: u, session: st.session }, error: null };
      },
      async signOut() { st.session = null; return { error: null }; },
      async getSession() { return { data: { session: st.session } }; },
      async getUser() { return { data: { user: st.session?.user || null } }; },
      async updateUser({ password, email }) {
        if (!st.session) return { error: { message: 'no session' } };
        if (password) st.session.user.pw = password;
        if (email) st.session.user.email = email.toLowerCase();
        return { error: null };
      },
    },
    from(table) {
      return {
        select: () => builder(table, 'select'),
        delete: () => builder(table, 'delete'),
        update: (f) => builder(table, 'update', f),
        upsert: async (rowOrRows) => {
          const arr = Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows];
          const uidNow = sessionUid();
          for (const row of arr) {
            if (row.user_id !== undefined && uidNow && row.user_id !== uidNow) {
              return { data: null, error: { message: 'new row violates row-level security policy' } };
            }
            const i = st.tables[table].findIndex(r => r.id === row.id);
            if (i === -1) st.tables[table].push({ ...row });
            else Object.assign(st.tables[table][i], row);
          }
          return { data: arr, error: null };
        },
        insert: async (rowOrRows) => {
          const arr = Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows];
          for (const row of arr) {
            if (table === 'user_index' && st.tables.user_index.find(r => r.username === row.username)) {
              return { data: null, error: { message: 'duplicate key username' } };
            }
            if (row.user_id !== undefined && sessionUid() && row.user_id !== sessionUid()) {
              return { data: null, error: { message: 'RLS violation' } };
            }
            st.tables[table].push({ ...row });
          }
          return { data: arr, error: null };
        },
      };
    },
    _st: st,
  };
  return client;
}

const fake = makeFakeSupabase();
globalThis.supabase = { createClient: () => fake };

// ── Load app modules (single eval → shared scope) ────────────────────────────
const fs = require('fs');
const path = require('path');
const files = ['translations.js', 'storage.js', 'config.js', 'db.js', 'auth.js',
               'reminders.js', 'subjects.js', 'teachers.js'];
let code = files.map(f => fs.readFileSync(path.join(__dirname, 'js', f), 'utf8')).join('\n;\n');
code += '\n;globalThis.SUPABASE_CONFIG = SUPABASE_CONFIG; globalThis.DB = DB;';
(0, eval)(code);

// ── Test helpers ─────────────────────────────────────────────────────────────
let passed = 0, failed = 0;
function assert(cond, name) {
  if (cond) { passed++; console.log('  ✓', name); }
  else      { failed++; console.log('  ✗ FAIL:', name); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function settle() { await sleep(60); } // let fire-and-forget pushes complete

async function main() {
// ── PART 1: DATABASE MODE ────────────────────────────────────────────────────
console.log('\n■ DATABASE MODE (Supabase configured)');

SUPABASE_CONFIG.url = 'https://test.supabase.co';
SUPABASE_CONFIG.anonKey = 'test-anon-key';

// Fresh device #1
globalThis.localStorage = makeLocalStorage();
const fresh1 = makeLocalStorage(); globalThis.localStorage = fresh1;

let r = await DB.init();
assert(r === false, 'init: no session yet → false');
assert(DB.isConfigured(), 'DB configured');

// Test 1: register + add 3 assignments
r = await registerUser({ fullName: 'Alice', username: 'alice', email: 'alice@x.com', password: 'pass123' });
assert(r.success, 'register Alice succeeds');
const aliceId = r.user.id;
assert(/uuid-/.test(aliceId), 'user id is the Supabase uid');

addReminder({ title: 'HW1', date: '2026-02-01', priority: 'normal' }, aliceId);
addReminder({ title: 'HW2', date: '2026-02-02', priority: 'important' }, aliceId);
addReminder({ title: 'HW3', date: '2026-02-03', priority: 'urgent' }, aliceId);
await settle();
assert(getReminders(aliceId).length === 3, 'Alice has 3 tasks locally');
assert(fake._st.tables.reminders.length === 3, '3 task rows pushed to the database');
assert(fake._st.tables.reminders.every(x => x.user_id === aliceId), 'rows carry Alice user_id');
assert(fake._st.tables.profiles.length === 1, 'profile row created');

// Test 6 (mutations)
const hw1 = getReminders(aliceId)[0];
updateReminder(hw1.id, { title: 'HW1 edited' });
completeReminder(hw1.id);
await settle();
const other = getReminders(aliceId).find(x => x.id !== hw1.id && x.id !== getReminders(aliceId)[1]?.id);
deleteReminder(getReminders(aliceId)[1].id);
await settle();
const afterMut = getReminders(aliceId);
assert(afterMut.find(x => x.id === hw1.id)?.title === 'HW1 edited', 'edit saved');
assert(afterMut.find(x => x.id === hw1.id)?.completed === true, 'completion saved');
assert(afterMut.length === 2, 'delete saved (3 → 2)');

// Test 3: logout, log back in (same device)
await logoutUser();
assert(isLoggedIn() === false, 'logged out');
await settle();
r = await loginUser({ emailOrUsername: 'alice@x.com', password: 'pass123', remember: false });
assert(r.success, 'log back in as Alice');
assert(getCurrentUser().id === aliceId, 'same uid restored');
assert(getReminders(aliceId).length === 2, 'tasks restored after re-login (2 after delete)');
assert(getReminders(aliceId).find(x => x.title === 'HW1 edited'), 'edited title restored');

// Test 3b: LOG OUT + LOG IN FROM A COMPLETELY DIFFERENT DEVICE
await logoutUser();
globalThis.localStorage = makeLocalStorage(); // fresh browser on device #2
r = await DB.init();
assert(r === false, 'device 2: no session');
r = await loginUser({ emailOrUsername: 'alice@x.com', password: 'pass123', remember: false });
assert(r.success, 'device 2: login Alice');
const aliceId2 = getCurrentUser().id;
assert(aliceId2 === aliceId, 'same uid on device 2');
// loginUser already pulled — verify
assert(getReminders(aliceId2).length === 2, 'device 2: all tasks synced from database');
assert(getReminders(aliceId2).find(x => x.title === 'HW1 edited'), 'device 2: edit synced');
assert(getReminders(aliceId2).find(x => x.id === hw1.id).completed === true, 'device 2: completion synced');

// Test 2 (refresh): simulate reload — verify data is in localStorage from earlier pull
// (In a real browser, DB.init() would restore the Supabase session from localStorage;
// our in-memory fake doesn't persist session there, so we just verify local data.)
const dataStillInLS = getReminders(getCurrentUser().id).length;
assert(dataStillInLS === 2, 'refresh: previously pulled data persists in localStorage (2 tasks)');

// Test 4: different account sees nothing of Alice's
await logoutUser();
r = await registerUser({ fullName: 'Bob', username: 'bob', email: 'bob@x.com', password: 'pass456' });
assert(r.success, 'register Bob');
const bobId = r.user.id;
assert(bobId !== aliceId, 'Bob has a different uid');
assert(getReminders(bobId).length === 0, 'Bob sees 0 tasks (isolation)');
assert(fake._st.tables.reminders.filter(x => x.user_id === bobId).length === 0, 'no Bob rows in DB yet');
// Bob tries to write a row stamped with Alice's id → RLS must reject
const forged = await fake.from('reminders').upsert({ id: 'evil', user_id: aliceId, title: 'hack' });
assert(!!forged.error, 'RLS blocks cross-user write');
// Bob's own task
addReminder({ title: 'Bob HW', date: '2026-02-05', priority: 'normal' }, bobId);
await settle();
assert(getReminders(aliceId2).every(x => x.userId === aliceId2) && !getReminders(aliceId2).some(x => x.title === 'Bob HW'), 'Alice list still clean');

// Test 5: log back into Alice
await logoutUser();
globalThis.localStorage = makeLocalStorage(); // yet another device for good measure
r = await loginUser({ emailOrUsername: 'alice', password: 'pass123', remember: false }); // login by USERNAME
assert(r.success, 'login by username (via user_index) works');
assert(getReminders(getCurrentUser().id).length === 2, 'Alice tasks restored on third device');

// Offline queue: cut the network, add a task, restore, flush
const realUpsert = fake.from; let upsertCalls = 0;
fake.from = (t) => { const q = realUpsert(t); return { ...q, upsert: async (rows) => { upsertCalls++; throw new Error('network down'); } }; };
addReminder({ title: 'Offline HW', date: '2026-02-09', priority: 'normal' }, getCurrentUser().id);
await settle();
assert(getReminders(getCurrentUser().id).length === 3, 'offline add stored locally');
assert(JSON.parse(localStorage.getItem('mh_pending_sync')).length >= 1, 'failed push queued for retry');
fake.from = realUpsert;
await DB.flushQueue();
await settle();
assert(JSON.parse(localStorage.getItem('mh_pending_sync') || '[]').length === 0, 'queue drained after reconnect');
assert(fake._st.tables.reminders.filter(x => x.title === 'Offline HW').length === 1, 'offline task reached database');

// clearAppData scoped: Bob's rows must survive Alice clearing hers
await clearAppData(getCurrentUser().id);
await DB.clearRemoteUserData();
assert(fake._st.tables.reminders.filter(x => x.user_id === aliceId).length === 0, 'Alice remote rows cleared');
assert(fake._st.tables.reminders.filter(x => x.user_id === bobId).length === 1, 'Bob rows untouched');

// Password change (DB mode)
r = await changePassword({ currentPassword: 'pass123', newPassword: 'newpass1' });
assert(r.success, 'change password (DB mode)');

// Profile update (DB mode)
r = await updateProfile({ fullName: 'Alice A.', school: 'Riverside' });
assert(r.success, 'update profile (DB mode)');
assert(fake._st.tables.profiles.find(p => p.id === aliceId)?.full_name === 'Alice A.', 'profile row updated');

// ── PART 2: LOCAL MODE (no Supabase) ─────────────────────────────────────────
console.log('\n■ LOCAL MODE (Supabase not configured) — original app behaviour');

globalThis.localStorage = makeLocalStorage();
// Re-eval all modules with an empty config (unconfigured)
{
  const reeval = files.map(f => f === 'config.js'
    ? 'const SUPABASE_CONFIG = { url: "", anonKey: "" }; function supabaseConfigured() { return false; }'
    : fs.readFileSync(path.join(__dirname, 'js', f), 'utf8')).join('\n;\n')
    + '\n;globalThis.SUPABASE_CONFIG = SUPABASE_CONFIG; globalThis.DB = DB;';
  (0, eval)(reeval);
}

await seedDemoAccount();
r = await registerUser({ fullName: 'Local User', username: 'localu', email: 'lu@x.com', password: 'localpw1' });
assert(r.success, 'local: register works');
const luId = r.user.id;
addReminder({ title: 'LHW1', date: '2026-03-01' }, luId);
addReminder({ title: 'LHW2', date: '2026-03-02' }, luId);
addReminder({ title: 'LHW3', date: '2026-03-03' }, luId);
await logoutUser();
r = await loginUser({ emailOrUsername: 'lu@x.com', password: 'localpw1', remember: false });
assert(r.success, 'local: re-login works');
assert(getReminders(getCurrentUser().id).length === 3, 'local: 3 tasks survive logout/login');

// Multi-user local isolation + scoped clear
r = await registerUser({ fullName: 'Second', username: 'second', email: 's@x.com', password: 'secondpw' });
const sId = r.user.id;
assert(getReminders(sId).length === 0, 'local: second user sees 0 tasks');
clearAppData(luId);
assert(getRemindersRaw().filter(x => x.userId === luId).length === 0, 'local: scoped clear removed first user data');
assert(getRemindersRaw().filter(x => x.userId === sId).length === 0, 'local: second user still empty (untouched)');
// re-add for lu to prove storage intact for other user afterwards
addReminder({ title: 'S-HW', date: '2026-03-04' }, sId);
assert(getReminders(sId).length === 1, 'local: second user can still add tasks');

// Ownership guards (local mode): second user trying to touch first user's remaining data
// First user has tasks cleared already, so re-add one to test cross-user guard.
// Save as luId user and add a task to attack:
saveCurrentUserRaw({ id: luId, fullName: 'Local User' });
const targetTask = addReminder({ title: 'LHW-target', date: '2026-03-10' }, luId);
// Now switch back to sId and try to modify/delete luId's task
saveCurrentUserRaw({ id: sId, fullName: 'Second' });
const updRes = updateReminder(targetTask.id, { title: 'HACKED' });
assert(updRes === null, 'local: cross-user edit blocked');
deleteReminder(targetTask.id);
assert(getRemindersRaw().find(x => x.id === targetTask.id) !== undefined, 'local: cross-user delete blocked');

console.log(`\n═══ RESULT: ${passed} passed, ${failed} failed ═══`);
process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
