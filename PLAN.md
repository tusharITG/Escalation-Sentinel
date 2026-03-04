# Escalation Sentinel Plan

## Goal

Build a precision-first escalation monitor for client communications with leadership-ready visibility, while minimizing false positives and API waste.

## Decisions

- POC architecture: Apps Script hub-and-spoke.
- Polling cadence: 5 minutes.
- Lookback window: 15 minutes.
- Monitoring scope: inbox-wide.
- Notification channel: Google Chat only.
- Actions: `Acknowledge`, `Mark FP`, `Undo (10m)`.
- Trigger policy: hardlist bypass + two-signal confirmation.
- API thresholds: dispute `0.80`, escalation `0.90`.
- Dedup TTL: 30 days.
- Retention: 90 days.
- Dashboard access: leadership only.
- Ignore controls: exact emails + domains (subdomain-aware).
- Inbound eligibility: external sender + monitored `To/Cc`; fallback low-confidence when `To/Cc` missing.
- Manager attribution: sender domain -> `manager_map`; unknown => `Unassigned`.
- Weekly reporting: last 8 calendar weeks (Mon-Sun), combined dispute+escalation unique incidents.

## Current POC Scope

Implemented:

- Spoke polling and hub ingestion.
- Ignore sender/domain pre-filter.
- CC-aware inbound eligibility checks.
- Rules + API detection with degraded fallback.
- Dedup and incident state transitions.
- Interactive Chat actions and full action audit.
- Dashboard with manager/week analytics and low-confidence visibility.
- Sheet-backed operations/audit model.

## Interfaces

### EscalationEventV1

- Core ids and message fields
- `sender_email`, `sender_domain`
- `to_emails[]`, `cc_emails[]`, `to_cc_present`
- `sender_external`
- `recipient_match_mode` (`strict_to_cc|fallback_missing_to_cc|none`)
- `recipient_confidence` (`high|low|none`)
- `manager_email`, `manager_name`
- `week_key`
- Rule/API outputs and final decision fields

### IncidentStateV1

- `OPEN`
- `ACK_OPEN`
- `FP_MARKED`
- `ESCALATED`

### DashboardAggregate additions

- `risk_per_manager[]`
- `risk_per_week[]`
- `low_confidence_24h`

## Free-Tier Constraints

- Apps Script/Gmail quotas apply.
- API calls reduced by score-band gating and ignore/inbound pre-checks.

## Risks

- Parsing `To/Cc` may vary by message formatting and forwarding behavior.
- Missing manager mappings can inflate `Unassigned` counts.
- Apps Script limits may be hit with high-volume mailboxes.

## Mitigations

- Low-confidence fallback only when `To/Cc` metadata is missing.
- Explicit `manager_map` sheet and unassigned visibility KPI.
- Caching for rules and manager map to reduce overhead.

## Next Milestone

1. Populate `internal_domains` and `monitored_addresses` in config.
2. Populate `manager_map` for active client domains.
3. Deploy hub/spokes and run smoke tests.
4. Validate manager/week dashboard outputs with leadership.
5. Tune thresholds based on first 1-2 weeks of pilot data.

## Change Log

- 2026-03-03: Initial full POC implementation completed.
- 2026-03-03: Added ignore sender controls (`ignore_emails`, `ignore_domains`, `ignore_senders`).
- 2026-03-03: Added Chat actions with full audit and undo window.
- 2026-03-03: Added dashboard UI and KPI backend.
- 2026-03-03: Added CC-aware inbound eligibility (`To/Cc` match + low-confidence fallback).
- 2026-03-03: Added manager mapping and new dashboard analytics (`risk_per_manager`, `risk_per_week`).
- 2026-03-03: Completed `clasp` login and created hub script project (`1d9LYeP4cuW67-yaYRPJaokgIXs3ZWsfVCePF72q_10zmhPLh-dD-5CY0`).
- 2026-03-03: Resolved Apps Script filename collision by renaming `Dashboard.html` to `DashboardView.html`; push now succeeds.
- 2026-03-03: Added direct Gemini API classifier support in `Api.gs` (no wrapper required) with fallback parsing and endpoint auto-resolution from `api_model`.
- 2026-03-03: Added Google Chat Apps Script trigger compatibility wrappers (`onAddedToSpace`, `onMessage`, `onRemovedFromSpace`, `onAppCommand`, `onCardClick`, plus action wrappers `ack`, `mark_fp`, `undo`).
- 2026-03-03: Replaced direct `Chat` advanced-service posting with Chat REST posting via `UrlFetchApp` + user OAuth token to avoid `chat.bot` invalid-scope failures.
- 2026-03-03: Added automatic fallback to text-only Chat alerts when card payloads are rejected for user-credential posting.
- 2026-03-03: Improved spoke observability: `runSpokePolling()` now returns run stats and `sendSpokeEventToHub_()` now fails on hub `{ok:false}` responses (not only non-2xx).
- 2026-03-03: Performance/hardening pass: added `spoke_delivery_mode=direct` default, per-run caps (`max_threads_per_run`, `max_events_per_run`, `spoke_max_run_ms`), bounded classifier retry window, and resilient event logging when chat delivery fails.
- 2026-03-03: Added one-click recovery function `stabilizeAndDiagnoseNow()` in `Admin.gs` to auto-apply fast profile, validate setup, run polling, and output last-row diagnostics.
- 2026-03-03: Added API testing helpers `runApiProbe()` and `runApiPathProbe()` for direct classifier verification and rule-path API-invocation checks.
- 2026-03-03: Added secure spoke->hub signature validation via `sig` query parameter when `HUB_SHARED_SECRET` is configured.
- 2026-03-03: Added API limit-window diagnostics (`runApiLimitWindowProbe`) with reset-time estimation for retry/rate/daily quota failures.
- 2026-03-03: Added comprehensive feature test harness (`Tests.gs`) with `runAllFeatureTests()` and per-feature test suite functions.
- 2026-03-03: Added generic escalation test-email tools (`TestEmails.gs`): template generation, draft creation, and dry-run event replay.
