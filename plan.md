# Lab Bridge + Sample Labels: Final Plan

Source material: `labdoc/` (cobas c 311 / e 411 Host Interface Manuals, nameplate and host-code screenshots, `label.pdf`) and the developer brief.

## Context

Gini's lab runs 4 analyzers (cobas e 411, cobas c 311, Sysmex XN-330, Bio-Rad D-10) that are not
connected to Scribe. The goal is to have orders flow to the machines and results flow back. Two
further needs were added:

1. **Sample labels:** when a sample is collected, Scribe prints barcode stickers to put on the tube.
   The format follows `labdoc/label.pdf` (barcode, `Case No: G22737-W`, name, age/sex,
   date-time, sample type). Printing is configurable like the HealthRay settings screenshot
   (font size, selected fields, sample types, number of stickers).
2. **Admin owns everything machine-related:** adding, removing and changing bridges, analyzer
   models, analyzers, code mappings, sample types and label settings, all from Settings, with
   no code changes.

**Decisions (confirmed with the user):**

- **Barcode** = case number + sample-type suffix, e.g. `G22737-W`, one barcode per tube, at most 13 characters. HealthRay cases use their case number; Scribe-created floor orders get their own case-number series.
- **Printer:** thermal, **50×25 mm** label (the size stays an admin setting). Scribe makes a PDF at exact label size, printed from the browser.
- **When to print:** automatically at **Start collection**, plus a **Print labels** button at any time (reprints are logged).
- More host-code lists will come later; they load through the admin CSV import, not code.
- **Background work runs on BullMQ backed by Valkey** (hosted on Railway), so the system can grow (more analyzers, more server copies, heavier jobs) without a rewrite. Postgres stays the source of truth; Valkey only carries jobs.

---

## Ground rules

- Nobody touches the real analyzers until Phase 4; everything before that runs against the simulator.
- **Everything machine- or label-related is admin data**, managed in Settings → Lab, audited, and soft-deleted only. All of it sits in **one Settings tab, Lab** (`/settings/lab/<section>`), with a side list: Label layout, Sample types, Reports → sample type, Tests → sample type, Analyzers, Bridges, Analyzer models, Codes & ignored codes, Code coverage. The old `/settings/lab-labels`, `/settings/lab-analyzers` and `/settings/lab-analyzer-codes` links redirect there. Code changes are needed only for a brand-new vendor protocol (one driver file).
- Reuse the existing lab model: `giniflow_lab_orders` / `giniflow_lab_order_tests`, `lab_cases`, `lab_report_catalog` → `lab_report_tests` → `lab_test_catalog`, `lab_test_ranges`, `lab_results`, `giniflow_lab_order_events` and `lab_catalog_audit`.
- Every DB change is tried on the e2e DB first (`npm run test:e2e:setup`); bulk writes follow the `CLAUDE.md` batch rules.
- **Queue rules (BullMQ + Valkey):**
  - **Postgres first, then the job.** Anything that matters is written to Postgres before a job is added, and a sweep re-adds any job that was lost. If Valkey is down, nothing is lost and work resumes when it's back.
  - **Job payloads carry IDs only**, never names, phone numbers or results, so Valkey holds no patient data (DPDP).
  - **Every job is safe to run twice** (BullMQ retries), using idempotency keys and checks on the row's current state.
  - The **API only adds jobs; the worker process runs them**, as with today's cron split.
  - Existing HealthRay/Genie/Sheets loops stay as they are. Moving them to BullMQ is optional later work, not part of this plan.
- Write the per-feature docs first: `docs/gini-flow/NN-LAB-SAMPLE-LABEL-PLAN.md` and `NN-LAB-BRIDGE-PLAN.md`.

## Phases

| #   | Phase                                                                                          | Estimate                         | Depends on                                                     | Status                                                                          |
| --- | ---------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 1   | **Queue foundation (Valkey + BullMQ)**, then sample types, case numbers and **barcode labels** | ~3 weeks                         | Valkey on Railway; ships value before any machine is connected | Code complete and tested locally; production migration + Railway Valkey pending |
| 2   | ASTM library + analyzer simulator (`lab-bridge/`)                                              | ~2 weeks                         | Roche manuals; runs in parallel with Phase 1                   | Done locally (59 tests); CI run pending a push                                  |
| 3   | Analyzer admin, bridge API and Lab Bridge service                                              | ~3.5 weeks                       | Phases 1 + 2                                                   | In progress: 3.1–3.4 done locally (26 e2e tests); bridge service next           |
| 4   | Result review, QC, monitoring, rollout                                                         | ~2 weeks + 2–4 week parallel run | Phase 3, vendor specs, hardware                                | Software done locally (8 e2e tests); hardware + rollout pending                 |

---

## Phase 1: Queue foundation, sample types, case numbers and labels (~3 weeks)

**Status (2026-12-09): code complete and tested locally. Not yet live.** Everything below runs
against the local e2e database and a local Valkey. Production still needs the items under
**1.10 Still to do**. `[x]` = done, `[~]` = done differently from the original plan (see the
note), `[ ]` = still to do.

**1.0 Queue foundation: Valkey + BullMQ**

- [ ] Host Valkey on Railway in the same project as the API and worker; private network only, no public port (steps in the appendix)
- [x] `bullmq` + `ioredis` installed in `server/` and the root manifest
- [x] `server/config/queue.js`: two connection factories built from `VALKEY_URL`:
  - producer (API): `family: 0`, fails fast (`maxRetriesPerRequest: 1`, no offline queue, 5 s connect timeout)
  - worker: `family: 0`, `maxRetriesPerRequest: null` (BullMQ requires this)
  - key prefix from `QUEUE_PREFIX`: `gini` on Railway, `gini-local` locally, `gini-e2e` in tests, so environments never share jobs
- [x] `server/services/jobs/`, the only place that knows about BullMQ:
  - `queues.js`: queue and job names as constants
  - `index.js`: `enqueue(queue, job, payload, { jobId, delay })`, `scheduleEvery`, `registerWorker`, `closeQueues`
  - defaults: 5 attempts with exponential backoff; failed jobs kept 7 days, completed jobs 1 day
  - `jobId` is the idempotency key, so the same job is never queued twice
  - if Valkey is unreachable, `enqueue` fails within 2 s instead of hanging
- [x] Workers start from `server/worker.js` (`startJobWorkers`) and close in `shutdown()`. With `RUN_CRON_IN_API=1` they start in the API
- [x] `system` queue: a worker heartbeat every 60 s; `/api/health` reports `queue: { status, workerSeenAt }`
- [~] Local dev and e2e: a `valkey/valkey:8-alpine` service in `docker-compose.yml` on **port 6390**. 6379 is taken by the system Redis 6, which is too old for BullMQ
- [x] `.env.example`, `.env` and `e2e/.env.e2e` carry `VALKEY_URL` and `QUEUE_PREFIX`
- [x] Tested: the heartbeat job runs; a duplicate `jobId` is deduplicated; stopping Valkey makes `enqueue` fail fast while the API keeps serving; work resumes once Valkey is back
- [ ] Admin queue dashboard (`@bull-board/express` at `/api/admin-queues`, behind `ADMIN`, **not** under the public `/api/admin/*`). **Moved to Phase 3**, when there are real jobs to watch

**1.1 Decisions and doc**

- [x] Checked against live data (read-only): `lab_cases.patient_case_no` = `G` + `case_no` for all 8,705 cases, at most 6 characters
- [x] Sample types seeded from HealthRay's own accessions (`raw_list_json.sample_accessions_new`):
  - S Serum (4190), W Whole Blood EDTA (4191), U Urine (4193), GG Sodium Fluoride (GTT) (4218), OTHER (4326)
  - F (4192), PP (4216) and R (4215) are seeded as "Sample X (name pending)". **The lab must name them in Settings**
- [x] Floor-order case prefix: `L` + 5 digits (e.g. `L00001`), changeable in Settings. It can never be `G`
- [x] Doc written: `docs/gini-flow/102-LAB-SAMPLE-LABEL-PLAN.md`

**1.2 Migration: `server/migrations/2027-02-23_lab_sample_labels.sql`**

Applied to the e2e DB only; **not applied to production**.

- [~] `lab_sample_types`:
  - suffix is 1–6 capital letters or digits, not 1–2, because HealthRay already uses `GG`, `PP` and `OTHER`
  - unique among active types
  - `healthray_sample_type_id` links a type to HealthRay's own id
  - `default_stickers` is 1–10
- [~] `lab_report_sample_types (report_id, sample_type_id)` replaces the planned `lab_report_catalog.sample_type_id` column. A report can need more than one tube (HOMA IR needs Serum + Fluoride)
- [x] `giniflow_lab_orders.case_no` + sequence `lab_floor_case_seq`. The number is assigned the first time labels are prepared, not at order creation, so no order code had to change
- [x] `giniflow_lab_samples`: one row per tube; `accession_no` is unique; `UNIQUE (case_no, sample_type_id)`; `source` = `healthray_case` | `floor_order`; tests JSONB, `sticker_count`, `print_count`, first and last printed time
- [x] `lab_label_prints`: one row per print; a reprint must have a reason
- [x] `lab_label_settings`: one row; 50×25 mm, font 7, the field list, `floor_case_prefix` `L`, `max_barcode_length` 13
- [x] `lab_catalog_audit.entity` CHECK extended with `sample_type`, `report_sample_type`, `label_settings`, `bridge`, `analyzer_model`, `analyzer`, `analyzer_map`
- [x] Tested: it is safe to re-run, and 6 constraint violations are refused

**1.3 Admin: Settings → Lab → Sample types**

- [x] `server/services/labLabels/sampleTypes.js` + routes:
  - list, add, edit, turn on/off
  - turning off is blocked while unprinted tubes use the type
  - a save made on stale data is refused (409), and every change is audited
- [~] Report → sample type is a **matrix on the same Settings page** (reports × types, search, "only reports without a sample type"), not inside the test catalogue editor
- [x] A suffix that would make `prefix + 5 digits + "-" + suffix` longer than the barcode limit is refused

**1.4 Admin: Settings → Lab → Label layout**

- [x] Size (mm), font size, floor case prefix, longest barcode
- [x] Field checkboxes:
  - Barcode
  - Case number
  - "Case No:" prefix
  - Patient name
  - Age
  - Sex
  - Mobile (off by default)
  - Collection date-time
  - Barcode print date
  - Referral doctor
  - Consultant
  - UHID
  - Health ID
  - Token no
  - Sample type
  - Investigations on this tube
  - All investigations
- [x] No ward/bed (OPD) and no salutation (Scribe stores none)
- [x] **Show preview** and **Print a test label**, from the same PDF code, using a made-up patient
- [x] The defaults reproduce `labdoc/label.pdf`

**1.5 Sample service: `server/services/labLabels/samples.js`**

- [x] `prepareSamples({ kind: "case", caseNo } | { kind: "order", orderId })` groups tests into tubes:
  - **HealthRay cases** use HealthRay's own accessions, matched by `case_report_id`
  - **Gini orders** use the test's own `lab_test_sample_types` first, then test → report (`labCatalog.reportIdsFor`) → `lab_report_sample_types`
  - [x] Settings → Lab → **Tests → sample type** (280 orderable lab tests; 215 have no report). The print dialog can place a test "next time too" and move a test to another tube (migration `2027-02-27_lab_test_sample_types.sql`, e2e LL03)
  - it is idempotent; a new test adds only the missing tube
  - a cancelled test removes its tube only if that tube was never printed
  - cancelled cases and machine orders are refused
- [x] Tests with no tube are returned as `unassigned`. The technician places them in the dialog (`assignTestToSampleType`), and the choice is kept

**1.6 Label PDF: `server/services/labLabels/labelPdf.js`**

- [x] pdfkit page of exactly width × height mm (50×25 mm = 141.73 × 70.87 pt), one page per sticker
- [x] Code128 via `bwip-js`
- [x] Long text shrinks to 5 pt, then truncates; lines that don't fit are dropped, and the barcode always stays
- [~] `POST /api/giniflow/stations/lab/labels/print` (one transaction: log the print, render, return the PDF) replaces the planned `GET …/label.pdf?token=`, so the request is not repeated if the browser reloads. The PDF opens in the browser print dialog (`usePrintBlob`)
- [x] Every print writes `lab_label_prints`
- [ ] Batch reprints of more than ~20 tubes as a `lab-labels.batch` job. Not needed yet: the dialog prints one case at a time

**1.7 Collection room UI: `LabRoom.jsx` + `src/components/labLabels/PrintLabelsDialog.jsx`**

- [x] Start collection (Gini order and HealthRay case) opens **Print sample labels**:
  - patient name, Health ID and case number at the top
  - one row per tube: sample | print ☑ | stickers
  - a tube picker for unassigned tests
  - one **Print N labels** button
- [x] **🏷 Print labels** in both detail panels, available at any stage. A reprint needs a reason
- [x] The dialog shows "Printed N×" per tube, plus loading, error and empty states
- [ ] A Print labels button on the queue **cards** too (it is only in the detail panels now)
- [ ] Home collection: open the dialog from the home-collection flow

**1.8 RBAC**

- [x] Printing: the existing `GINIFLOW_STATION_LAB_COLLECT`
- [x] Settings: the new `LAB_ANALYZER_CONFIG` (admin, lab_admin); `/api/lab-labels` route map, `PAGE_CAPABILITIES`, `SETTINGS_TABS`
- [x] `verify-rbac.mjs`: the new cases pass (its 2 nurse `/api/flow` failures were already there)

**1.9 Tests**

- [x] `e2e/lab-labels/LL01-sample-labels-api.spec.js` (6 tests):
  - only admin and lab_admin can open the settings
  - stale saves are refused
  - the preview is 50×25 mm
  - a clashing suffix gives 409, and changes are audited
  - a floor order gets the `L` series and S/F/W tubes
  - a test can be placed by hand
  - one page per sticker
  - a reprint without a reason gives 400
- [x] `e2e/lab-labels/LL02-sample-labels-ui.spec.js` (3 tests):
  - the Settings page: preview, add a type, the clash error, the matrix
  - Start collection → dialog → print goes to the printer, and the prints are logged
  - a reprint from the detail panel asks for a reason
- [x] Service checks: idempotent; adding a test adds only that tube; the barcode is ≤13 characters for every active type
- [ ] Scan a printed label with a real scanner and on each analyzer's reader (no decoder here; see 4.6)

**1.10 Still to do before Phase 1 is live**

- [ ] **Run the migration on production**, after your go-ahead
- [ ] Lab names the F, PP and R sample types in Settings
- [ ] Fill in report → sample type for Gini orders: by the lab in Settings, or with a backfill script that derives it from HealthRay history (`server/scripts/backfill-report-sample-types.mjs`: dry run first, batches of 100, production only once confirmed)
- [ ] Valkey on Railway, with `VALKEY_URL` + `QUEUE_PREFIX=gini` set on the API and worker services
- [ ] Test print on the real thermal printer with 50×25 mm stock
- [ ] Clean the malware off the dev machine and rotate the `.env` secrets before using real credentials

**Done when:** the lab prints the `label.pdf`-style sticker for every tube at Start collection or on demand, and admin can change the fields, size, sample types and stickers without a deploy.

---

## Phase 2: ASTM library + simulator (~2 weeks, parallel with Phase 1)

**Status (2026-12-09): done locally. 59 tests pass (stable over repeated and parallel runs). The
CI workflow is written but has not run yet, because nothing is pushed.**

A standalone `lab-bridge/` package: its own `package.json`, ESM, `node:test`, and **no npm
dependencies**. See `lab-bridge/README.md`.

- [x] **2.1 Setup:**
  - Package created.
  - **Decision: no node-astm.** Both Roche manuals specify the protocol fully, and the library is
    small. Not adding a third-party package also matters while this machine has the malware
    problem.
  - The worked examples from both manuals are under `test/fixtures/` (c 311: 9 files, e 411:
    8 files). They are cleaned of PDF artifacts only; see the README there.
- [x] **2.2 `src/astm/frame.js`:**
  - checksum (`<STX>1Test<ETX>` → `D4`, the manual's example)
  - build and read frames; records over 240 bytes are split into ETB frames with a final ETX frame
  - frame numbers 1–7, then 0
  - control bytes are refused inside frame text
  - an incremental reader that survives chunk boundaries and reports a damaged frame instead of
    hanging
- [x] **2.3 `src/astm/records.js`:**
  - delimiters read from H
  - fields, components and repeats, numbered as in the manuals
  - `&F& &S& &R& &E&` escapes; unknown escapes are dropped, as the manual says
  - message tree: H → P → O → C/R(→C), plus Q, M, L
  - **every manual record parses and rebuilds byte for byte**
- [x] **2.4 `src/astm/link.js`:** the E1381 state machine over any duplex stream:
  - **Establish:** ENQ/ACK. Busy (NAK, or any non-ACK byte) waits 10 s and retries 6 times.
  - **Transfer:** a NAK or garbled reply resends the frame, up to 6 retries; 15 s with no reply sends EOT. The receiving side waits 30 s between frames (the XN-L spec's limit; the cobas tests pass with either).
  - **Receiving:** frame numbers and checksums are checked; a repeat of the last frame is ACKed and dropped; an incomplete message is discarded on timeout or EOT.
  - **Contention:** the host yields and the analyzer retries after 1 s.
  - All timers are configurable.
- [x] **2.5 Driver contract** `{ describe, parseQuery, buildOrderReply, parseResults, isQc }`, in a
      registry (`registerDriver`, `createDriver`); an incomplete driver is refused. `drivers/cobas.js`
      covers **c 311 and e 411** (same "cobas type" format):
  - Q parsing: the padded sample ID is kept raw for the reply and trimmed for lookup; `@<seq>`
    marks a barcode read error; status `A` is a cancel
  - order reply that echoes sequence, rack and position; empty tests = "no order"; S0 becomes S1
    unless the host names the tube type. **It matches the manuals' replies byte for byte**
  - R parsing: value as an exact string plus a number, `<`/`>` comparator, unit, flag, F/C
    (rerun), operator, pipetting time, module (P1/E1/ISE1), data alarms (`0` = none)
  - the e 411 `value^` format and pre-dilution are handled
  - qualitative results (`-1^0.303`) are decoded when the caller says which codes are
    qualitative. **Phase 3:** add a `qualitative` column to `lab_analyzer_test_map`
  - QC is detected from action code `Q` or sample type `QC`
- [x] **Host session** (`src/host/session.js`), added so Phase 3 reuses it:
  - answers every query within a time limit (`replyBudgetMs`); a slow or failing lookup gets "no
    order" in time
  - a misread barcode is never looked up
  - if the analyzer cancels while the lookup runs, the reply is dropped
- [x] **2.6 Simulator:**
  - `src/sim/analyzer.js`: a simulated c 311 or e 411 whose output matches the manuals byte for
    byte
  - `src/sim/cable.js`: an in-memory line that can corrupt bytes, add latency, or be unplugged
  - `src/sim/cli.js`: `npm run sim -- analyzer|host --listen/--connect`, tried over real TCP
  - socat and com0com notes are in the README
  - **all 8 scenarios pass** (`test/scenarios.test.js`): query → order → results; no order
    (+ misread barcode); late reply → cancel (+ the time-limit fallback); QC; rerun;
    contention; bad checksum; cable pull
- [~] **2.7 CI:** `.github/workflows/lab-bridge.yml` runs `npm test` on Node 20 and 22 when
  `lab-bridge/**` changes. It has not run yet; tested locally on Node 24 only

**Still open from Phase 2:**

- [ ] See the CI job pass once the code is pushed
- [ ] Replay a real e 411 / c 311 trace log through the parser when Ritesh gets one (4.6). The
      manuals' examples are clean, but real traces may pad IDs or space fields differently
- [ ] Data-alarm descriptions (manual Table 20) as admin data, so Phase 4 review can show text
      instead of numbers
- [x] Sysmex XN-330 driver (`drivers/sysmex.js`, simulator `sim/sysmex.js`; see 4.6a)
- [ ] Bio-Rad D-10 driver, once its spec arrives (4.6)

**Done when:** every manual example round-trips byte for byte and all 8 scenarios pass in CI.
Done locally; the CI run is pending a push.

---

## Phase 3: Analyzer admin, bridge API and bridge service (~3.5 weeks)

**Status (2026-12-09): 3.1–3.4 done locally (test DB only). e2e: `LB01` bridge API 12/12, `LB02`
admin API 10/10, `LB03` Settings UI 4/4. Still to do: 3.5 bridge service, bull-board, production
migration.** Change from the original plan, found in production's catalogue: one host code can map to
**several** tests (e411 280 → Cortisol Morning and Cortisol Serum Evening; Ferritin, Insulin have two
catalogue tests each). The unique key is (model, host code, test); a result goes to the mapped test
that is ordered on the tube, and goes to the unmatched queue if none or several are, never guessed.

**3.1 Migrations (1.5 days)** — [x] `server/migrations/2027-02-25_lab_bridge.sql`, applied to the e2e DB only (re-runnable, constraints checked). Raw staging table is `lab_bridge_intake` (idempotency key unique); mappings carry a `qualitative` flag and `replaces_id` for retire-on-edit.

- [x] `lab_bridges`: name, location, api_key_hash, config_version, last_heartbeat_at, version, supported_drivers, is_active
- [x] `lab_analyzer_models`: code, vendor, name, driver, supports_host_query, max_barcode_length, query_timeout_s, settings JSONB, is_active. Seeded with the 4 models; no enum, so a new model is just a row
- [x] `lab_analyzers`: bridge_id, model_id, name, serial_no, section, transport (`serial` | `tcp-server` | `tcp-client`), port, baud, data_bits, parity, stop_bits, host, mode (`off` | `results_only` | `host_query`), is_active, last_seen_at
- [x] `lab_analyzer_test_map`: model_id, host_code, machine_code, lab_test_catalog_id, unit, value_factor, loinc, notes, is_active, with a partial unique index on (model_id, host_code) WHERE is_active
- [x] `lab_analyzer_results` (staging, with `map_id` kept per row), `lab_analyzer_qc_results`, optional `lab_bridge_raw_messages`

**3.2 Admin: Settings → Lab → Analyzers (3 days): everything add/remove/change**

- [x] **Bridges:** add, rename, deactivate; **issue/rotate/revoke the API key from the UI**, with the key shown once
- [x] **Models:** add or edit (driver from the list the bridge reports, barcode length, query timeout, host-query support)
- [x] **Analyzers:** add, edit (port/COM, baud, section, serial, which bridge), **change mode** (off / results only / host query), deactivate
  - deactivation is blocked while results are pending review, with a message saying how many
  - the confirmation names the machine and what will stop
- [x] Table: name, model, section, port, mode, link status, last seen
- [x] Every change bumps `config_version` and is audited (before/after)

**3.3 Admin: Settings → Lab → Analyzer codes (3 days)**

- [x] Per-model list: add, edit, retire. Editing a code that already has results retires the old row and creates a new one, so history stays exact
- [x] **CSV import** (dry run → `lab-map.import` job with progress; runs inline if Valkey is down; name ties prefer the test that is on a report, its own or its parent group's; an optional `test_id` column pins a row to one catalogue test and flags a name that disagrees) (`host_code, machine_code, test_name, unit, value_factor, loinc, test_id`):
  - test names match the catalogue (exact, then canonical, then aliases)
  - a **dry-run preview** shows new / changed / unchanged / unmatched / duplicate rows
  - applied as a `lab-map.import` **BullMQ job** in batches of about 100, with a progress bar in the UI; safe to rerun
  - codes missing from the file are only listed, never removed automatically
- [x] CSV export; a **coverage view** of reports/parameters that have no code on any active analyzer
- [x] First load file: `lab-bridge/codes/cobas-e411.csv`, completed 2026-12-09 from photos of the analyzer's Host Test Code Setting screens: all 27 host codes, 34 rows pinned by `test_id` and checked read-only against production. LH 140 → Leutinizing Hormone, CrossLaps 670 → Beta Cross Laps (ng/ml), PTH 680 and 232 → PTH; T3/T4/TSH also fill the TFT Total report and Vitamin D also fills VITAMIN - D3

**3.4 Bridge auth + API (3.5 days): `server/routes/labBridge.js` → `server/services/labBridge/`**

- [x] Its own `x-bridge-key` middleware (a hash check against `lab_bridges`), with a rate limit and a log entry per call
- [x] `GET /api/lab-bridge/config`: active analyzers + `config_version`
- [x] `GET /api/lab-bridge/orders/:accession?analyzer=`:
  - looks up `giniflow_lab_samples.accession_no`, then that tube's tests, then the parameters, then the host codes **for that analyzer's model**
  - returns no patient name
- [x] `GET /api/lab-bridge/orders?since=` for the offline cache
- [x] `POST /api/lab-bridge/results`:
  - **fast path:** checks the key, saves the raw result row in Postgres (idempotent), adds a `lab-results.process` job with `jobId` = idempotency key, and replies `202`. The bridge never waits on processing
  - the `lab-results.process` job resolves the code through the active mapping and stores `map_id`, applies ranges/flags, and publishes the update
  - QC goes to the QC table; a rerun marks the earlier result `superseded`
  - an unknown barcode or code is stored as `unmatched` (it can be re-resolved later)
- [x] `POST /api/lab-bridge/heartbeat`: version, drivers, config version in use, per-analyzer link state
- [x] Zod schemas (`server/schemas/labBridge.js`); on a result, write an event to `giniflow_lab_order_events` and publish on `realtimeBus`
- [x] Rate limiting per bridge keeps its counters in Valkey (a plain per-minute `INCR` counter in `middleware/bridgeAuth.js`, no new dependency), so the limit holds across API copies; fails open if Valkey is down so results are never refused for it
- [x] `lab-results.reresolve` job: when a mapping is added or changed, re-try `unmatched` results for that model
- [x] Recovery sweep (repeatable `lab-intake.sweep` job, every 5 min): processes intake rows still `received` after 2 min, 100 per run on `cronPool`; a row failing 5 times becomes `failed`
- [ ] Admin queue dashboard (moved from 1.0): `@bull-board/express` at `/api/admin-queues`, behind the `ADMIN` capability, **not** under the public `/api/admin/*` prefix; shows waiting, failed and retried jobs

**3.5 Lab Bridge service on the lab PC (8 days)**

**Status (2026-12-15): built in `lab-bridge/src/bridge/`, with no npm dependencies. Differences from the list below: results wait in an outbox of files instead of SQLite, Windows serial goes through PowerShell, a startup task replaces NSSM, and a failed live order lookup is answered "no order" because the order cache is not built yet. Listen only mode and setup: `docs/gini-flow/105-LAB-BRIDGE-LISTEN-ONLY.md`.**

- [ ] The local config holds only the Scribe URL + bridge key. The analyzer list is **pulled from Scribe** every 1–2 minutes, with a cached copy for starting while offline
- [ ] **Hot reload** on a `config_version` change: open, close or restart only the analyzers that changed, never cutting a transfer mid-message. An unknown driver is skipped and reported, not a crash
- [ ] Transports (serialport, TCP); `mode` respected
- [ ] SQLite tables:
  - `outbox`
  - `raw_messages`
  - `order_cache` (no names)
  - with a retention purge
- [ ] Host query: live lookup with a 5 s timeout, then the cache, then "no order", always answered in under 10 s. Timing is logged
- [ ] Results: parse → outbox → ACK; uploader with exponential backoff (self-rescheduling `setTimeout`) and idempotency keys; a dead-letter state for permanent 4xx
- [ ] 60 s heartbeat, rotating logs, Windows service (NSSM)

**3.6 Tests (2 days)**

- [ ] Simulator → bridge → local Scribe; with the internet off, results are delivered exactly once after reconnecting; a slow Scribe is still answered from the cache in time
- [ ] Add, deactivate or change an analyzer in Settings → the bridge picks it up without a restart
- [ ] CSV dry-run writes nothing; re-import is a no-op; old results keep their `map_id`
- [ ] A wrong bridge key → 401; a revoked key stops working immediately

**Done when:** a simulator tube printed in Phase 1 is queried, run and uploaded, and shows in Scribe as pending review. Admin can add, change or remove analyzers and codes without a deploy.

---

## Phase 4: Review, QC, monitoring, rollout (~2 weeks + parallel run)

**Status (2026-12-09): the software part (4.1–4.5) is done locally — e2e `LB04` review API 6/6,
`LB05` review UI 2/2, plus `LB06` end to end 5/5: Settings → label → simulated e 411 querying over
real ASTM → bridge API → BullMQ worker → browser verify → patient record. 4.6–4.7 are hardware,
vendor specs and the on-site rollout.** Decisions made
while building it:

- Verify does not write `lab_results` itself. It calls the same `saveResults` / `saveCaseResults`
  the lab uses for typed results, so payment/hold gates, catalogue ranges, formulas, the
  update-before-insert rule, `uq_lab_results_per_date`, the sample stage and "results ready" all
  behave exactly as for manual entry. Rows are written with the existing `manual` source (a new
  `analyzer` source would fall outside the duplicate index); who verified, when and from which
  analyzer stays on `lab_analyzer_results`.
- A result the patient's record already holds from another source for that date is not
  overwritten: it stays waiting and the verify reply names it.
- Verify saves without completing the order, then marks it complete only when every expected
  result row (the typed-results form's list, `suggestedRows`) is filled — one order's tubes go to
  several analyzers and some tests are typed by hand, so a partial verify must not send "results
  ready". Manual typing keeps its existing behaviour (any save completes the order).
- "Manual linking" of unmatched results is "fix the cause, then Try matching again" (add the code,
  or rerun with the right barcode) plus Reject with a reason — results are never hand-attached to
  a tube, so the raw upload stays the evidence.

- [x] **4.1 Result review** — "🧪 Analyzer results" tab in the lab station (`AnalyzerReviewPanel.jsx`), with critical count on the tab:
  - pending results grouped by patient and case, with name + Health ID + accession visible
  - value, unit, range (from `lab_test_ranges`), H/L/critical shown as a label plus colour, alarms, rerun history
  - verify one or all, reject with a reason; an unmatched queue with manual linking
- [x] **4.2 Verify → `lab_results`** (through the existing writers, see above) with `source='analyzer'`, `lab_order_id`, `canonical_name`; update-before-insert as in doc 32; respects `uq_lab_results_per_date`; audited. The order moves to "results ready" once every result is verified
- [x] **4.3 QC view** (QC sub-tab, per day): separate from patient data, per analyzer, control and day
- [x] **4.4 Monitoring** (status strip on the tab; `lab-bridge.monitor` raises/clears bell notifications: bridge silent 5 min → `LAB_ANALYZER_CONFIG`, unsent results, results waiting 30 min → `LAB_ANALYZER_REVIEW`; queue dashboard still pending with bull-board): bridge/analyzer status panel; a `lab-bridge.monitor` repeatable job (every minute) raises an alert when the heartbeat is older than 5 min or the outbox is stuck; failed jobs are visible in the queue dashboard
- [x] **4.5 RBAC:** `LAB_ANALYZER_REVIEW` (lab_admin, admin). Not `lab`: that role is the collection bench and is deliberately barred from writing results (`benchGate` / `resultsGate`); verify writes results, so it belongs to the analyzer bench
- [x] **4.6a Sysmex XN-L ASTM spec (R315005 Rev 6, received 2026-12-09)** — the other PDF
      (R315004, the Sysmex "standard" host format) is not used. Built and tested (lab-bridge unit
      tests 71/71, e2e `LB07` 5/5: simulated XN-330 over real ASTM → bridge API → worker → browser):
  - **Driver** `sysmex`: Q field 3 `adaptor^position^22-char id^attribute`; order reply carries
    `^^^^WBC\^^^^RBC…` and report type Q (order) / Y (no order: the analyzer runs its default
    panel) / X (do not aspirate). Results: O action N/A/Q (A = rerun/reflex, Q = QC), report F/I,
    R `^^^^PARAM^dilution`, flags L/H/>/A/W/LL/HH/N.
  - **Barcode errors:** an `ERR…` id or a generated id (attribute A) is never looked up; results
    from it wait in unmatched with "The analyzer could not read the barcode".
  - **Sample messages:** IP messages (`Blasts?`, `WBC_Abn_Scattergram`, …), `ACTION_MESSAGE_*`,
    `Positive_*`, `Error_*` become tube-level "Analyzer warnings" in review (stored as
    `lab_analyzer_results.sample_warnings`), not results. `SCAT_*` / `DIST_*` image records are
    dropped.
  - **Masked values** (`----` error, `++++` out of range) and analyzer flag **A** block verify
    (disabled checkbox + reason in the UI, 409 on the server); reject or rerun. **W** (low
    reliability) and **>** (outside linear range) are shown and called out in the verify
    confirmation.
  - **Ignored codes** (`lab_analyzer_ignored_codes`, Settings → Lab → Codes & ignored codes, or
    "Ignore code X" on an unmatched row for `LAB_ANALYZER_CONFIG`): parameters no Scribe test uses
    are dropped at intake instead of flooding unmatched; ignoring closes the waiting ones; a
    mapped code cannot be ignored; audited.
  - **No-order reply per model** (`lab_analyzer_models.no_order_reply`, Settings → Lab → Analyzer models): an
    unknown tube gets "no order" (Y) by default or "don't sample" (X); a cancelled tube always
    gets X.
  - **Host codes** widened to the Sysmex symbols (`NEUT#`, `RDW-CV`, `Blasts/Abn_Lympho?`):
    `^[A-Za-z0-9._#%&()?/+*-]{1,30}$`.
  - **Code list** `lab-bridge/codes/sysmex-xn330.csv` (19 CBC/DLC codes pinned by `test_id`
    because the catalogue has two differentials with the same names; WBC ×1000 to /mm³) and
    `sysmex-xn330-ignore.txt`. Test ids read from production read-only on 2026-12-09.
  - **On site:** set the XN-330 host to "ASTM 1381-02/1394-97", TCP with the IPU as client;
    the bridge listens (default 5000; avoid 192.168.28.x, the IPU's internal range). The analyzer
    waits up to 20 s for an order reply, so the bridge's 10 s budget holds.
  - Fixed on the way: rejecting an unmatched result broke the `map_id` check (also affected the
    existing Reject button); import status could report "completed" with no result.
- [ ] **4.6 Pre-rollout:**
  - hardware (FTDI ×3 or a 4-port serial-Ethernet box, cables ≤15 m)
  - Roche pinout + e 411 trace log replayed through the parser
  - ~~Sysmex spec received → driver written~~ (done, 4.6a); Bio-Rad spec → driver
  - all code lists imported (Sysmex: CSV + ignore list ready to load), with the coverage view clean
  - the thermal printer's label stock checked on every analyzer's barcode reader
- [ ] **4.7 Rollout, one machine at a time:**
  1. Sysmex (results only first; it supports host query, so switch after a clean week)
  2. Roche c 311/e 411 in results-only mode, then host query after a clean week
  3. Bio-Rad
  4. a 2–4 week parallel run, with a daily mismatch report run as a `lab-parallel-run.report` repeatable job (also runnable by hand from `server/scripts/`)
  5. NABH/NABL sign-off

**Done when:** all 4 analyzers deliver results that are verified in Scribe, with zero mismatches for a full week.

---

**Setup and rollout guide:** `docs/gini-flow/103-LAB-BRIDGE-SETUP-AND-ROLLOUT.md` — the end-to-end flow, server/Settings/lab PC/analyzer steps, the side-by-side (shadow) parallel run, cutover, rollback and retiring the old way.

## Open items

| Item                                                                                                         | Owner                   | Blocks                          |
| ------------------------------------------------------------------------------------------------------------ | ----------------------- | ------------------------------- |
| Valkey service on Railway + its credentials (`VALKEY_URL`, `QUEUE_PREFIX=gini`)                              | You (Railway admin)     | 1.10 (code is ready)            |
| Go-ahead to run `2027-02-23_lab_sample_labels.sql` on production                                             | You                     | 1.10                            |
| Report → sample type for Gini orders (Settings, or the backfill script)                                      | Lab team / dev          | 1.10                            |
| ~~Confirm the `G#####` case number source~~ (done: `patient_case_no`); real names for sample types F, PP, R  | Lab team                | 1.10                            |
| Thermal printer model + 50×25 mm label stock                                                                 | Procurement             | 1.10 test print, 4.6            |
| LOINC, units, ranges                                                                                         | Lab team                | 3.3                             |
| Full e 411 export, c 311, Bio-Rad code lists (any format; we convert to CSV); lab to confirm the Sysmex list | Ritesh / lab team       | 3.3 / 4.6 (loaded via Settings) |
| ~~Sysmex ASTM spec~~ (received, 4.6a); Bio-Rad L20017702                                                     | Ritesh, via the vendors | 4.6–4.7                         |
| Analyzer software versions; current LIS on the ports?                                                        | Ritesh                  | 4.7                             |
| Lab PC (Windows, within 15 m of the Roche machines, network); Roche pinout + trace log                       | Ritesh / Roche engineer | 3.5, 4.6                        |

## Risks

- **Wrong patient on a tube:** labels print from the order/case shown with name + Health ID; one barcode per tube; seq/rack/position echoed exactly; verify before release.
- **Query timeout:** cache-first lookup with a 5 s live timeout.
- **Duplicates:** idempotency keys at both ends + the `lab_results` unique constraint.
- **QC leaking into patient data:** a separate table, enforced on the server.
- **Valkey down:** Postgres is written first, jobs are re-added by the recovery sweep, and the API keeps working; only background processing pauses.
- **Valkey memory full:** `maxmemory-policy noeviction` (BullMQ requires it) plus job cleanup settings; Railway memory alert at 80%.
- **PHI:** mobile number is off on labels by default; the bridge cache holds no names; retention purge; BitLocker on the lab PC.

---

## Appendix: hosting Valkey on Railway

1. **Add the service:** in the Railway project that holds the API and worker, choose **+ New → Docker Image**, image `valkey/valkey:8-alpine`, and name the service `valkey`. (A Valkey template under **+ New → Template** works too, if you prefer it.)
2. **Add storage:** on the `valkey` service, use **Settings → Volumes → Add volume** with mount path `/data`, so jobs survive a restart.
3. **Set the password and start command:**
   - Variables: `VALKEY_PASSWORD` = a long random string (Railway's **Generate** button)
   - Settings → Deploy → **Custom start command:**
     `sh -c "valkey-server --requirepass $VALKEY_PASSWORD --appendonly yes --dir /data --maxmemory-policy noeviction --port 6379 --bind :: --protected-mode no"`
   - Notes on the flags:
     - `sh -c` makes the shell fill in `$VALKEY_PASSWORD` from the service variable
     - `--bind ::` listens on Railway's IPv6 private network
     - the password still protects it, and **no public port** is added
     - `noeviction` is required by BullMQ; `appendonly yes` keeps queued jobs across restarts
4. **No public networking:** leave **Settings → Networking → Public Networking** off. The API and worker reach it at `valkey.railway.internal:6379`.
5. **Point the API and worker at it:** on **both** services, add the variable
   `VALKEY_URL=redis://default:${{valkey.VALKEY_PASSWORD}}@valkey.railway.internal:6379`
   and `QUEUE_PREFIX=gini`. Railway fills in the reference, so the password is never copied by hand.
6. **Size it:** 512 MB of memory is plenty for job IDs. Set a usage alert in Railway at 80%.
7. **Check it:** after deploy, `/api/health` returns `queue.status: "connected"` and a recent `queue.workerSeenAt` (the worker heartbeat, every 60 s). Once Phase 3 adds it, the dashboard at `/api/admin-queues` loads for an admin.
8. **Local dev:** `docker compose up -d valkey`, with `VALKEY_URL=redis://localhost:6380` in your local `.env`. Never point local dev at the Railway Valkey.

**What to send back once it's up:** confirm the service name is `valkey`. You only need to share the `VALKEY_URL` if you want me to check the connection from a script; the API and worker get it from Railway variable references, so the password doesn't have to leave Railway.
