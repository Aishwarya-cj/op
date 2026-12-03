# Model Sync and Analytics — Standalone Feature Specification
**Product:** Sharp Digital Product Catalogue  
**Document Type:** Stack-independent functional & behavioral specification  
**Companion Document:** `docs/Model_Sync_and_Analytics_Handover.md` (describes the current repository's specific files, schemas, and code)

> **Purpose of this document:** This specification defines *why* the usage-tracking, offline synchronization, and admin analytics capability exists, *what* salespeople and managers must experience, *which business and data-integrity rules* must hold, and *how* to verify any implementation — even if the codebase, file names, database, APIs, or technology stack are completely different.

---

## 1. Purpose and Scope

### Business Context
Field salespeople use the **Sharp Digital Product Catalogue** mobile application during live customer meetings to present printers, configure optional accessories, and generate product configuration summaries (PDFs). Customer demos regularly take place in conference rooms, basements, or transit areas with weak or unavailable internet.

Managers need reliable visibility into how salespeople actually use the catalogue across countries and subsidiaries — who is active, how long active users spend in the app, which features are used, and how many PDF summaries are generated — without requiring live internet during a demo and without letting old analytics data accumulate indefinitely on salespeople's phones.

### Scope Boundary
In this specification, **“Model Sync and Analytics”** means:
1. **Local usage-data capture and storage** on the salesperson's device (both online and offline).
2. **Automatic usage-data upload synchronization** from the device to the backend server, followed by safe cleanup of confirmed analytics records on the device.
3. **Server-side analytics calculation and admin reporting** for managers.

**Explicitly outside this specification:**
- Downloading, caching, or versioning 3D printer model files or hotspot media assets.
- Implementing 3D rendering engines, native AR camera placement, or general catalogue visual design.
- Those subsystems only connect to this module by emitting lifecycle hooks (for example, when a 3D view, hotspot, or AR view opens and closes).

---

## 2. One Complete User Story

**The Demo (Offline):**
1. A salesperson who has previously signed in online arrives at a customer site with **no internet**.
2. They open the catalogue app and open a printer's detail page.
   - The app starts (or resumes) a **usage session** under that salesperson's assigned identity and records one **product view**.
3. They open the printer's **Configuration** screen and check an optional accessory (for example, a paper drawer).
   - The app records that Configuration opened, begins measuring **foreground time spent on Configuration**, and separately records one **accessory change** (`add`).
4. A phone call interrupts the meeting for 2 minutes. The salesperson switches away from the app, then returns.
   - When the app leaves the foreground, foreground timing pauses immediately. The 2-minute call is **not** counted as app usage or feature duration. When they return within the session timeout window, the same session resumes cleanly.
5. They generate a **PDF configuration summary** for the customer.
   - Only after the PDF file is actually created does the app save the document to the salesperson's quote history and record one **successful PDF export** with a stable export identifier. Opening or cancelling the phone's share sheet does not change the export count.

**Sync, Confirmation & Cleanup (Later, Back Online):**
6. Hours later, the phone regains internet and the scheduled upload window is due.
7. While the salesperson continues browsing without interruption, a slim non-blocking progress bar (`"Syncing usage data…"`) appears at the top of the screen while the phone uploads the pending batch.
8. The server authenticates the salesperson, verifies every uploaded record belongs to that salesperson, validates and stores the batch atomically, and returns an explicit **confirmation receipt** listing every accepted session revision and event ID.
9. After verifying the receipt, the phone deletes **only** the confirmed analytics events (and any closed, fully confirmed sessions) from local storage, removes the pending upload batch, dismisses the progress bar, and displays a brief confirmation banner (for example, `"Usage synced · 5 activities uploaded."`). The salesperson's saved PDF quote and selected accessory checkboxes remain untouched on the phone.

**What If the Server Saves the Upload, but the Phone Loses the Response?**
- If the network drops *after* the server commits the data but *before* the phone receives the receipt, the phone treats the upload as unconfirmed: it keeps the exact same upload batch and local records intact for retry.
- On the next retry, the phone resends the **exact same batch identifier and contents**. The server recognizes the already-processed batch ID, does **not** insert duplicate records, and returns the original confirmation receipt. The phone then cleans up the confirmed local rows once — and the manager sees the demo counted **exactly once**.

**What the Manager Sees:**
- Once the day of the demo has completed (see Section 6), the manager opens the Admin Analytics Dashboard and sees the salesperson counted once as **Active** under their assigned country, their foreground duration contributing to **Average usage per active salesperson**, their Configuration duration and PDF export count under **Feature usage**, and their country's updated adoption percentage.

---

## 3. What to Capture and Why

| Concept | Definition | Triggering User Action | Why It Matters |
| :--- | :--- | :--- | :--- |
| **Salesperson identity** | Server-assigned user ID, name, role, country, and subsidiary | Server-verified sign-in | Attributes every session and event accurately; prevents client-side spoofing and excludes admin accounts from salesperson metrics |
| **Usage session** | One continuous app usage period for one salesperson on one device | Opening/resuming the app while signed in as a salesperson | Measures active adoption, session count, and cumulative foreground app time |
| **Foreground usage time** | Active screen time while the app is visible in the foreground | Periodic foreground checkpoints + flush on pause/close | Measures real engagement while strictly excluding time spent in the background or with the screen off |
| **Product view** | A meaningful visit to a specific product's detail screen | Opening a product detail screen (once per meaningful open — not on re-renders, checkbox toggles, or foreground resume) | Measures which products attract salesperson interest, kept separate from feature opens |
| **Feature open & feature duration** | Opening a tracked feature (`3D View`, `Configuration`, `Hotspot`, `AR`) and foreground time spent inside it | Entering/leaving a feature screen or hotspot (with periodic foreground duration segments) | Shows which catalogue tools salespeople actually spend time using; repeated taps on an already-open hotspot must not inflate opens |
| **Accessory change** | Adding or removing a specific optional accessory on a product | Toggling an accessory when the selection state actually changes | Tracks configuration activity (`accessory_id` + `add`/`remove`); **distinct from time spent on the Configuration screen** |
| **Successful PDF export** | Confirmed creation of a PDF configuration summary | Actual PDF file generation succeeds (never on cancelled/failed generation or share-sheet opening) | Measures tangible customer-facing output without claiming a confirmed sale or email delivery |
| **Last online login** | Timestamp of the salesperson's latest server-confirmed online sign-in | Successful online authentication (never updated by offline reopen or session activity) | Separates authentication history from offline app usage |

**Key separation rule:** Time spent on the **Configuration** screen (a duration metric) and the number of **accessory changes** (a count of add/remove actions) are two separate measurements. A salesperson may spend 2 minutes reviewing Configuration without changing any accessory, or toggle 4 accessories in 15 seconds.

---

## 4. Offline Storage and Automatic Sync

Any future implementation must preserve these behavioral guarantees:

1. **Local-first storage (online and offline):** Every tracked session and event must be saved to durable local storage immediately, regardless of network status, and must survive app restarts and phone reboots.
2. **Account isolation on shared devices:** Every local record must permanently retain the original salesperson's identity. Logging out closes the active session without erasing pending records. If Salesperson B signs in on the same device, Salesperson B gets new sessions under B's identity, cannot upload or delete Salesperson A's pending records, and cannot see Salesperson A's private quotes or selections.
3. **Admin exclusion:** Administrator browsing of analytics screens must never create salesperson sessions or usage events.
4. **Scheduled uploads & zero wasted requests:**
   - Uploads occur automatically when **both** the configured upload schedule is due **and** connectivity is available.
   - **If nothing is pending, zero upload API calls may be made.**
   - **Reconnecting to the internet does not force an early upload** — it only triggers an eligibility check against the upload schedule or retry timer.
   - Foreground checks are the primary trigger; OS-managed background tasks act as a best-effort backup (acknowledging that iOS/Android control exact background wake times and force-stopping blocks background work).
5. **Safe retries & duplicate prevention:**
   - Before attempting a network upload, persist the exact upload snapshot under a stable **batch ID** so retries always send the same contents.
   - Retries must use spaced backoff delays and a cooldown cycle rather than abandoning pending data.
   - An expired login (`401`) must retain the pending batch without permanently blocking it, resuming once the salesperson signs in online again.
   - Backend ingestion must be idempotent across batch IDs, session revisions, event IDs, and PDF export IDs so retries never double-count.
6. **Non-blocking salesperson UX:**
   - **Quiet routine checks:** Timer checks, reconnect checks, “not due,” “nothing pending,” and “offline” must stay silent.
   - **Active upload:** Show a slim, non-blocking progress bar (`"Syncing usage data…"`) while an actual network upload is running; never block catalogue use.
   - **Success:** Dismiss the bar after valid confirmation and local cleanup, and show one short message with the real uploaded count (handling both activity batches and session-only batches naturally).
   - **Failure:** Dismiss the bar and show one clear message (`"Sync interrupted. Your activity is saved on this phone."`, or a sign-in-required message on `401`) **without repeating the same alert on every automatic retry**.
   - **Background completion:** Store the outcome per user and display it **once** the next time that same salesperson opens or resumes the app.

---

## 5. Confirmation and Cleanup

1. **What counts as a confirmed upload:** The server returns a valid success response whose batch ID, accepted session revisions, and accepted event IDs match the exact uploaded snapshot.
2. **Atomic commit & cleanup:** Updating local sync bookkeeping, deleting confirmed analytics rows, and removing the confirmed upload batch must succeed together atomically. If local cleanup fails, the upload batch must remain intact so the next retry recovers cleanly via server-side idempotency.
3. **What may be deleted:**
   - Only the exact usage events explicitly confirmed by the server for the owning salesperson.
   - Only **closed** sessions belonging to that salesperson whose latest local revision has been confirmed, that have zero remaining local events, and that are no longer needed by the active session tracker.
   - Legacy already-synced analytics rows from older app versions may be pruned in bounded batches without touching pending or ambiguous rows.
4. **What must survive cleanup:**
   - Any **active session** (so the salesperson can continue using the app and later events still attach to it).
   - Any **event or session revision created while the upload was in flight**.
   - Any record belonging to **another salesperson** (even if the signed-in account changed mid-upload).
   - All records on a **failed, timed-out, or invalidly acknowledged upload**.
   - All **non-analytics salesperson data**: saved quote/PDF history, generated PDF files, saved accessory selections, recently viewed products, device installation identity, authentication state, and duplicate-prevention receipts.

---

## 6. Agreed Admin Reporting Rules

All admin screens (Overview, Salespersons, Salesperson Details, Countries, Country Details) must apply these definitions consistently using backend-aggregated data (never raw-event downloads to the admin phone):

1. **Active salesperson:**
   - Opening the app while signed in as a salesperson counts as **active**, even with no further action and no minimum duration.
   - Once synced, count each distinct salesperson **once** per reporting period (regardless of how many sessions they had).
   - **Inactive salespersons** = eligible enabled salespersons in scope with zero qualifying sessions in the period, including people who have never used the app.
   - **Adoption %** = `(distinct active salespersons ÷ total eligible salespersons in the same scope) × 100` (handle zero denominator safely).
2. **Completed days only (through yesterday):**
   - Admin analytics cover **completed calendar days up to and including yesterday** in the configured reporting timezone (for example, on 3 December, reports include activity through 23:59:59 on 2 December; activity from 3 December becomes eligible to appear on 4 December once synced).
   - Date filtering uses the **original activity/session timestamp**, never the timestamp when an offline phone uploaded the record. If a demo from 2 December syncs on 5 December, it is attributed to 2 December.
   - **Separation of concerns:** *When the phone uploads* (the sync schedule) and *when the admin can see the data* (completed-days reporting cutoff) are independent rules.
3. **Average usage per active salesperson:**
   - Formula: `Total foreground usage duration in the period ÷ distinct active salespersons in the same period and filters`.
   - Label it explicitly as an active-user average (e.g., `"Avg usage / active user"`).
   - If nobody was active (`active = 0`), display **`—`** (never divide by zero and never divide by total users while labeling it an active-user average).
4. **Country and subsidiary attribution:**
   - Use each salesperson's server-assigned country and subsidiary. Historical country-transfer tracking is outside requirements.
5. **Open decision — `Last activity` cutoff:**
   - Whether the separate **Last activity** timestamp shown on Salespersons list/details should also stop at yesterday (matching the completed-days rule) or show all-time latest synced activity remains an **open decision** to confirm with the product owner.

---

## 7. Requirements vs. Implementation Choices

| Category | Lasting Requirement (Must Hold in Any Stack) | Current POC Implementation Choice (Replaceable) |
| :--- | :--- | :--- |
| **Local storage** | Durable, transactional, offline-first local storage with user isolation | `expo-sqlite` (`sharp-usage.db`) with WAL mode |
| **Upload transport** | Authenticated HTTPS batch upload with explicit server acknowledgement | Express `POST /sync/batch` JSON endpoint on Render |
| **Duplicate safety** | Retrying a batch, event, session update, or PDF export must never double-count | `batch_id` + SHA-256 `sync_batches`, `session_id` + `revision`, `event_id`, `export_id` |
| **Schedule** | Configurable upload interval with quiet routine checks and safe backoff retries | 24-hour normal mode; 2-minute/10-minute `TEST_MODE` |
| **Backend storage** | Server-side aggregation with admin-only authorization | Single SQLite file (`analytics.db`) via Node `node:sqlite` |
| **Reporting timezone** | One configurable reporting timezone with UTC storage | `REPORTING_TIMEZONE=Asia/Kolkata` |
| **PDF generation** | Real PDF creation; count export only after confirmed file creation | HTML→PDF via `expo-print` + share via `expo-sharing` |

### Status of Approved Rules in the Current POC (As of 2026-12-03)
- **Already implemented in current POC:** Active salesperson rule, assigned country/subsidiary attribution, local-first storage, ownership-checked batch sync, post-acknowledgement local cleanup, upload progress bar & deduplicated in-app notifications.
- **Approved but NOT YET implemented in current POC (paused by owner):**
  1. **Completed days only (through yesterday):** Current backend period boundaries still include today.
  2. **Average usage per active salesperson on the UI:** Backend already computes it, but current Overview and Country Details screens still display the all-user average (`Avg usage / user`) instead of `Avg usage / active user` with `—` on zero active users.
- **Deferred to production phase (not POC requirements):** Durable production database (e.g., PostgreSQL / persistent disk + automated backups), refresh tokens / longer session lifetimes relative to 24-hour sync, automatic multi-batch splitting above 4 MiB, per-user sync schedules on shared devices, copying generated PDFs out of OS cache into persistent document storage, and monotonic native foreground clocks / cross-midnight session splitting.

---

## 8. Acceptance Scenarios (Stack-Independent Test Matrix)

| # | Scenario | Expected Result |
| :--- | :--- | :--- |
| 1 | **Offline demo capture & restart** | Salesperson opens a product, configures an accessory, backgrounds the app for 2 minutes, returns, generates a PDF, and restarts the app while offline. All activity, foreground duration (excluding the 2-minute gap), and the PDF quote survive restart; zero upload requests are attempted while offline. |
| 2 | **Empty sync queue & routine checks** | Sync timer fires or device reconnects when nothing is pending (or before sync is due). Zero upload HTTP requests are made, and no progress bar or notification appears. |
| 3 | **Successful upload & local cleanup** | When due and online, a slim non-blocking progress bar appears while uploading. After valid server confirmation, confirmed events and eligible closed sessions are deleted locally, the bar dismisses, one banner shows the exact uploaded count, and saved quotes + accessory selections remain intact. |
| 4 | **Lost server response & retry** | Server commits the batch, but network drops before the phone receives the receipt. Local records and batch stay intact; one failure banner appears (not repeated on retries). On retry, the same batch ID is sent, the server returns the cached receipt without duplicating rows, and the phone cleans up once. |
| 5 | **Activity created during an upload** | While a batch upload is in flight, the salesperson triggers a new event and continues using an active session. Only the previously snapshotted events are deleted after confirmation; the active session and the new in-flight event remain pending for the next upload. |
| 6 | **Two salespeople on one device** | Salesperson A logs out with pending offline records; Salesperson B signs in and syncs. Only B's records upload and clean up; A's pending records remain intact under A's identity, and the server rejects any attempt to upload A's records under B's token. |
| 7 | **PDF export cancellation vs. success** | Cancelled/failed PDF generation records zero `pdf_exported` events. Confirmed PDF creation records one `pdf_exported` event with a stable export ID; opening or dismissing the share sheet does not change the count, and crash-recovery retry does not double-count. |
| 8 | **Background sync notification** | A sync completes while the app is in the background. When the **same** salesperson next opens the app, the result banner appears **once** (never shown to another user, never repeated on tab switch or restart). |
| 9 | **Completed-days reporting cutoff** | On 3 December, an activity from 3 December syncs immediately and an offline activity from 2 December syncs late on 3 December. Admin analytics on 3 December include the 2 December activity (under 2 December) and exclude the 3 December activity until 4 December. |
| 10 | **Active user & active-user average** | Country X has 4 registered salespersons: 2 opened the app (combined 60 min foreground), 2 never opened it. Admin sees Total = `4`, Active = `2`, Inactive = `2`, Adoption = `50%`, and Avg usage / active user = `30m`. In a country with `0` active users, Avg usage / active user displays `—`. |
| 11 | **Admin exclusion** | An administrator signs in and browses all dashboard tabs. Zero salesperson sessions or usage events are created, and the admin account never appears in salesperson totals or lists. |

---

## 9. How to Use This Specification in a New Project

If you are an AI assistant working in a **different or refactored repository** where none of the original file paths exist:

1. **Inspect your current repository first:** Locate the app's authentication/role layer, local persistence layer, event/session tracking hooks, background/foreground sync scheduler, backend ingestion endpoint, and admin analytics queries/UI.
2. **Map existing components to Sections 3–6:** Build a quick gap table comparing what your repository already does against every requirement in Sections 3, 4, 5, and 6 (especially offline-first writes, idempotent batch receipts, atomic post-ack cleanup, completed-days reporting, and active-user averages).
3. **Preserve what already works:** Do not rewrite working storage, sync, or auth flows unnecessarily. Keep lasting guarantees (Section 7) intact while adapting to your repository's native conventions, database engine, and API style.
4. **Verify against Section 8:** Turn the 11 acceptance scenarios in Section 8 into automated tests (and a short physical-device checklist for offline/background behavior) before considering the feature complete.
5. **Confirm open decisions early:** Check with the product owner on the open `Last activity` cutoff rule (Section 6.5) and whether the project is still in POC mode or entering production (Section 7 deferred items).
