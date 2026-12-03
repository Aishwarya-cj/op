# Model Sync and Analytics — Technical Handover Report
**Project:** Sharp Digital Product Catalogue (Mobile App + Node.js Backend)  
**Document Purpose:** Standalone, evidence-based technical handover for a developer or AI assistant joining this repository with no prior context.  
**Evidence Basis:** Direct inspection of the current repository source code, local `npm test` run on 2026-12-03, and explicit product decisions provided by the project owner. Sensitive values (passwords, bearer tokens, private deployment URLs, and real database records) are omitted.

---

## 1. Project Overview & Scope

### What the Project Does
The **Sharp Digital Product Catalogue** is a mobile application for field salespersons who demonstrate Sharp multifunction printers to customers, paired with a Node.js backend that aggregates usage analytics for managers.

- **Salesperson workflow:** Signs in with a company account, browses products (currently `Sharp BP-51C`), configures optional accessories, and generates PDF configuration summaries during live customer meetings.
- **Manager / Admin workflow:** Signs in on the same mobile app and is routed to an **Admin Analytics Dashboard** showing user adoption, active/inactive salespersons, foreground usage duration, feature engagement, and country-level usage rankings.
- **Why offline capture is essential:** Customer demos frequently happen in offices, basements, or travel locations with poor or absent internet connectivity. Sending an HTTP request on every tap would fail offline, lose visibility into field demos, and waste battery. The app therefore saves all usage locally first in SQLite, uploads pending batches automatically when sync is due and connectivity is available, and deletes confirmed analytics rows from the phone after the server acknowledges them.

### What “Model Sync and Analytics” Means Here
In this repository, **“Model Sync and Analytics”** refers specifically to:
1. **Local usage-data storage** on the phone (SQLite).
2. **Automatic usage-data synchronization** from phone to backend (`POST /sync/batch`).
3. **Server-side analytics aggregation & mobile Admin Dashboard** (`/admin/analytics/*`).

*Scope boundary:* There is **no 3D `.glb` model download or offline 3D asset-sync subsystem** in this repository. Real 3D rendering, hotspot media playback, and native AR are outside the active catalogue flow (only tracking hooks, an unlinked native Android module under `frontend/models/sharp-ar/`, and a developer-only `TrackingPocScreen.js` exist).

### Applications, Databases, and Data Ownership

| Component | Location | Runtime & Active Entry Point | Data Stored |
| :--- | :--- | :--- | :--- |
| **Mobile App** (Salesperson + Admin) | `frontend/` | React Native `0.88.1` / Expo `~58.0.26` (`frontend/index.js` → `frontend/App.js`) | Local SQLite DB `sharp-usage.db` (pending/active sessions, pending events, per-user upload outbox, sync schedule, background notices, PDF quote history, recently viewed products, saved accessory selections, `device_id`) + OS `expo-secure-store` (expiring bearer token & non-sensitive profile) |
| **Backend Server** | `backend/` | Node.js ESM + Express `^5.3.0` + built-in `node:sqlite` (`backend/server.js` → `backend/app.js`) | SQLite DB `backend/data/analytics.db` (`users`, `sessions`, `usage_events`, `sync_batches`, `admin_accounts`, `admin_sessions`, `user_sessions`) |

**Active Admin Dashboard Screens (3-tab bottom bar in `frontend/App.js:40-44`):**
- **Overview** (`OverviewScreen.js`) — KPIs, clickable inactive-user alert, feature usage bars, country usage preview.
- **Salespersons** (`SalespersonsScreen.js` → `SalespersonDetailScreen.js`) — Search, All/Active/Inactive filters, individual salesperson metrics and feature breakdown.
- **Countries** (`CountriesScreen.js` → `CountryDetailScreen.js`) — Country ranking with adoption %, per-country KPIs, feature usage, and country salesperson list.

*(Note: Four earlier files — `MoreScreen.js`, `ProductsScreen.js`, `Charts.js`, and `FilterBar.js` — remain on disk from an earlier 4-tab layout but are no longer imported by `frontend/App.js`. Admin menu actions like Refresh, Sign Out, Tracking POC, and Developer Local Reset now live in `AdminMenuModal` inside `frontend/src/components/DashboardWidgets.js`.)*

---

## 2. End-to-End Trace of One Real Offline Demo

**Scenario:** A previously signed-in salesperson (`sp-in-001`, India / Sharp India) has no internet. They open `Sharp BP-51C`, open Configuration, select accessory `BP-DE12`, switch away from the app for 2 minutes, return, and generate a PDF configuration summary. Later, the phone regains internet and syncs.

```mermaid
flowchart TD
    U1["1. Open BP-51C (Offline)"] --> T1["ProductDetailScreen -> recordProductView('BP-51C')"]
    U2["2. Open Config & Select BP-DE12"] --> T2["ProductConfigScreen -> openConfiguration + setAccessorySelected"]
    U3["3. Background 2m -> Return"] --> T3["AppState pause -> resume (background excluded)"]
    U4["4. Generate PDF Summary"] --> T4["pdfExportService -> expo-print -> pdf_exports -> recordPdfExport"]
    T1 & T2 & T3 & T4 --> DB["Local SQLite (sharp-usage.db): sessions + usage_events (synced=0)"]
    DB -->|"Online & Sync Due"| OUT["dailySyncEngine.snapshot -> daily_sync_outbox_v2"]
    OUT -->|"POST /sync/batch + Bearer Token"| BE["backend/batchSync.js: validate -> upsert -> sync_batches -> 200 Ack"]
    BE -->|"validateAck OK"| CLN["Single Local TX: delete confirmed events & eligible closed sessions + delete outbox"]
    BE -->|"Admin Refresh"| AN["backend/analyticsService.js -> Admin Overview / Salespersons / Countries"]
```

### Step-by-Step Execution

1. **Open `Sharp BP-51C` offline:**
   - **Code:** `ProductDetailScreen.js:35-43` calls `recordProductView('BP-51C')` (`sessionTracking.js:58`) → `sessionEngine.js:343-346` (`updateSession`), plus `recordRecentProduct(userId, 'BP-51C')` (`localDatabase.js:141-149`). `recordedViewForRef` ensures only one `product_view` is recorded per screen mount.
   - **Stored locally:** If no session is open, inserts a `sessions` row (`ended_at = NULL`, `foreground_duration_ms = 0`, `revision = 1`, `synced_revision = 0`, `user_id = 'sp-in-001'`, `country = 'India'`). Inserts `usage_events` row (`event_type = 'product_view'`, `feature = 'product'`, `product_id = 'BP-51C'`, `synced = 0`).

2. **Open Configuration & select `BP-DE12`:**
   - **Time on screen vs. accessory selection (distinct events):**
     - Mounting `ProductConfigScreen.js:22-37` calls `openConfiguration('BP-51C')` → inserts `usage_events` (`event_type = 'feature_opened'`, `feature = 'configuration'`). While active in the foreground, `sessionTracking.js:27-29` checkpoints every 10 seconds, writing immutable `feature_duration` rows (`duration_ms` = elapsed foreground ms) and adding foreground time to `sessions.foreground_duration_ms` (incrementing `sessions.revision`).
     - Tapping the `BP-DE12` checkbox (`ProductConfigScreen.js:56-73`) calls `setAccessorySelected('BP-DE12', true, 'BP-51C')` → `sessionEngine.js:223-242` updates `app_settings` key `configuration_selection_v1:sp-in-001:BP-51C` and inserts `usage_events` (`event_type = 'configuration_changed'`, `feature = 'configuration'`, `details_json = '{"accessory_id":"BP-DE12","action":"add"}'`) **in the same SQLite transaction**. If the selection did not change, no event is written.

3. **Switch away from the app for 2 minutes, then return:**
   - **Code:** `AppState` leaves `'active'` → `sessionTracking.js:24-26` calls `tracker.pause()` (`sessionEngine.js:243-246`). Elapsed foreground time and any running configuration segment are flushed up to pause time; `backgroundedAt` is saved; active feature timing stops.
   - **Return after 2 minutes (< 10-minute `TIMEOUT_MS`):** `AppState` becomes `'active'` → `tracker.resume()` resumes the **same** `session_id` without counting the 2-minute background gap.

4. **Generate a PDF configuration summary:**
   - **PDF generation vs. analytics recording (distinct, crash-safe steps):**
     - `ProductConfigScreen.js:77-96` calls `generateConfigurationPdf()` (`frontend/src/services/pdfExportService.js:127-172`).
     - Step 4a: Generates a stable UUID `exportId` and creates the real PDF via `Print.printToFileAsync({ html })` (`expo-print`). If this fails or is cancelled, **no `pdf_exported` event is recorded**.
     - Step 4b: Saves a durable row in local `pdf_exports` with `analytics_recorded = 0`.
     - Step 4c: Calls `recordPdfExport('BP-51C', exportId)` → inserts `usage_events` (`event_type = 'pdf_exported'`, `feature = 'pdf'`, `details_json = '{"export_id":"<exportId>"}'`) and writes `app_settings` receipt `pdf_export_v1:<exportId>`, then sets `pdf_exports.analytics_recorded = 1`. Opening or cancelling the share sheet (`sharePdfFile` via `expo-sharing`) never changes the export count.

5. **Internet returns and sync runs:**
   - `autoSync.js` triggers `syncNow('foreground')` (`syncService.js` → `dailySyncEngine.js:301-518`). Once `now >= daily_sync_control.next_due_ms`, `snapshot()` writes pending `sessions` + `usage_events` for `sp-in-001` into `daily_sync_outbox_v2`.
   - `dailySyncEngine` emits `upload_start` → `App.js` shows the slim `"Syncing usage data…"` bar (`SyncStatusBar.js`).
   - Sends `POST /sync/batch` with `Authorization: Bearer <token>`.

6. **Backend ingestion & acknowledgement:**
   - `backend/app.js:30-49` authenticates the salesperson token (`auth.authenticateUser`) and calls `saveBatch(req.body, { authenticatedUserId })` (`backend/batchSync.js:60-192`).
   - Inside `BEGIN IMMEDIATE ... COMMIT`, validates ownership (`s.user_id === authenticatedUserId`), upserts `sessions`, inserts `usage_events`, writes receipt + SHA-256 hash into `sync_batches`, and returns `200 OK` with `acknowledged_sessions` and `acknowledged_event_ids`.

7. **Phone verification, cleanup & notification:**
   - `validateAck()` (`dailySyncEngine.js:279-299`) verifies exact batch ID, session revisions, and event IDs.
   - In **one** exclusive SQLite transaction (`dailySyncEngine.js:420-499`), the phone updates `sessions.synced_revision`, **deletes the confirmed `usage_events`**, keeps the still-active session (`ended_at IS NULL`) intact (deleting only eligible closed sessions), advances `next_due_ms`, and removes the `daily_sync_outbox_v2` row.
   - Emits `upload_end` → `SyncStatusBar.js` dismisses the progress bar and shows `"Usage synced · <N> activities uploaded."` for 4.5 seconds.

8. **What the manager sees:**
   - Admin opens **Overview**, **Salespersons**, or **Countries**. Backend `analyticsService.js` aggregates `sessions` and `usage_events` in `backend/data/analytics.db` and returns updated active count, foreground duration, Configuration duration, PDF export count, and India usage/adoption. *(See Section 5 for the current vs. agreed completed-days rule.)*

---

## 3. Local Storage and Tracking

### Local SQLite Tables (`sharp-usage.db`)
Initialized in `frontend/localDatabase.js:17-118` (WAL mode + `busy_timeout = 5000`) and `frontend/dailySyncEngine.js:13-39`.

| Table | Purpose | Primary Key | Ownership & Key Fields |
| :--- | :--- | :--- | :--- |
| `sessions` | App usage sessions with cumulative foreground duration | `session_id` (UUID) | `user_id`, `device_id`, `country`, `subsidiary`, `started_at`, `ended_at`, `foreground_duration_ms`, `revision`, `synced_revision` |
| `usage_events` | Immutable activity records inside a session | `event_id` (UUID) | `session_id` (joins to `sessions.user_id`), `event_type`, `feature`, `product_id`, `occurred_at`, `duration_ms`, `details_json`, `synced` (`0`/`1`) |
| `daily_sync_outbox_v2` | Per-user persistent JSON batch awaiting server acknowledgement | `user_id` | `batch_id` (UNIQUE), `payload_json`, `attempts_in_cycle`, `total_attempts`, `next_attempt_ms`, `blocked`, `last_error`, `notified_error_kind` |
| `daily_sync_control` | Device-wide schedule and 90-second exclusive sync lease | `id` (`= 1`) | `policy_id`, `last_success_ms`, `next_due_ms`, `lease_owner`, `lease_until_ms` |
| `daily_sync_notices` | Per-user one-time notification saved when a background sync finishes | `user_id` | `notice_id` (UNIQUE), `kind`, `message`, `batch_id`, `created_at_ms` |
| `pdf_exports` | Durable quote/summary history + crash-recovery flag for PDF analytics | `export_id` (UUID) | `user_id`, `product_id`, `product_name`, `accessories_json`, `reference_code`, `file_uri`, `created_at`, `analytics_recorded` (`0`/`1`) |
| `recent_products` | Powers "Recently viewed" on Salesperson Home | `(user_id, product_id)` | `last_viewed_at` |
| `app_settings` | Key-value store for `device_id`, `usage_session_state_v1`, `pdf_export_v1:<exportId>`, `configuration_selection_v1:<userId>:<productId>` | `key` | User ID embedded in configuration keys |

### Tracked Events & Sources

| `event_type` | `feature` | `details_json` | Triggering Action | Real Screen vs. Developer POC |
| :--- | :--- | :--- | :--- | :--- |
| `product_view` | `product` | `{}` | Opening `ProductDetailScreen` (1× per screen open) | **Real screen** (`ProductDetailScreen.js:35-43`) |
| `feature_opened` | `configuration` | `{}` | Mounting `ProductConfigScreen` | **Real screen** (`ProductConfigScreen.js:22-37`) |
| `feature_duration` | `configuration` | `{}` | 10s foreground checkpoints + flush on close/pause | **Real screen** (`sessionEngine.js:165-172`) |
| `configuration_changed` | `configuration` | `{"accessory_id","action":"add"\|"remove"}` | Toggling accessory checkbox when state actually changes | **Real screen** (`ProductConfigScreen.js:56-73`) |
| `pdf_exported` | `pdf` | `{"export_id":"<uuid>"}` | Successful `Print.printToFileAsync` PDF creation | **Real screen** (`pdfExportService.js:127-163`) |
| `feature_opened`, `feature_duration` | `view_3d`, `ar` | `{}` | Tapping test buttons in `TrackingPocScreen` | **Developer POC only** (`TrackingPocScreen.js:119-128`) |
| `hotspot_opened`, `feature_duration` | `hotspot` | `{"hotspot_id":"..."}` | Tapping hotspot test buttons in `TrackingPocScreen` | **Developer POC only** (`TrackingPocScreen.js:211-214`) |

### Foreground Time & Lifecycle Edge Cases (`frontend/sessionEngine.js`)
- **Foreground measurement:** `Date.now()` clamped via `Math.max(observedAt, state?.lastSeenAt ?? observedAt)` (`sessionEngine.js:44`) to prevent negative durations on backward clock shifts. Checkpointed every 10 seconds while `AppState.currentState === 'active'` (`sessionTracking.js:27-29`).
- **Backgrounding & resume:** `pause()` flushes foreground time and sets `backgroundedAt`. Returning within 10 minutes (`TIMEOUT_MS = 10 * 60 * 1000`, line 13) resumes the same session with zero background time added. Returning after ≥10 minutes closes the old session at `backgroundedAt + 10 min` and starts a new session.
- **Logout:** `closeTrackedSession()` (`sessionTracking.js:40-47`) flushes foreground time/features, sets `ended_at`, clears `usage_session_state_v1`, and leaves pending rows intact under the original `user_id`.
- **Restart / crash:** Each JS process has a unique `RUN_ID = uuid()` (`sessionEngine.js:15`). On restart, an unclosed session from a prior `RUN_ID` is closed at `state.lastSeenAt` (up to ~10s since the last checkpoint can be lost on an abrupt crash).
- **Account switching:** If User A logs out with pending records and User B signs in, User A's sessions/events/outbox remain owned by User A; User B creates separate sessions and syncs only User B's rows (`dailySyncEngine.js:223-242`).

### Post-Acknowledgement Cleanup & Legacy Pruning (`frontend/dailySyncEngine.js`)
- **Deleted after valid acknowledgement (in one transaction, scoped to `batchOwner`):**
  1. Only the exact `usage_events` rows in `ack.acknowledged_event_ids` belonging to `batchOwner`.
  2. Only closed `sessions` (`ended_at IS NOT NULL`) belonging to `batchOwner` where `synced_revision >= revision`, the session is not referenced by `usage_session_state_v1`, and zero `usage_events` remain for that session.
  3. The confirmed `daily_sync_outbox_v2` row.
- **Remains pending:** Any active session (`ended_at IS NULL`), any event created while the upload was in flight (`synced = 0`), any session whose `revision > synced_revision`, and any other salesperson's records.
- **Always preserved on the phone:** `pdf_exports` (quote history), generated PDF files (note: `expo-print` stores files in OS cache), `recent_products`, `app_settings` (`device_id`, `configuration_selection_v1:*`, `pdf_export_v1:*`, `usage_session_state_v1`), and `expo-secure-store` auth sessions.
- **Older app versions (legacy already-synced rows):** `pruneLegacySyncedAnalytics()` (`dailySyncEngine.js:116-177`) runs bounded cleanup (up to `500` rows per pass) on database initialization and after sync, deleting `usage_events WHERE synced = 1` and closed `sessions WHERE synced_revision > 0 AND synced_revision >= revision` with no remaining events and not in `usage_session_state_v1`.

---

## 4. Automatic Sync, Recovery, and Salesperson UX

### Schedules, Triggers & Key Answers
Configured in `frontend/syncConfig.js:2-22`:
- **Normal schedule (`TEST_MODE = false`):** `24 hours` (`86_400_000 ms`), 30s foreground check, retries `[1m, 5m, 15m]`, recovery cooldown `1 hour`.
- **Current test schedule (`TEST_MODE = true`):** Currently set in `frontend/syncConfig.js:4` to **`2 minutes` (`120_000 ms`)** (modified by the owner for faster testing; previously `10 minutes` / `600_000 ms`, which causes a mismatch with `backend/test/syncConfig.test.js:10` and UI text still reading `"10-minute"`). Retries `[5s, 10s, 20s]`, recovery cooldown `60s`, foreground check `1s`.
- **Shared limits:** HTTP timeout `15s`, exclusive lease `90s`, max batch size `4 MiB`.
- **Triggers:** Foreground `autoSync.js` checks on app launch, foreground resume, `NetInfo` reconnect, and `checkIntervalMs`. Background `backgroundSync.js` registers `sharp-usage-background-sync` (`minimumInterval: 15` min via Android WorkManager / iOS BGTaskScheduler — OS-controlled, not an exact timer).
- **What Profile's "Check sync status" button does (`SalespersonProfileScreen.js:17-34`):** Calls `syncNow('foreground')` and refreshes local counts/status. It respects `next_due_ms` and `next_attempt_ms` — it does **not** bypass the schedule.
- **Does reconnecting upload immediately?** **No.** Reconnecting triggers an eligibility check (`autoSync.js:31-33`), which only uploads if `now >= next_due_ms` or an existing outbox batch is eligible for retry (`now >= next_attempt_ms`).
- **Does an empty queue call the upload API?** **No.** If `snapshot()` finds zero pending sessions for the signed-in salesperson, it returns `no_pending` and makes **zero HTTP requests** (`dailySyncEngine.js:334`).

### Representative `POST /sync/batch` Request & Acknowledgement (Synthetic Data)

**Request:** `POST /sync/batch`  
Headers: `Content-Type: application/json`, `X-Sync-Source: foreground`, `Authorization: Bearer <redacted-salesperson-token>`
```json
{
  "schema_version": 1,
  "batch_id": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "device_id": "2f1c8a90-3d21-4e1a-9a0b-1234567890ab",
  "created_at": "2026-12-02T09:10:00.000Z",
  "sessions": [
    {
      "session_id": "a1b2c3d4-0001-4000-8000-000000000001",
      "user_id": "sp-in-001",
      "device_id": "2f1c8a90-3d21-4e1a-9a0b-1234567890ab",
      "started_at": "2026-12-02T09:00:00.000Z",
      "ended_at": null,
      "foreground_duration_ms": 45000,
      "revision": 5
    }
  ],
  "events": [
    {
      "event_id": "e1000000-0001-4000-8000-000000000001",
      "session_id": "a1b2c3d4-0001-4000-8000-000000000001",
      "event_type": "configuration_changed",
      "feature": "configuration",
      "product_id": "BP-51C",
      "occurred_at": "2026-12-02T09:00:20.000Z",
      "duration_ms": 0,
      "details": { "accessory_id": "BP-DE12", "action": "add" }
    }
  ]
}
```

**Acknowledgement (`HTTP 200`):**
```json
{
  "status": "ok",
  "batch_id": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "received_at": "2026-12-02T09:10:01.204Z",
  "acknowledged_sessions": [{ "session_id": "a1b2c3d4-0001-4000-8000-000000000001", "revision": 5 }],
  "acknowledged_event_ids": ["e1000000-0001-4000-8000-000000000001"]
}
```
- `batch_id` + `payload_sha256` prevent re-processing a retried batch (`batchSync.js:72-79`).
- `session_id` + `revision` prevent overwriting newer revisions or double-counting sessions (`batchSync.js:116-129`).
- `event_id` prevents duplicate event insertion (`batchSync.js:158-171`).
- Backend verifies `Authorization: Bearer <token>` via `auth.authenticateUser` and enforces `s.user_id === authenticatedUserId` (`403` on mismatch).

### Failure & Recovery Cases
- **Server saves batch, phone loses response:** The outbox row in `daily_sync_outbox_v2` was saved *before* networking and is untouched on network error. On retry, the phone resends the exact same `batch_id` and `payload_json`. `batchSync.js:72-79` matches `batch_id`, `device_id`, and `payload_sha256` in `sync_batches` and returns the cached `200` receipt without re-inserting rows. The phone then validates the ack and cleans up local rows once.
- **Event created during upload:** The new event has a new `event_id` not in `ack.acknowledged_event_ids`, so cleanup leaves it (`synced = 0`) and keeps its parent session until the next sync.
- **Expired login (`HTTP 401`):** Returns `reauth_required`, keeps `blocked = 0` and retains the outbox batch; sync resumes after the salesperson signs in online again.
- **Backlog > 4 MiB:** `snapshot()` throws before creating an outbox row (`dailySyncEngine.js:256-258`), preserving all local data without discarding anything (batch splitting is deferred to production work).

### Salesperson Upload UX (`frontend/src/components/SyncStatusBar.js`, `frontend/App.js`)
- **Stays quiet:** Routine timer checks, reconnect checks, `not_due`, `no_pending`, `offline`, and `retry_wait` emit **zero** UI events.
- **During real upload:** Shows a slim, non-blocking indeterminate progress bar (`"Syncing usage data…"`) at the top while the catalogue stays interactive.
- **After success + local cleanup:** Dismisses bar and shows a 4.5s green banner: `"Usage synced · <N> activities uploaded."` (or `"Usage synced · <N> session(s) uploaded."` for session-only batches).
- **After failure:** Dismisses bar and shows `"Sync interrupted. Your activity is saved on this phone."` (or `"Sign in required to sync your saved usage data."` on `401`) **once per batch/error kind** (`daily_sync_outbox_v2.notified_error_kind` prevents spamming on automatic retries).
- **Background sync completion:** Persists one notice in `daily_sync_notices` per `user_id`; consumed atomically once (`consumePendingSyncNotice`) when that same salesperson next opens or resumes the app.

---

## 5. Analytics, Endpoints, and Product Decisions

### Active Admin APIs (`backend/adminRoutes.js`, all protected by `requireAdmin`)
- `GET /admin/analytics/filters` — Available countries, subsidiaries, and period definitions.
- `GET /admin/analytics/overview?period=&country=` — Summary KPIs (`total_salespersons`, `active_salespersons`, `inactive_salespersons`, `adoption_percent`, `sessions`, `foreground_ms`, `average_usage_per_user_ms`, `average_usage_per_active_ms`, `average_session_ms`, `pdf_exports`, `product_views`) + `features[]`.
- `GET /admin/analytics/breakdown?period=` — Country and subsidiary usage ranking + adoption %.
- `GET /admin/analytics/salespersons?period=&country=&status=&search=&sort=&page=&page_size=` — Filtered salesperson list + `counts: { all, active, inactive }`.
- `GET /admin/analytics/salespersons/:userId?period=` — Individual salesperson KPIs, `last_activity_at`, `last_login`, and `features[]`.
- `GET /admin/analytics/countries/:country?period=` — Country KPIs, `features[]`, and country salesperson list.

*Backend endpoints NOT currently displayed in the active 3-tab UI:* `GET /admin/analytics/trend` and `GET /admin/analytics/products` (both implemented and tested on the backend).

### Metric Sources & Rules (`backend/analyticsService.js`)
- **Eligible salespersons:** `users` where `role = 'salesperson' AND enabled = 1` (admin accounts live in `admin_accounts` and are never counted).
- **Sessions & foreground duration:** Computed from `sessions` alone (`ps` CTE, `started_at >= $start AND started_at < $end`), never joined with `usage_events` so totals cannot multiply.
- **Feature usage (`view_3d`, `configuration`, `hotspot`, `ar`) & PDF exports:** Computed from `usage_events` (`pe` CTE, `occurred_at >= $start AND occurred_at < $end`). PDF exports deduplicate via `COUNT(DISTINCT COALESCE(export_id, event_id))`.
- **Adoption %:** `ROUND(active / total * 100, 1)` (`null` when `total = 0`).

### Decision Status Table (Current Code vs. Agreed POC Behavior)

> **CRITICAL FOR NEXT AI:** Two agreed POC rules (Completed Days and Average Usage display) have **NOT** been coded yet because dashboard edits were intentionally paused.

| Decision | Current Code Behavior | Agreed POC Behavior | Status |
| :--- | :--- | :--- | :--- |
| **1. Active salesperson** | Opening the app while signed in creates a session (`foreground_duration_ms = 0`, no minimum). `COUNT(DISTINCT user_id)` counts each salesperson once per period (`analyticsService.js:140`). | Same: opening the app counts as active with no minimum duration; counted once per period once synced. | **Implemented** |
| **2. Completed days only** | **`backend/periods.js:56-76` STILL INCLUDES TODAY** (`endMs = localMidnightUtc(today + 1)`, `includes_today: true`). | Show synced activity **through yesterday** in `REPORTING_TIMEZONE` (`endMs = start of today`, `includes_today: false`). Keep existing upload schedule unchanged. | **Agreed — NOT YET IMPLEMENTED** |
| **3. Average usage** | Backend calculates `average_usage_per_active_ms` (`analyticsService.js:151`), **BUT `OverviewScreen.js:90-93` and `CountryDetailScreen.js:76-79` STILL DISPLAY `average_usage_per_user_ms` (all users)** labeled `"Avg usage / user"` and show `"0h 0m"` on `null`. | Display `average_usage_per_active_ms` labeled `"Avg usage / active user"` and render `—` when nobody was active. | **Backend ready; Frontend NOT YET IMPLEMENTED** |
| **4. Country & subsidiary** | `analyticsService.js:44-49` uses each salesperson's assigned `users.country` and `users.subsidiary` with no transfer-history logic. | Same: use assigned country and subsidiary; transfer history is out of scope. | **Implemented** |
| **5. `last_activity_at` cutoff** | `analyticsService.js:248-254, 354-358` reads all-time `MAX(started_at, occurred_at)`, which can include today (`"Today"` in `SalespersonsScreen`). | Discussed whether `last_activity_at` should also cap at yesterday for consistency with Rule 2. | **Open decision** |

---

## 6. Code Map, Commands, Verification & Deployment Context

### Concise Code Map
- **Mobile tracking:** `frontend/src/tracking/sessionTracking.js` (`startSessionTracking`, `closeTrackedSession`), `frontend/src/tracking/sessionEngine.js` (`createSessionTracker`, `updateSession`), `frontend/src/services/pdfExportService.js` (`generateConfigurationPdf`, `reconcilePendingPdfAnalytics`).
- **Mobile storage:** `frontend/src/storage/localDatabase.js` (`getDatabase`, `getLocalCounts`, `savePdfExportRecord`, `resetLocalAnalyticsDatabase`), `frontend/src/storage/authStorage.js` (`saveAuthSession`, `loadAuthSession`, `canUseOfflineSalespersonSession`).
- **Mobile sync:** `frontend/src/sync/syncConfig.js` (`TEST_MODE`, `SYNC_CONFIG`), `frontend/src/sync/dailySyncEngine.js` (`createDailySyncEngine`, `snapshot`, `validateAck`, `pruneLegacySyncedAnalytics`, `consumePendingSyncNotice`), `frontend/src/sync/syncService.js`, `frontend/src/sync/autoSync.js`, `frontend/src/sync/backgroundSync.js`.
- **Backend ingestion & auth:** `backend/server.js`, `backend/src/app.js`, `backend/src/sync/batchSync.js` (`createBatchSync`), `backend/src/auth/authService.js` (`createAuthService`), `backend/src/auth/authRoutes.js`, `backend/src/db/schema.js`, `backend/src/db/database.js`.
- **Backend analytics:** `backend/src/analytics/analyticsService.js` (`createAnalyticsService`), `backend/src/analytics/periods.js` (`resolvePeriod`, `buildBuckets`), `backend/src/analytics/validation.js`, `backend/src/analytics/adminRoutes.js`.
- **Active UI:** `frontend/App.js`, `frontend/src/services/apiClient.js`, `frontend/src/components/SyncStatusBar.js`, `frontend/src/components/DashboardWidgets.js`, `frontend/src/screens/admin/{OverviewScreen,SalespersonsScreen,SalespersonDetailScreen,CountriesScreen,CountryDetailScreen}.js`, `frontend/src/screens/auth/LoginScreen.js`, `frontend/src/screens/salesperson/{SalespersonHomeScreen,CatalogueScreen,ProductDetailScreen,ProductConfigScreen,QuotesScreen,SalespersonProfileScreen}.js`, `frontend/src/screens/dev/TrackingPocScreen.js`.

### Verified Run & Test Commands
```bash
# Backend setup & start (port 4001)
cd backend
cp .env.example .env
npm run setup:demo-admin
npm run setup:demo-salespersons
npm test
npm start

# Frontend dev build (Android emulator — set apiUrl to http://10.0.2.2:4001)
cd frontend
npx expo run:android

# Frontend Android release APK (after setting apiUrl to live HTTPS backend)
cd frontend/android
./gradlew assembleRelease
adb install -r app/build/outputs/apk/release/app-release.apk
```

**Short end-to-end test scenario (emulator or physical phone):**
1. Sign in as a demo salesperson online → open `Sharp BP-51C` → open **Configure Accessories** → turn on Airplane Mode → toggle an accessory → generate a PDF → confirm Quotes lists the PDF and Profile shows pending activities > 0.
2. Turn off Airplane Mode → wait until `Next upload due` passes → confirm slim `"Syncing usage data…"` bar appears, then green `"Usage synced · <N> activities uploaded."` banner appears → confirm Profile pending activities drops to `0` while Quotes remains intact.
3. Sign in as Admin → confirm Overview, Salespersons, and Countries reflect the uploaded session, configuration duration, and PDF export.

### Verification Status Matrix

| Area | Verification Evidence |
| :--- | :--- |
| **Automated tests run now (`cd backend && npm test` on 2026-12-03)** | **34 passed, 1 failed** across 9 suites (`598 ms`). All auth, analytics, reset, post-ack cleanup, lost-ack retry, in-flight event, multi-user isolation, legacy pruning, and background-notice tests **passed**. The single failure is `backend/test/syncConfig.test.js:10` (`120000 !== 600000`) because `frontend/syncConfig.js:4` was manually changed to a 2-minute `TEST_INTERVAL_MS` while the test still asserts 10 minutes. |
| **Verified in source** | All schema definitions, SQL queries, cleanup transaction order, UI wiring, and the 2 pending dashboard rules in Section 5. |
| **Reported by project owner (previously reported)** | Owner confirmed core phone release-APK test steps worked after updating the backend URL; owner also reported background sync did not fire automatically within 15 minutes of idle waiting (expected under Android WorkManager/Doze minimum-delay behavior; not yet verified via `adb shell cmd jobscheduler run -f`). |
| **Still needs physical-phone verification** | Forced/natural Android WorkManager background sync surfacing the one-time `daily_sync_notices` banner on next app open; visual animation smoothness of `SyncStatusBar`; live mid-upload network drop on a real device. |

### POC Deployment Context
- The backend is currently hosted on **Render** (HTTPS URL configured in `frontend/syncConfig.js:9`), with `backend/data/analytics.db` excluded from Git via `.gitignore`.
- Demo accounts are created idempotently via `npm run setup:demo-admin && npm run setup:demo-salespersons && npm start` with `ENABLE_DEMO_ADMIN=true`, `REPORTING_TIMEZONE=Asia/Kolkata`, and `ADMIN_SESSION_TTL_MINUTES=480` set in Render Environment Variables.
- **Ephemeral disk caveat:** On Render's free tier without a Persistent Disk, `backend/data/analytics.db` resets on redeploy/restart — and because phones delete confirmed local rows after `200 OK`, previously synced POC data will be lost on server restart until persistent storage is attached.

### Deferred Work (Revisit When Production Work Starts)
- Durable backend database (PostgreSQL or mounted persistent disk + automated backups).
- Refresh tokens / longer salesperson session TTL (currently 8-hour token vs. 24-hour normal sync).
- Multi-batch chunking for offline backlogs exceeding `4 MiB`.
- Per-user `daily_sync_control` scheduling for shared devices.
- Native monotonic clock for foreground timing & cross-midnight session splitting (if needed).
- Copying `expo-print` PDFs from OS cache to `FileSystem.documentDirectory`.

---

## 7. Start Here If You Are a New AI Assistant

1. **What works today:**
   - Offline-first SQLite tracking for signed-in salespersons (`sessions`, `usage_events`, `pdf_exports`, `recent_products`), ownership-checked `POST /sync/batch` uploads with idempotent duplicate protection, transactional post-acknowledgement local cleanup + bounded legacy pruning, slim non-blocking upload progress bar + deduplicated in-app notifications, and a 3-tab mobile Admin Analytics Dashboard (**Overview**, **Salespersons**, **Countries**).
   - 34/35 automated tests pass (`cd backend && npm test`); the only failure is `test/syncConfig.test.js` because `frontend/syncConfig.js:4` was temporarily set to `2 * 60 * 1000` (2 minutes) instead of `10 * 60 * 1000`.

2. **Which files to open first:**
   - **For a tracking change:** `frontend/sessionEngine.js`, `frontend/sessionTracking.js`, `frontend/localDatabase.js`.
   - **For a sync or cleanup change:** `frontend/dailySyncEngine.js`, `frontend/syncConfig.js`, `frontend/syncService.js`, `backend/batchSync.js`.
   - **For a dashboard or analytics change:** `backend/periods.js`, `backend/analyticsService.js`, `backend/adminRoutes.js`, `frontend/src/components/DashboardWidgets.js`, `frontend/src/screens/OverviewScreen.js`, `CountryDetailScreen.js`.

3. **Behavior that MUST be preserved:**
   - Local-first writes both online and offline; never upload on empty queue or when `now < next_due_ms`.
   - Cleanup must run **only** after `validateAck()` succeeds and inside the same SQLite transaction that removes `daily_sync_outbox_v2`; never delete active sessions, in-flight events, `pdf_exports`, `recent_products`, accessory selections, `device_id`, or `pdf_export_v1:*` receipts.
   - Strict user/role isolation: admin browsing never creates salesperson sessions; User B can never upload or delete User A's local data.

4. **Immediate pending work & open questions:**
   - **Ready to implement when the owner resumes:** (a) Update `backend/periods.js` so admin reports show **completed days through yesterday only** (and update `backend/test/analytics.test.js`), (b) switch `OverviewScreen.js`, `CountryDetailScreen.js`, and `DashboardWidgets.js` to display `average_usage_per_active_ms` labeled `"Avg usage / active user"` with `—` when nobody was active, and (c) decide whether `TEST_INTERVAL_MS` in `frontend/syncConfig.js` stays at 2 minutes or returns to 10 minutes so `test/syncConfig.test.js` and UI labels match.
   - **Open decision:** Should `last_activity_at` on the Salespersons list/detail also stop at yesterday to match the completed-days rule, or remain all-time?
