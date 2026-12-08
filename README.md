# 📚 Memory Helper

**Memory Helper** is a modern, bilingual (Thai / English) student reminder and task-management web application.  
It runs in the browser with **no build step and no npm install required**, and supports **two data modes**:

| Mode | When | Storage |
|---|---|---|
| **Database mode** ✅ recommended | Supabase is configured in `js/config.js` | Supabase (PostgreSQL) — data follows the account to any device |
| **Local mode** (fallback) | Supabase not configured | `localStorage` only — data stays in that one browser |

---

## 🗄️ Setting up the database (Supabase) — one time, ~5 minutes

1. Create a free project at <https://supabase.com>.
2. Open **SQL Editor**, paste the contents of `supabase-setup.sql` from this repo, and run it. This creates the `profiles`, `reminders`, `subjects`, `teachers` and `user_index` tables plus Row Level Security rules, so every user can only read and write their own rows.
3. Open **Settings → API**, copy the **Project URL** and the **anon public key**.
4. Put them into `js/config.js`:
   ```js
   const SUPABASE_CONFIG = {
     url:     'https://yourproject.supabase.co',
     anonKey: 'eyJ...',
   };
   ```
5. In **Authentication → Providers → Email**, turn **off** "Confirm email" so new users can log in immediately.
6. Commit and deploy (GitHub Pages or any static host).

While the two values are empty, the app automatically runs in local-storage mode exactly as before, so nothing breaks during the transition.

### How syncing works
- Every task/subject/teacher change is written to `localStorage` **and** mirrored to Supabase in the background.
- On login and on page load the app pulls the account's rows from the database and merges them (newest edit wins).
- If the network is down, changes queue in `localStorage` and retry automatically when back online — with a visible warning toast, never a silent loss.
- Old local accounts are migrated automatically: the first time an existing user logs in after configuring Supabase, their account and data are moved to the database (their password is re-used, no data is lost).

---

## ✨ Features

| Feature | Details |
|---|---|
| Dashboard | Greeting, date, today's tasks, upcoming tasks, overdue tasks, upcoming exams, progress bar, quick stats |
| My Tasks | Full CRUD — create, read, update, delete, complete reminders; search, filter, sort |
| Calendar | Month-view calendar with colour-coded event dots; click any day to see & add reminders |
| Notifications | Overdue / Due Today / Due Soon / Upcoming / Completed buckets; mark read; browser push notifications |
| Contact Teacher | Teacher info, school info, local message form with sent-message history |
| Profile | Avatar initials, stats, edit name / username / email / school / grade, change password |
| Settings | Light / Dark mode toggle; Thai / English language toggle; export JSON backup; import JSON; clear data |
| Auth | Register, login (email or username), remember-me, show/hide password, demo account |
| Responsive | Full mobile support (hamburger sidebar, touch targets, stacked layouts, FAB button) |
| Accessibility | Semantic HTML, ARIA roles, keyboard navigation, focus-visible styles, live regions |
| Persistence | Supabase (PostgreSQL) in database mode; `localStorage` as an offline cache and local-only fallback |

---

## 🚀 How to Run

### Option 1 — Open directly (simplest)

1. Navigate to the `memory-helper` folder.
2. Double-click **`index.html`** to open it in your browser.

> Some browsers restrict `localStorage` on `file://` URLs.  
> If data does not persist, use Option 2 below.

### Option 2 — Local web server (recommended)

**Using VS Code Live Server extension:**
1. Open the `memory-helper` folder in VS Code.
2. Right-click `index.html` → **Open with Live Server**.

**Using Python (no install needed on most systems):**
```bash
# Python 3
python -m http.server 8080 --directory memory-helper

# Then open http://localhost:8080 in your browser
```

**Using Node.js (npx):**
```bash
npx serve memory-helper
```

---

## 🔐 Demo Account

| Field    | Value                        |
|----------|------------------------------|
| Email    | `demo@memoryhelper.app`      |
| Password | `demo1234`                   |

The demo account is created automatically on first launch in **local mode only** (it is not created when Supabase is configured, to avoid fake accounts in the real database).

---

## 📁 Project Structure

```
memory-helper/
│
├── index.html              ← Single HTML shell, all pages rendered by JS
├── supabase-setup.sql      ← One-time database schema + RLS rules
│
├── css/
│   ├── style.css           ← Main design system (variables, components, animations)
│   └── responsive.css      ← Mobile / tablet / desktop breakpoints
│
├── js/
│   ├── translations.js     ← Centralised Thai/English strings + t() helper
│   ├── storage.js          ← localStorage abstraction (get/set/remove)
│   ├── config.js           ← Supabase URL / anon key (leave empty for local mode)
│   ├── db.js               ← Supabase sync layer: auth, pull/merge, offline queue
│   ├── auth.js             ← Register, login, logout, profile update (dual-mode)
│   ├── reminders.js        ← CRUD, filter, search, sort, stats
│   ├── notifications.js    ← In-app notification builder + browser push poller
│   ├── calendar.js         ← Month-grid renderer + day-panel
│   └── app.js              ← Main controller: routing, all page renderers,
│                              modal, toast, confirm dialog, global events
│
└── assets/
    ├── icons/              ← (empty — icons are inline SVG / emoji)
    └── images/             ← (empty — no external image dependencies)
```

---

## 🗄️ Data Model

### Reminder (localStorage / Supabase `reminders` table)
```json
{
  "id":          "abc123",
  "title":       "Mathematics Homework",
  "description": "Complete exercises on pages 45–50",
  "subject":     "Mathematics",
  "teacher":     "Mr. Smith",
  "date":        "2026-08-10",
  "time":        "08:00",
  "priority":    "normal",
  "completed":   false,
  "createdAt":   "2026-08-08T12:00:00.000Z",
  "updatedAt":   "2026-08-08T12:00:00.000Z",
  "userId":      "supabase-uuid-or-local-id"
}
```

### Priority values
`normal` · `important` · `urgent`

---

## 🌐 Bilingual System

All user-facing text lives in `js/translations.js` under a single `TRANSLATIONS` object:

```js
TRANSLATIONS.th.dashboard  // → "หน้าหลัก"
TRANSLATIONS.en.dashboard  // → "Dashboard"
```

Use `t('key')` anywhere in JS to get the current-language string.  
HTML elements with `data-i18n="key"` are updated automatically on language switch.

---

## 🔒 Security Notice

> **Local mode** (Supabase not configured) is a frontend-only prototype:  
> passwords are only obfuscated and everything lives in `localStorage`.  
> **Database mode** (Supabase configured, recommended) uses real server-side
> authentication and per-user Row Level Security — passwords are hashed on the
> server, and no user can read or write another account's rows even by editing
> `localStorage` by hand.

---

## 🛠️ Customisation

| What | Where |
|---|---|
| Change accent colours | `--primary`, `--purple`, `--teal` in `css/style.css` `:root` |
| Add a new language | Add a new key block in `TRANSLATIONS` in `js/translations.js` |
| Add a new reminder category | Add to `CATEGORIES` array in `js/reminders.js` + translation key |
| Change demo teacher info | Edit `renderContactPage()` in `js/app.js` |
| Connect to a real backend | Replace storage/auth functions in `js/storage.js` and `js/auth.js` |

---

## 📋 Checklist

- [x] Navigation works (all 7 pages)
- [x] Add reminder works
- [x] Edit reminder works
- [x] Delete reminder works
- [x] Complete / uncomplete task works
- [x] Search works
- [x] Filters work (All / Today / Upcoming / Overdue / Completed / High Priority)
- [x] Sort works (Date / Priority / Title)
- [x] Calendar works (month navigation, day panel, add on date)
- [x] Login / Register works
- [x] Logout works
- [x] Dark mode works and persists
- [x] Thai / English switching works and persists
- [x] Data persists after refresh
- [x] Mobile responsive
- [x] Browser notification support (with permission prompt)
- [x] Export / Import JSON backup
- [x] Accessible (ARIA, keyboard, focus states)

---

## 🙏 Credits

Built with vanilla HTML, CSS, and JavaScript — no frameworks, no dependencies.  
Fonts: [Inter](https://fonts.google.com/specimen/Inter) · [Sarabun](https://fonts.google.com/specimen/Sarabun) via Google Fonts.
