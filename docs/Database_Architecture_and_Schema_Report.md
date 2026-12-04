# Sharp Digital Product Catalogue — Database Architecture & Schema Report

**Audience:** Managers, Solution Architects, Reviewers, and Developers  
**Scope:** Local Device Storage, Centralized Backend Database, Sync Data Flow, Simplified Daily-Rollup Schema Option, and AWS Serverless Database Selection

---

## 1. Executive Summary (Plain-English Overview)

The Sharp Digital Product Catalogue mobile app is built for salespeople who demonstrate printers at customer locations where internet access is often unreliable or unavailable.

To make offline demos and manager analytics work reliably together, the system uses **two databases**:

1. **Phone Database (Local SQLite — `sharp-usage.db`):** Lives on each salesperson's phone. It records app usage immediately—even in Airplane Mode—along with the salesperson's saved configurations and generated PDF summaries. Once the server confirms an upload, the phone deletes synced analytics rows to keep device storage clean.
2. **Centralized Server Database (Backend):** Collects synced usage from all salespeople across countries and subsidiaries, authenticates users, and powers the Admin Analytics Dashboard (`Overview`, `Salespersons`, `Countries`).

| Layer | Current POC Implementation | Recommended Production AWS Setup |
|---|---|---|
| **Mobile App (Phone)** | SQLite (`expo-sqlite`) + SecureStore (auth token) + Local file storage (`.glb` 3D/AR models) | **Keep as-is** (already offline-first and lightweight) |
| **Centralized Backend DB** | SQLite (`node:sqlite` at `backend/data/analytics.db`) | **AWS DynamoDB** *(best with simplified 1-row-per-day schema)* **or** **AWS Aurora / RDS PostgreSQL** *(best with current SQL schema)* |
| **3D / AR Model Files (`.glb`)** | Served from `backend/models/` | **Amazon S3** (+ CloudFront optional), referenced via manifest URLs |

> [!WARNING]
> **Why Render Free Tier lost yesterday's analytics:** Render's free tier uses temporary (ephemeral) container storage. Whenever the server sleeps after ~15 minutes of inactivity or redeploys, the local SQLite file is wiped clean. Moving to a persistent cloud database on AWS permanently eliminates this issue.

---

## 2. End-to-End Data Flow (Phone → Server → Admin Dashboard)

```mermaid
flowchart LR
    A["Salesperson Phone\n(Offline or Online)"] -->|"Saves immediately"| B["Local SQLite\n(sharp-usage.db)"]
    B -->|"Automatic sync batch\nPOST /sync/batch"| C["Centralized Backend API\n(Express / AWS Lambda)"]
    C -->|"1 atomic transaction\n(no duplicates)"| D["Centralized Database\n(Users, Usage, Auth)"]
    C -->|"200 OK acknowledgement"| B
    B -->|"Deletes confirmed\nclosed sessions & events"| B
    D -->|"Filtered queries\n(7d / 30d / Quarter / Year)"| E["Admin Analytics\nDashboard"]
```

---

## 3. Phone Database (Local Storage on Device)

Defined in `frontend/src/storage/localDatabase.js` (`sharp-usage.db`, SQLite in WAL mode). It has **5 tables**:

| Table | Primary Key | Purpose | Cleared After Sync? |
|---|---|---|---|
| **`sessions`** | `session_id` | Tracks each foreground app session (`user_id`, `started_at`, `ended_at`, `foreground_duration_ms`, `revision`, `synced_revision`) | Yes — deleted once closed (`ended_at` set) and confirmed by server |
| **`usage_events`** | `event_id` | Records individual demo actions (`product_view`, `feature_opened`, 10s `feature_duration` ticks, `configuration_changed`, `pdf_exported`) with `synced` flag (`0`/`1`) | Yes — deleted immediately after server acknowledgement |
| **`pdf_exports`** | `export_id` | Local history of generated PDF configuration summaries (`reference_code`, `file_uri`, `accessories_json`) | **Never deleted by sync** (user-facing history) |
| **`recent_products`** | `(user_id, product_id)` | Recently viewed printers for quick access | **Never deleted by sync** |
| **`app_settings`** | `key` | Stores device installation ID, active session checkpoint, saved accessory selections, and sync schedule timers | **Never deleted by sync** |

**What else lives on the phone (outside SQLite):**
- **Auth token:** Encrypted via `expo-secure-store`.
- **Downloaded 3D/AR `.glb` models:** Stored persistently under app documents (`sharp-models/BP-15C/`), managed independently from analytics sync.

---

## 4. Centralized Backend Database — Current Implemented Schema (7 Tables)

Defined in `backend/src/db/schema.js` and `backend/src/sync/batchSync.js`.

### 4.1 Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ sessions : "owns"
    users ||--o{ user_sessions : "authenticates"
    sessions ||--o{ usage_events : "contains"
    admin_accounts ||--o{ admin_sessions : "authenticates"

    users {
        TEXT user_id PK
        TEXT name
        TEXT email UK
        TEXT role
        TEXT country
        TEXT subsidiary
        INTEGER enabled
        TEXT last_login_at
    }
    sessions {
        TEXT session_id PK
        TEXT user_id FK
        TEXT device_id
        TEXT country
        TEXT subsidiary
        TEXT started_at
        TEXT ended_at
        INTEGER foreground_duration_ms
        INTEGER revision
        TEXT received_at
    }
    usage_events {
        TEXT event_id PK
        TEXT session_id FK
        TEXT event_type
        TEXT feature
        TEXT product_id
        TEXT occurred_at
        INTEGER duration_ms
        TEXT details_json
        TEXT received_at
    }
    sync_batches {
        TEXT batch_id PK
        TEXT device_id
        TEXT payload_sha256
        TEXT received_at
        TEXT response_json
    }
    admin_accounts {
        TEXT admin_id PK
        TEXT email UK
        TEXT name
        TEXT country
        TEXT password_hash
        INTEGER enabled
    }
    admin_sessions {
        TEXT token_hash PK
        TEXT admin_id FK
        TEXT expires_at
        TEXT revoked_at
    }
    user_sessions {
        TEXT token_hash PK
        TEXT user_id FK
        TEXT expires_at
        TEXT revoked_at
    }
```

### 4.2 Table-by-Table Breakdown (Current 7 Tables)

#### Core Usage & Sync Tables (4 tables)
1. **`users`** — 1 row per salesperson account. Holds authoritative `country` and `subsidiary` assignments (phones cannot spoof their country/subsidiary) and `last_login_at`.
2. **`sessions`** — 1 row per continuous app session on a phone. Updated in-place whenever a higher `revision` arrives (e.g., an active session syncs mid-demo with `ended_at = NULL`, then updates later with the final `foreground_duration_ms` and `ended_at`).
3. **`usage_events`** — Append-only activity log. 1 row per discrete event (`product_view`, `feature_opened`, `configuration_changed`, `pdf_exported`, `hotspot_opened`) or ~10-second `feature_duration` segment (`view_3d`, `configuration`, `ar`, `hotspot`).
4. **`sync_batches`** — 1 receipt row per uploaded batch (`batch_id`, `payload_sha256`, `response_json`). Guarantees **idempotency**: if a phone loses connectivity right after the server saves a batch and retries the exact same `batch_id`, the server returns the saved receipt without inserting a single duplicate row.

#### Authentication Tables (3 tables)
5. **`admin_accounts`** — 1 row per manager/admin login. Kept separate from `users` so admins are never counted in salesperson adoption metrics.
6. **`admin_sessions`** — Active admin Bearer tokens (stored strictly as **SHA-256 hashes**, never plaintext tokens).
7. **`user_sessions`** — Active salesperson Bearer tokens (SHA-256 hashes), used to verify batch ownership on `/sync/batch`.

### 4.3 How Each Sync Updates the Current Database

Every `POST /sync/batch` runs inside **one atomic transaction** (`BEGIN IMMEDIATE` → `COMMIT`):

1. **Authenticate & Authorize:** Verify the Bearer token in `user_sessions`. Reject (`403`) if any session's `user_id` does not match the signed-in salesperson, or if the account is disabled/admin.
2. **Idempotency Check (`sync_batches`):** If `batch_id` already exists with matching `payload_sha256`, return the stored `response_json` immediately (`200 OK`, zero writes).
3. **Upsert `sessions`:** Insert new sessions, or update existing sessions **only when `excluded.revision > sessions.revision`** (monotonic duration & revision check prevents stale packets from overwriting newer totals).
4. **Insert `usage_events`:** Insert each unique `event_id` once (skip silently if identical `event_id` already exists; reject `409` if reused with different data).
5. **Write Receipt & Commit:** Save the receipt in `sync_batches` and `COMMIT`. If any check fails, the entire transaction rolls back so partial data is never saved.

### 4.4 Typical Row Volume (Current Event-Level Schema)

- **1 typical 2-minute customer demo** = `1` session row + `~15` event rows + `1` batch receipt.
- **50 salespeople × 5 demos/day × 30 days** ≈ `7,500` session rows + `~112,500` event rows/month.

---

## 5. Proposed Simplified Schema — "1 Row Per Salesperson Per Day" (4 Tables)

If your team wants a **much simpler, lower-volume database**—especially for **AWS Serverless (Lambda + API Gateway + DynamoDB)**—you can replace `sessions` + `usage_events` with a single daily summary table (`daily_usage`) and merge the auth tables.

### 5.1 Simplified 4-Table Design

| Table | Primary Key | What 1 Row Represents |
|---|---|---|
| **`accounts`** | `user_id` | 1 salesperson or admin (`role`: `'salesperson'` or `'admin'`, `name`, `email`, `password_hash`, `country`, `subsidiary`, `enabled`, `last_login_at`) |
| **`auth_sessions`** | `token_hash` | 1 active Bearer token (`user_id`, `role`, `expires_at`, `revoked_at`) |
| **`daily_usage`** | `(user_id, date)` | **All usage metrics for 1 salesperson on 1 calendar day** (e.g., `sp-in-001` + `2026-12-03`) |
| **`sync_batches`** | `batch_id` | 1 retry receipt per uploaded sync batch (prevents double-counting on network retries) |

### 5.2 Exact Columns of `daily_usage`

| Column | Type | Example (`2026-12-03`) | Description |
|---|---|---|---|
| `user_id` (PK) | String | `sp-in-001` | Salesperson ID |
| `date` (SK / PK) | String (`YYYY-MM-DD`) | `2026-12-03` | Calendar date in reporting timezone (`Asia/Kolkata`) |
| `country` | String | `India` | Assigned country (for country rollups) |
| `subsidiary` | String | `Sharp India` | Assigned subsidiary |
| `sessions_count` | Number | `4` | Distinct app sessions started that day |
| `foreground_ms` | Number | `960000` | Total active foreground time (16m) |
| `view_3d_ms` / `view_3d_opens` | Number | `120000` / `3` | 3D View foreground duration & opens |
| `config_ms` / `config_opens` | Number | `240000` / `5` | Configurator duration & opens |
| `hotspot_ms` / `hotspot_opens` | Number | `0` / `0` | Hotspot duration & opens (future phase) |
| `ar_ms` / `ar_opens` | Number | `90000` / `2` | Native Android AR duration & opens |
| `pdf_exports` | Number | `2` | Confirmed PDF summaries exported |
| `product_views` | Number | `6` | Distinct product screen opens |
| `products_json` *(optional)* | JSON / Map | `{"BP-15C":{"views":6,"3d_ms":120000}}` | Optional per-printer breakdown without extra tables |
| `updated_at` | ISO Timestamp | `2026-12-03T18:10:00Z` | Last sync update time |

### 5.3 How Each Sync Updates `daily_usage`

1. Before uploading, the phone groups its unsynced local records **by date** (`2026-12-03`, `2026-12-04`, etc.) and builds a compact daily-delta payload with a unique `batch_id`.
2. The server checks `sync_batches` for `batch_id`:
   - If `batch_id` already exists → return `200 OK` immediately (zero double-counting).
   - If `batch_id` is new → atomically **add** each day's deltas into `(user_id, date)` (creating the day's row if it does not exist yet, or incrementing the existing row if the user synced earlier the same day) and write the `batch_id` receipt.
3. The phone receives `200 OK` and clears local synced rows.

### 5.4 Before vs. After Comparison

| Dimension | Current Event-Level Schema (7 Tables) | Simplified Daily-Rollup Schema (4 Tables) |
|---|---|---|
| **Rows per month (50 users)** | ~120,000 rows (`sessions` + `usage_events`) | **Max 1,500 rows** (`50 users × 30 days`) — **~98% fewer rows** |
| **Dashboard query speed** | Requires multi-CTE SQL joins & grouping | Simple date-range sum (`date BETWEEN start AND end`) |
| **Completed-days-only rule** | Filter by UTC midnight bounds | Simply `date < today` |
| **AWS DynamoDB fit** | Awkward (100-item tx limit + multi-filter joins) | **Ideal fit** (1 item per user-day, zero tx-size issues) |
| **All current dashboard metrics** | Supported | **100% supported** |
| **Exact timestamp of every tap** | Stored | Not stored *(optional `products_json` keeps per-printer totals)* |

---

## 6. Choosing the Right Cloud Database (AWS Comparison)

When deploying to **AWS Serverless (API Gateway + Lambda + SAM + CI/CD)**, never store SQLite in Lambda's local `/tmp` directory (it resets on container recycle and is not shared across concurrent invocations). Choose one of these three persistent options:

| Database Option | Best Paired Schema | Pros | Trade-Offs | Est. POC Cost |
|---|---|---|---|---|
| **Amazon DynamoDB** *(Recommended with 1-row-per-day)* | Simplified **4-table `daily_usage`** schema | 100% AWS-native inside SAM `template.yaml`, zero VPC, zero server management, auto-scales, instant cold starts | Requires rewriting current SQL queries to DynamoDB SDK calls | **~$0 / month** (AWS Free Tier / on-demand pennies) |
| **Amazon Aurora Serverless v2 / RDS PostgreSQL** | Either current **7-table** or simplified **4-table** schema | Keeps standard SQL (`JOIN`, `GROUP BY`, `COUNT(DISTINCT)`), large atomic transactions, easy ad-hoc BI reporting later | Requires VPC or RDS Proxy setup; higher minimum monthly cost than DynamoDB | **~$15–$45 / month** (or free tier on Neon/Supabase Postgres) |
| **Turso (Managed Hosted SQLite)** | Current **7-table** schema (almost zero SQL change) | Keeps existing SQLite SQL nearly untouched, HTTPS access from Lambda (no VPC needed), persistent | External vendor outside AWS account | **$0 / month** (Free tier) |

**3D Model Files (`.glb`) on AWS (regardless of database choice):**  
Store `Base-Model-TU11.glb`, `TRAY-DE12.glb`, `Finisher-FN15.glb`, and `Large-Capacitor-LC10.glb` in **Amazon S3** (optionally behind **CloudFront**). Have `GET /models/BP-15C/manifest` return S3/CloudFront download URLs so large binary files never pass through API Gateway/Lambda.

---

## 7. Manager & Architect Q&A (Quick Talking Points)

1. **"Will we lose data if a salesperson is offline for 3 days?"**  
   No. Activity saves immediately in the phone's local SQLite database (`sharp-usage.db`) and stays there until the server returns an explicit `200 OK` acknowledgement. When the salesperson reconnects, all 3 days sync automatically and land under their respective dates (`2026-12-01`, `2026-12-02`, `2026-12-03`).

2. **"What if the phone uploads data, the server saves it, and the internet drops before the phone gets the response?"**  
   Every upload carries a unique `batch_id`. When the phone retries, the server finds `batch_id` in `sync_batches` and returns the original `200 OK` without adding the numbers a second time.

3. **"How do we prevent salespeople from faking another user's activity or changing their country?"**  
   Every `/sync/batch` request is authenticated by a server-issued Bearer token (stored as a SHA-256 hash). The server verifies that every record matches the token's `user_id`, and reads `country` and `subsidiary` strictly from the centralized `users` / `accounts` table—never trusting client-supplied org fields.

4. **"Are admin logins counted as active salespeople?"**  
   No. Admins are excluded from all adoption, active/inactive, and average usage calculations.

5. **"How are active/inactive counts and average usage calculated?"**  
   - **Active salesperson:** Anyone with at least 1 synced session in the selected date period (`7 days`, `30 days`, `Quarter`, `Year`). Counted once per period regardless of how many times they opened the app.
   - **Inactive salesperson:** Enabled salespeople in the selected country/subsidiary with zero synced sessions in that period.
   - **Recommended average usage formula:** Total foreground time ÷ distinct active salespeople (displaying `—` when zero salespeople were active).

6. **"Does downloading 3D/AR printer models share the same database?"**  
   No. 3D/AR `.glb` models are binary media assets stored on disk (phone documents locally; Amazon S3 on AWS) and downloaded only in the foreground on user tap. Usage analytics are tiny JSON records synced automatically in the background/foreground.
