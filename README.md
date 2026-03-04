# Escalation Sentinel

Precision-first escalation monitoring for client email threads with CC-aware inbound checks, manager attribution, and leadership reporting.

## What This Build Delivers

- Multi-mailbox monitoring using spoke scripts and a central hub.
- CC-aware inbound eligibility:
  - Sender must be external.
  - Monitored mailbox/alias must appear in `To/Cc`.
  - Fallback to low-confidence processing only when `To/Cc` is missing.
- Ignore filters before detection (`ignore_emails`, `ignore_domains`, `ignore_senders`).
- Hybrid detection (rules + API) with dedup, degraded handling, and FP suppression.
- Interactive Google Chat cards (`Acknowledge`, `Mark FP`, `Undo`).
- Leadership dashboard with:
  - KPI cards
  - 7-day trend
  - **Risk per Manager** (combined dispute+escalation, unique incidents)
  - **Risk per Week** (last 8 calendar weeks, Mon-Sun)
  - Low-confidence visibility and filter toggle
- Full audit trail in Google Sheets.

## Architecture

```mermaid
flowchart LR
  A["Mailbox Spoke Script\n(runSpokePolling every 5 min)"] --> B["Hub Web App (doPost)"]
  B --> C["Ignore Sender Filter"]
  C --> D["Inbound Eligibility\nExternal sender + To/Cc match"]
  D --> E["Rules + API Decision Engine"]
  E --> F["Dedup + Incident State"]
  F --> G["Google Chat App\nInteractive Card"]
  F --> H["Google Sheets\nEvents/State/Audit/Metrics"]
  H --> I["Dashboard Web App\n(doGet + DashboardView.html)"]
  G --> J["Chat Action Callbacks\nAck/FP/Undo"]
  J --> B
```

## Files

- `Config.gs`: constants + runtime config parsing.
- `Utils.gs`: email parsing, domain matching, week-key helpers.
- `SheetStore.gs`: sheet schema, logging, state persistence.
- `Spoke.gs`: polling + event emission.
- `IncidentEngine.gs`: ignore/inbound eligibility/detection/state transitions.
- `Rules.gs`: hardlist + weighted rule engine.
- `Api.gs`: classifier API with retry/backoff.
- `Chat.gs`: interactive alert cards and action handlers.
- `Dashboard.gs`: dashboard data aggregation + auth.
- `DashboardView.html`: leadership UI.
- `Validation.gs`: setup validation.
- `Admin.gs`: setup/ops shortcuts.

## Required Script Properties

- `SPREADSHEET_ID`
- `HUB_ENDPOINT_URL` (required only when `spoke_delivery_mode=hub`)
- `MAILBOX_ID`
- `PROJECT_ENV`

Optional:

- `API_KEY`
- `HUB_SHARED_SECRET`

## Setup

1. Set script properties.
2. Run `setupProject()`.
3. Fill `config` sheet values.
4. Fill `manager_map` sheet (client domain -> manager).
5. Run `validateSetup()`.
6. Deploy hub web app.
7. Configure spokes with `HUB_ENDPOINT_URL`.
8. Run `installSpokeTrigger()` on each spoke.

If your Google Chat API connection mode is `Apps Script`, set trigger function names:

- Added to space: `onAddedToSpace`
- Message: `onMessage`
- Removed from space: `onRemovedFromSpace`
- App command: `onAppCommand`
- Card click (if shown): `onCardClick`

## Config Keys (Important)

- `internal_domains`: internal sender domains (used for external check).
- `monitored_addresses`: monitored mailbox aliases for To/Cc matching.
- `spoke_delivery_mode`: `direct` (default, process locally) or `hub` (post to `HUB_ENDPOINT_URL`).
- `max_threads_per_run`: max Gmail threads scanned per run (default `25`).
- `max_events_per_run`: max events emitted per run (default `10`).
- `spoke_max_run_ms`: hard run-time budget per polling run (default `240000`).
- `ignore_emails`, `ignore_domains`
- `week_range_count` (default `8`)
- detection thresholds and API/chat settings.

Classifier options:

- Wrapper mode: set `api_endpoint` to your classifier endpoint.
- Direct Gemini mode: set `api_model` (e.g. `gemini-2.0-flash`) and Script Property `API_KEY`.
  - `api_endpoint` can be left blank in direct Gemini mode.

Chat delivery:

- `chat_space_name` mode posts via Chat REST API using script OAuth token.
- In `chat_space_name` mode, if Chat rejects cards for user credentials, the system auto-falls back to text-only alert delivery.
- `chat_webhook_url` mode is fallback and does not require Chat API token scopes.

## Inbound Eligibility Logic

Before rules/API:

1. Ignore sender filter runs first.
2. `sender_external` is true only if sender domain is not internal.
3. Recipient match checks if any address in `To/Cc` is in `monitored_addresses`.
4. Eligible when:
   - `sender_external` and recipient match -> `recipient_confidence=high`, or
   - `sender_external` and missing `To/Cc` -> `recipient_confidence=low` (`fallback_missing_to_cc`).
5. Ineligible events are logged with `reason_code=not_monitored_recipient` and never alerted.

## Manager Attribution

Source: `manager_map` sheet.

Columns:

- `client_domain`
- `manager_email`
- `manager_name`
- `enabled`
- `notes`
- `updated_by`
- `updated_at`

Behavior:

- Case-insensitive domain match.
- Subdomain-compatible match.
- Unmapped domains default to:
  - `manager_email=unassigned@local`
  - `manager_name=Unassigned`

## Trigger Logic

1. Hardlist match -> immediate escalation path.
2. Rule band gating:
   - safe band: skip API and no alert
   - above safe band: call API
3. Two-signal confirmation (rules + API) unless hardlist.
4. API failure:
   - high-risk band -> degraded alert
   - ambiguous band -> no alert
5. Dedup key: `mailbox_id|thread_id|state`
6. Re-alert only for state upgrades.

## Data Model

### `events_log` (extended)

Includes core fields plus:

- `to_emails`, `cc_emails`, `to_cc_present`
- `sender_external`
- `recipient_match_mode`
- `recipient_confidence`
- `manager_email`, `manager_name`
- `week_key`

### `thread_state` (extended)

Includes:

- existing incident state fields
- `manager_email`, `manager_name`, `recipient_confidence`

### Additional Sheets

- `manager_map`
- `ignore_senders`
- `action_audit`, `errors`, `ops_metrics`, `config`, `rules`

## Dashboard Metrics

- `Escalations Today`
- `Disputes Today`
- `Revenue-Risk Open`
- `Median Detect->Chat`
- `Ignored (24h)`
- `Low Confidence (24h)`
- `Top Manager Risk (8w)`
- `Unassigned Risk (8w)`

Added views:

- `risk_per_manager[]` (combined, unique incidents)
- `risk_per_week[]` (last 8 calendar weeks)

Exclusions:

- FP-marked incidents excluded from active-risk metrics.
- Ignored sender events excluded from risk charts.

## Ops Functions

- `setupProject()`
- `stabilizeAndDiagnoseNow()` (one-click recovery: applies fast profile, validates, runs polling once, prints report)
- `runApiProbe()` (direct classifier call test; no Gmail dependency)
- `runApiLimitWindowProbe()` (includes estimated API-limit reset time when possible)
- `runApiPathProbe()` (tests rule-band decision + whether API is invoked)
- `validateSetup()`
- `installSpokeTrigger()`
- `runSpokePolling()`
- `runLocalSmokeTest()`
- `runAllFeatureTests()` (feature-by-feature unit/integration-style test harness)
- `createGenericTestEmailDrafts()` (creates reusable escalation test email drafts)
- `runGenericSpokeEventReplay()` (replays generic events through engine; requires `dry_run=true`)
- `cleanupRetention_()`

## Hub Signature Validation

- If `HUB_SHARED_SECRET` is set, spoke->hub requests include a `sig` query parameter and the hub validates it before processing.
- Invalid or missing signatures are rejected with `{ok:false,error:\"invalid_signature\"}`.
- The `X-ES-Signature` header is still sent for compatibility, but Apps Script web apps rely on the query parameter for verification.

## Test Checklist

### CC/Inbounds

- External sender + monitored alias in `Cc` -> eligible/high.
- External sender without monitored alias in `To/Cc` -> not monitored.
- External sender with missing `To/Cc` -> eligible/low.
- Internal sender -> not monitored.

### Manager/Week

- Mapped domain resolves manager.
- Unmapped domain routes to `Unassigned`.
- Weekly chart buckets by calendar week (Mon-Sun).

### Regression

- Ignore sender/domain suppression still works.
- Chat actions and undo still work.
- Existing dedup and degraded logic still work.

## Scale Path (Stage 2)

Keep contracts, replace runtime:

1. Spoke polling -> Gmail watch + Pub/Sub.
2. Apps Script hub compute -> Cloud Run workers.
3. Reuse event/state schema and dashboard contracts.
# Escalation-Sentinel
