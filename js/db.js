/**
 * db.js — Database persistence layer (Supabase) for Memory Helper.
 *
 * Strategy: LOCAL-FIRST WITH BACKGROUND SYNC
 *   - All reads stay synchronous from localStorage (the whole UI depends on
 *     that), and every write also mirrors to Supabase.
 *   - On login / page load, remote rows are pulled and merged with the
 *     local store (newest edit wins, keyed by id).
 *   - If the network or database is unavailable, writes queue in
 *     localStorage (`mh_pending_sync`) and retry automatically; the user is
 *     warned with a toast, and nothing is silently discarded.
 *   - If Supabase is not configured (js/config.js empty), every DB.* call
 *     degrades to a no-op and the app behaves exactly as the original
 *     localStorage-only version.
 *
 * Security: every table row carries user_id, and Row Level Security
 * (see supabase-setup.sql) restricts select/insert/update/delete to rows
 * where auth.uid() = user_id, so accounts can never read or overwrite
 * each other's data — even if someone edits localStorage by hand.
 */

const DB = (() => {
  const PENDING_KEY = 'mh_pending_sync';
  let client     = null;   // Supabase client
  let uid        = null;   // current Supabase auth user id (uuid)
  let configured = false;
  let flushing   = false;

  // ── Setup ─────────────────────────────────────────────────────────────────

  function isConfigured() { return configured && !!client; }

  /**
   * Initialise. Safe to call always — resolves immediately when unconfigured.
   * Returns true if a valid session was restored.
   */
  async function init() {
    if (!supabaseConfigured() || typeof window.supabase === 'undefined') {
      console.info('[DB] Supabase not configured — running in local-storage mode.');
      return false;
    }
    try {
      client = window.supabase.createClient(SUPABASE_CONFIG.url.trim(), SUPABASE_CONFIG.anonKey.trim());
      configured = true;
      const { data } = await client.auth.getSession();
      if (data?.session?.user) {
        uid = data.session.user.id;
        return true;
      }
    } catch (e) {
      console.warn('[DB] init failed, falling back to local mode:', e?.message || e);
      configured = false;
    }
    return false;
  }

  function requireClient() {
    if (!isConfigured()) return null;
    return client;
  }

  function currentUid() { return uid; }
  function setUid(v)   { uid = v; }

  // ── Offline op queue ──────────────────────────────────────────────────────

  function getQueue()   { return storageGet(PENDING_KEY, []); }
  function saveQueue(q) { storageSet(PENDING_KEY, q); }

  function enqueue(op) {
    const q = getQueue();
    // Collapse repeated upserts of the same row; always keep latest payload
    const idx = q.findIndex(o => o.type === op.type && o.payload?.id === op.payload?.id);
    if (idx !== -1) q.splice(idx, 1);
    q.push(op);
    saveQueue(q);
  }

  let lastWarnAt = 0;
  function warnSaveFailed() {
    const now = Date.now();
    if (now - lastWarnAt < 5000) return; // don't spam toasts
    lastWarnAt = now;
    if (typeof showToast === 'function' && typeof t === 'function') {
      showToast(t('saveFailed'), 'error');
    }
  }

  /** Retry everything that failed earlier. Called after login and on 'online'. */
  async function flushQueue() {
    if (!isConfigured() || flushing || !uid) return;
    const q = getQueue();
    if (q.length === 0) return;
    flushing = true;
    const remaining = [];
    for (const op of q) {
      try {
        await runOp(op);
      } catch {
        remaining.push(op);
      }
    }
    saveQueue(remaining);
    flushing = false;
    if (remaining.length === 0 && typeof renderPage === 'function' && typeof App !== 'undefined' && App.dataLoading === false) {
      // Data may have arrived — refresh whatever page is open
      try { renderPage(App.currentPage); } catch {}
    }
  }

  async function runOp(op) {
    const c = requireClient(); if (!c) throw new Error('not configured');
    switch (op.type) {
      case 'reminder.upsert': {
        const { error } = await c.from('reminders').upsert(op.payload, { onConflict: 'id' });
        if (error) throw error; return;
      }
      case 'reminder.delete': {
        const { error } = await c.from('reminders').delete().eq('id', op.payload.id).eq('user_id', uid);
        if (error) throw error; return;
      }
      case 'subject.upsert': {
        const { error } = await c.from('subjects').upsert(op.payload, { onConflict: 'id' });
        if (error) throw error; return;
      }
      case 'subject.delete': {
        const { error } = await c.from('subjects').delete().eq('id', op.payload.id).eq('user_id', uid);
        if (error) throw error; return;
      }
      case 'teacher.upsert': {
        const { error } = await c.from('teachers').upsert(op.payload, { onConflict: 'id' });
        if (error) throw error; return;
      }
      case 'teacher.delete': {
        const { error } = await c.from('teachers').delete().eq('id', op.payload.id).eq('user_id', uid);
        if (error) throw error; return;
      }
      default: return;
    }
  }

  /** Push an op: immediate attempt, queue + warn on failure. */
  async function push(type, payload) {
    if (!isConfigured() || !uid) return;
    const op = { type, payload, at: new Date().toISOString() };
    try {
      await runOp(op);
    } catch (e) {
      console.warn('[DB] push failed, queued for retry:', type, e?.message || e);
      enqueue(op);
      warnSaveFailed();
    }
  }

  // ── Row mapping ───────────────────────────────────────────────────────────

  function reminderToRow(r) {
    return {
      id:          r.id,
      user_id:     uid,
      title:       r.title,
      description: r.description || '',
      subject:     r.subject || '',
      teacher:     r.teacher || '',
      date:        r.date || '',
      time:        r.time || '',
      priority:    r.priority || 'normal',
      completed:   !!r.completed,
      completed_at: r.completedAt || null,
      created_at:  r.createdAt || new Date().toISOString(),
      updated_at:  r.updatedAt || r.createdAt || new Date().toISOString(),
    };
  }

  function reminderFromRow(row) {
    return {
      id:          row.id,
      userId:      row.user_id,
      title:       row.title,
      description: row.description || '',
      subject:     row.subject || '',
      teacher:     row.teacher || '',
      date:        row.date || '',
      time:        row.time || '',
      priority:    row.priority || 'normal',
      completed:   !!row.completed,
      completedAt: row.completed_at || null,
      createdAt:   row.created_at || null,
      updatedAt:   row.updated_at || null,
    };
  }

  function subjectToRow(s) {
    return { id: s.id, user_id: uid, name: s.name, color: s.color || '#2563eb',
             created_at: s.createdAt || new Date().toISOString() };
  }
  function subjectFromRow(row) {
    return { id: row.id, userId: row.user_id, name: row.name, color: row.color,
             createdAt: row.created_at };
  }

  function teacherToRow(tc) {
    return { id: tc.id, user_id: uid, name: tc.name,
             created_at: tc.createdAt || new Date().toISOString() };
  }
  function teacherFromRow(row) {
    return { id: row.id, userId: row.user_id, name: row.name,
             createdAt: row.created_at };
  }

  // ── Public push helpers (called by reminders/subjects/teachers CRUD) ──────

  function pushReminder(r)  { return push('reminder.upsert', reminderToRow(r)); }
  function deleteReminderRemote(id) { return push('reminder.delete', { id }); }
  function pushSubject(s)   { return push('subject.upsert', subjectToRow(s)); }
  function deleteSubjectRemote(id) { return push('subject.delete', { id }); }
  function pushTeacher(tc)  { return push('teacher.upsert', teacherToRow(tc)); }
  function deleteTeacherRemote(id) { return push('teacher.delete', { id }); }

  // ── Pull + merge ─────────────────────────────────────────────────────────

  /**
   * Fetch all of the current user's rows from Supabase and merge them with
   * the local store. Newer edit wins (by updatedAt, id-keyed). Local-only
   * rows (e.g. created while offline on this device) are pushed up.
   */
  async function pullAll() {
    if (!isConfigured() || !uid) return;
    try {
      const [remRes, subjRes, teaRes] = await Promise.all([
        client.from('reminders').select('*').eq('user_id', uid),
        client.from('subjects').select('*').eq('user_id', uid),
        client.from('teachers').select('*').eq('user_id', uid),
      ]);
      if (remRes.error) throw remRes.error;
      if (subjRes.error) throw subjRes.error;
      if (teaRes.error) throw teaRes.error;

      // ── Reminders ──
      const remoteRems   = (remRes.data || []).map(reminderFromRow);
      const localAllRems = getRemindersRaw();
      const localMine    = localAllRems.filter(r => r.userId === uid);
      const byId         = new Map(localMine.map(r => [r.id, r]));
      remoteRems.forEach(rr => {
        const lr = byId.get(rr.id);
        if (!lr) { byId.set(rr.id, rr); return; }
        const lrTime = new Date(lr.updatedAt || lr.createdAt || 0).getTime();
        const rrTime = new Date(rr.updatedAt || rr.createdAt || 0).getTime();
        if (rrTime > lrTime) byId.set(rr.id, rr);
      });
      const otherUsersRems = localAllRems.filter(r => r.userId !== uid);
      const mergedRems    = [...otherUsersRems, ...byId.values()];
      saveRemindersRaw(mergedRems);

      // Push rows that only exist locally (created on this device, incl. offline)
      const remoteIds = new Set(remoteRems.map(r => r.id));
      localMine.forEach(lr => {
        if (!remoteIds.has(lr.id)) pushReminder(lr);
      });

      // ── Subjects ──
      const remoteSubjs   = (subjRes.data || []).map(subjectFromRow);
      const localAllSubjs = getSubjectsRaw();
      const localMySubjs  = localAllSubjs.filter(s => s.userId === uid);
      const subjIds       = new Set(localMySubjs.map(s => s.id));
      const addSubjs      = remoteSubjs.filter(s => !subjIds.has(s.id));
      if (addSubjs.length) saveSubjectsRaw([...localAllSubjs, ...addSubjs]);
      const remoteSubjIds = new Set(remoteSubjs.map(s => s.id));
      localMySubjs.forEach(s => { if (!remoteSubjIds.has(s.id)) pushSubject(s); });

      // ── Teachers ──
      const remoteTeas    = (teaRes.data || []).map(teacherFromRow);
      const localAllTeas  = getTeachersRaw();
      const localMyTeas   = localAllTeas.filter(x => x.userId === uid);
      const teaIds        = new Set(localMyTeas.map(x => x.id));
      const addTeas       = remoteTeas.filter(x => !teaIds.has(x.id));
      if (addTeas.length) saveTeachersRaw([...localAllTeas, ...addTeas]);
      const remoteTeaIds  = new Set(remoteTeas.map(x => x.id));
      localMyTeas.forEach(x => { if (!remoteTeaIds.has(x.id)) pushTeacher(x); });
    } catch (e) {
      console.warn('[DB] pull failed:', e?.message || e);
      if (typeof showToast === 'function' && typeof t === 'function') {
        showToast(t('syncFailed'), 'error');
      }
    }
  }

  // ── Clear (Settings → Clear Data) ────────────────────────────────────────

  async function clearRemoteUserData() {
    if (!isConfigured() || !uid) return;
    try {
      await Promise.all([
        client.from('reminders').delete().eq('user_id', uid),
        client.from('subjects').delete().eq('user_id', uid),
        client.from('teachers').delete().eq('user_id', uid),
      ]);
      saveQueue([]);
    } catch (e) {
      console.warn('[DB] remote clear failed:', e?.message || e);
      warnSaveFailed();
    }
  }

  // ── Auth ──────────────────────────────────────────────────────────────────

  async function signUp({ email, password, fullName, username }) {
    const { data, error } = await client.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: { data: { full_name: fullName, username } },
    });
    if (error) return { success: false, error: error.message };
    if (!data.session) {
      return { success: false, error: 'emailNotConfirmed' };
    }
    uid = data.user.id;
    // Create profile + username index rows
    await client.from('profiles').upsert({
      id: uid, full_name: fullName, username, school: '', grade: '', bio: '', avatar: '',
    }, { onConflict: 'id' });
    if (username) {
      // Plain insert: if the username is already taken, the unique constraint
      // rejects it (never overwrite another user's username→email mapping).
      const { error: idxErr } = await client.from('user_index').insert({
        username: username.trim().toLowerCase(), email: email.trim().toLowerCase(), user_id: uid,
      });
      if (idxErr) console.warn('[DB] username index insert failed:', idxErr.message);
    }
    return { success: true, user: data.user, session: data.session };
  }

  /** Resolve a login identifier (email or username) to an email address. */
  async function resolveEmail(identifier) {
    const ident = identifier.trim().toLowerCase();
    if (ident.includes('@')) return ident;
    if (!isConfigured()) return ident;
    const { data } = await client.from('user_index').select('email').eq('username', ident).maybeSingle();
    return data?.email || ident; // fall back to identifier; sign-in will just fail
  }

  async function signIn(email, password) {
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error) return { success: false, error: 'loginFailed' };
    uid = data.user.id;
    return { success: true, user: data.user, session: data.session };
  }

  async function signOut() {
    if (!client) return;
    try { await client.auth.signOut(); } catch {}
    uid = null;
  }

  async function getProfile() {
    const { data, error } = await client.from('profiles').select('*').eq('id', uid).maybeSingle();
    if (error || !data) return null;
    return {
      id:       data.id,
      fullName: data.full_name || '',
      username: data.username || '',
      email:    (await client.auth.getUser()).data?.user?.email || '',
      avatar:   data.avatar || null,
      school:   data.school || '',
      grade:    data.grade || '',
      bio:      data.bio || '',
      createdAt: data.created_at || new Date().toISOString(),
    };
  }

  async function updateProfileRemote(fields) {
    if (!isConfigured() || !uid) return { success: false };
    const row = {};
    if (fields.fullName !== undefined) row.full_name = fields.fullName;
    if (fields.username !== undefined) row.username   = fields.username;
    if (fields.school   !== undefined) row.school     = fields.school;
    if (fields.grade    !== undefined) row.grade      = fields.grade;
    if (fields.bio      !== undefined) row.bio        = fields.bio;
    if (fields.avatar   !== undefined) row.avatar     = fields.avatar;
    if (Object.keys(row).length === 0) return { success: true };
    const { error } = await client.from('profiles').update(row).eq('id', uid);
    if (fields.username) {
      // Insert a new mapping; unique violation means the name is taken.
      await client.from('user_index').insert({
        username: fields.username.trim().toLowerCase(), user_id: uid,
      });
    }
    return { success: !error };
  }

  async function changePasswordRemote(newPassword) {
    const { error } = await client.auth.updateUser({ password: newPassword });
    return { success: !error, error: error?.message };
  }

  /** Migrate an existing localStorage account (verified by old hash) to Supabase. */
  async function migrateLocalAccount({ email, password, fullName, username }) {
    const res = await signUp({ email, password, fullName, username });
    if (!res.success) return res;
    // Upload this user's local data, re-stamped to the Supabase uid
    const usersLocal = getUsersRaw();
    const localUser  = usersLocal.find(u => u.email === email.trim().toLowerCase());
    if (localUser) {
      const rems  = getRemindersRaw().filter(r => r.userId === localUser.id);
      const subs  = getSubjectsRaw().filter(s => s.userId === localUser.id);
      const teas  = getTeachersRaw().filter(x => x.userId === localUser.id);
      const fixRems = rems.map(r  => ({ ...r, userId: uid }));
      const fixSubs = subs.map(s  => ({ ...s, userId: uid }));
      const fixTeas = teas.map(x  => ({ ...x, userId: uid }));
      saveRemindersRaw([...getRemindersRaw().filter(r => r.userId !== localUser.id), ...fixRems]);
      saveSubjectsRaw([...getSubjectsRaw().filter(s => s.userId !== localUser.id), ...fixSubs]);
      saveTeachersRaw([...getTeachersRaw().filter(x => x.userId !== localUser.id), ...fixTeas]);
      await Promise.all(fixRems.map(r => pushReminder(r)));
      await Promise.all(fixSubs.map(s => pushSubject(s)));
      await Promise.all(fixTeas.map(x => pushTeacher(x)));
    }
    return res;
  }

  // ── Go online listener ────────────────────────────────────────────────────
  window.addEventListener('online', () => flushQueue());

  // ── Public surface ─────────────────────────────────────────────────────────
  return {
    init, isConfigured, currentUid, setUid,
    pullAll, flushQueue, clearRemoteUserData,
    pushReminder, deleteReminderRemote,
    pushSubject, deleteSubjectRemote,
    pushTeacher, deleteTeacherRemote,
    signUp, signIn, signOut, resolveEmail, getProfile,
    updateProfileRemote, changePasswordRemote, migrateLocalAccount,
  };
})();
