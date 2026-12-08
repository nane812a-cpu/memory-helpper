/**
 * config.js — Supabase connection settings for Memory Helper.
 *
 * HOW TO SET UP (one-time, ~5 minutes):
 *   1. Go to https://supabase.com → "New project" (free tier is enough).
 *   2. Choose a name/password, wait for the project to be created.
 *   3. In the project dashboard open  Settings → API.
 *      Copy "Project URL" and the "anon public" key into the two fields below.
 *   4. Open  SQL Editor, paste the contents of `supabase-setup.sql`
 *      (in the project root) and run it. This creates the tables and the
 *      per-user access rules (Row Level Security).
 *   5. In  Authentication → Providers → Email, disable
 *      "Confirm email" (recommended for this app) so users can log in
 *      immediately after registering.
 *   6. Commit and redeploy. While the fields below are empty the app runs
 *      in pure local-storage mode exactly as before.
 *
 * The anon key is designed to be public — user data is protected by
 * Row Level Security (each user can only read/write their own rows).
 */

const SUPABASE_CONFIG = {
  url:     '',   // e.g. 'https://abcdefghijk.supabase.co'
  anonKey: '',   // e.g. 'eyJhbGciOi...'
};

// True when both values are filled in and look usable.
function supabaseConfigured() {
  return !!(SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey &&
            /^https:\/\/.+\.supabase\.co$/.test(SUPABASE_CONFIG.url.trim()));
}
