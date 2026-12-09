# 103 — Lab Bridge: flow, setup and safe rollout

How the analyzers connect to Scribe, everything that has to be set up from start to end (server,
Settings, lab PC, analyzers), and how to run it **alongside the current lab process without
disturbing it**, then switch over machine by machine and retire the old way.

Related: `plan.md` (repo root, the full plan and status), `102-LAB-SAMPLE-LABEL-PLAN.md` (labels),
`lab-bridge/README.md` (protocol library and simulator), `lab-bridge/codes/` (code lists).

---

## 1. Status at a glance (2026-12-09)

| Part                                                                                   | Status                                                   |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Sample labels (print at Start collection, reprint with reason)                         | Built, tested on the test DB                             |
| ASTM protocol library, cobas + Sysmex drivers, simulators                              | Built, 71 unit tests                                     |
| Scribe bridge API, queue jobs, review + QC screen, monitoring alerts                   | Built, e2e LB01–LB07                                     |
| Settings → Lab (labels, sample types, bridges, models, analyzers, codes, ignored)      | Built                                                    |
| Production: migrations `2027-02-23_lab_sample_labels.sql`, `2027-02-25_lab_bridge.sql` | Run                                                      |
| Production: migration `2027-02-27_lab_test_sample_types.sql` (tests → tube, tube hex)  | **Not run** — needs go-ahead                             |
| Production: cobas e 411 codes                                                          | Imported (34 links, 27 host codes)                       |
| Production: Valkey                                                                     | `VALKEY_URL` set                                         |
| **Lab PC program** (opens COM/TCP ports, offline outbox, Windows service)              | **Not built** (~1.5 weeks)                               |
| **Shadow mode + daily mismatch report** for the parallel run (section 9)               | **Not built** (~2 days) — needed before the parallel run |
| Bio-Rad D-10 driver                                                                    | Not built — spec received, decisions pending             |
| cobas c 311 code list                                                                  | From the analyzer photos; CSV not yet made               |

Steps below marked **(when built)** describe the planned behaviour of parts that do not exist yet.

---

## 2. The flow, end to end

```
 Doctor/reception orders tests
          │
          ▼
 Lab collection room ── Start collection ──► label printed: barcode G22737-W (case no + sample type)
          │                                         one barcode per tube, ≤ 13 characters
          ▼
 Tube goes to the processing room, loaded on the analyzer
          │
          ▼
 Analyzer scans barcode ─(ASTM over serial/TCP)─► LAB PC: Lab Bridge program
                                                     │  HTTPS, x-bridge-key
                                                     ▼
                                    Scribe API  GET /api/lab-bridge/orders/G22737-W
                                    "which tests, in this analyzer's codes?"  → 820, 21
          ◄───────────── order reply (only in Host query mode) ───────────────┘
          │
 Analyzer runs, sends results ──► LAB PC ──► Scribe API  POST /api/lab-bridge/results
                                                     │ saved first in Postgres (raw, idempotent)
                                                     ▼
                                    Valkey queue → worker: code → Scribe test, range, critical flag
                                                     │
                                                     ▼
                                    Lab station → 🧪 Analyzer results (lab admin reviews)
                                       Verify ──► patient's lab record   Reject ──► kept with reason
                                                     │
                                                     ▼
                                    Order marked complete only when every ordered test has a result
```

Key points:

- **The barcode is the link.** Everything after the scan uses the tube barcode. A wrong label
  is a wrong patient, so labels print from the order screen that shows name + Health ID.
- **The analyzer never talks to the internet.** Only the lab PC does, outbound HTTPS only.
- **Nothing reaches a patient record without a person.** Only `lab_admin` / admin can verify.
- **Patient names never leave Scribe.** The lab PC and the queue only see barcodes and IDs.
- Two kinds of conversation with an analyzer:
  - **Results only**: the analyzer just sends results. Tests are chosen on the analyzer as
    today. Safest; used first on every machine.
  - **Host query**: the analyzer asks Scribe what to run on each tube. Used only after a
    clean week of results-only on that machine.

### The protocol in one paragraph

All four analyzers speak **ASTM** (also called LIS1-A / LIS2-A). The lower layer (E1381) moves a
message safely: `ENQ` (may I send) → `ACK` → frames `STX n text ETX checksum CR LF`, each one
acknowledged, max 240 characters per frame, 6 retries on a bad checksum, then `EOT`. If both
sides start at once, the analyzer wins. The upper layer (E1394) is the content: lines (records)
`H` header, `P` patient (we send none), `O` order/tube, `R` result, `Q` query, `C` comment, `L`
end, fields split by `|`, parts by `^`, repeats by `\`. Each vendor bends the content a bit; that
is all in one **driver** file per vendor (`lab-bridge/src/drivers/`).

|            | cobas e 411 / c 311    | Sysmex XN-330                              | Bio-Rad D-10       |
| ---------- | ---------------------- | ------------------------------------------ | ------------------ |
| Cable      | RS-232 serial          | LAN (TCP); analyzer connects to the lab PC | RS-232, null-modem |
| Host query | Yes                    | Yes                                        | No (results only)  |
| Codes      | Numbers (`820`, `690`) | Names (`WBC`, `NEUT#`)                     | Peak names (`A1c`) |
| Driver     | Built                  | Built                                      | Not built          |

---

## 3. Rules that keep the existing system safe

1. **Additive only.** The two migrations create new tables and add new columns with defaults.
   The only changes to existing tables: a nullable `case_no` column on `giniflow_lab_orders`
   and a wider allowed list on `lab_catalog_audit.entity`. No existing data is changed.
2. **The current process stays the official one** until sign-off for that machine (section 10).
   The lab keeps entering / releasing results exactly as today during the parallel run.
3. **One machine at a time**, each with its own on/off switch (analyzer mode in Settings).
4. **Every layer has an off switch** (section 12): analyzer mode Off, bridge key revoke,
   stop the lab PC service, unplug the cable.
5. **Don't take a port another system needs** (section 8, step 1).
6. **Results only first**, host query later, per machine.
7. **No PHI** on the lab PC beyond barcodes; BitLocker on its disk.

---

## 4. Who does what

| Role                             | Responsibilities                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| You (Railway / production owner) | Go-ahead for migrations, Valkey, deploy                                            |
| Dev                              | Build the lab PC program, shadow mode, D-10 driver, code CSVs; install with Ritesh |
| Ritesh / vendor engineers        | Lab PC hardware, cables, analyzer host settings, Roche pinout                      |
| Lab admin                        | Settings → Lab data, code list checks, daily review during the parallel run        |
| Lab team                         | Confirm sample types, code lists, units, D-10 decisions                            |

---

## 5. Stage 1 — Server side (production)

No visible change for anyone until Stage 2; safe to do any time.

1. **Valkey on Railway** (steps in `plan.md` → Appendix): private network only, no public
   port, `maxmemory-policy noeviction`, memory alert at 80%.
2. Set on **both** the API and worker services: `VALKEY_URL=<private URL>`, `QUEUE_PREFIX=gini`.
3. **Backup**: take a Supabase backup / confirm point-in-time recovery before migrating.
4. Check the DB is calm: no long queries in `pg_stat_activity`, project healthy.
5. Run the migrations from `server/`, in order:
   ```bash
   node migrations/_runOne.mjs migrations/2027-02-23_lab_sample_labels.sql
   node migrations/_runOne.mjs migrations/2027-02-25_lab_bridge.sql
   ```
6. Deploy the API and worker (same commit).
7. Smoke checks:
   - Settings → **Lab** tab opens for admin; side list shows all eight sections.
   - Lab station → 🧪 Analyzer results opens for lab_admin ("No analyzer results are waiting").
   - Worker log shows the lab queue workers started; no Valkey errors.
8. **Rollback:** redeploy the previous commit. The new tables can stay (nothing reads them).

---

## 6. Stage 2 — Settings in Scribe (admin or lab admin)

All in **Settings → Lab**. Every change is audited.

| Step | Section               | What to do                                                                                                                                                                                                           |
| ---- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Sample types          | Check the list and barcode letters (W, S, U, GG…); give F, PP, R their real names                                                                                                                                    |
| 2    | Reports → sample type | Give every orderable report its tube type (search "without a sample type")                                                                                                                                           |
| 3    | Label layout          | 50 × 25 mm, fields as on `labdoc/label.pdf`; mobile stays off; use **Show preview**                                                                                                                                  |
| 4    | Analyzer models       | Check the 4 seeded models. Sysmex: "When Scribe has no order" (default: no order)                                                                                                                                    |
| 5    | Bridges (lab PCs)     | **+ Add bridge** "Lab PC 1" → **Issue key**. Shown once: copy it for the lab PC install, keep it in a password manager, never in chat/email                                                                          |
| 6    | Analyzers             | **+ Add analyzer** per machine: model, bridge, COM port or TCP port, baud/bits/parity/stop, mode **Off** for now                                                                                                     |
| 7    | Codes & ignored codes | Import per model (preview first, then Import): `cobas-e411.csv` (loaded), `sysmex-xn330.csv` + paste `sysmex-xn330-ignore.txt` into Ignored codes, c 311 and D-10 lists when ready. **Lab confirms each list first** |
| 8    | Code coverage         | Should show no ordered test without a code on its analyzer                                                                                                                                                           |

Analyzer settings to enter (match what is set on the machine):

| Analyzer      | Transport  | Port                       | Line                          |
| ------------- | ---------- | -------------------------- | ----------------------------- |
| cobas c 311   | serial     | COM? (from Device Manager) | 9600, 8, N, 1                 |
| cobas e 411   | serial     | COM?                       | 9600, 8, N, 1                 |
| Sysmex XN-330 | tcp-server | 5000                       | —                             |
| Bio-Rad D-10  | serial     | COM?                       | as set on the D-10 LIS screen |

---

## 7. Stage 3 — Sample labels (optional, independent of the analyzers)

Labels can go live before any analyzer, and give value on their own.

1. Load 50 × 25 mm stock on the thermal printer; install its driver on the collection PCs; set
   the browser's print to that printer, 100 % scale, no margins/headers.
2. Test print from Settings → Lab → Label layout → Show preview.
3. **Scan a printed label on every analyzer's reader** (and a hand scanner). If one fails, change
   the size/font in Label layout, not code.
4. Go live: "Start collection" opens the label dialog; **Print labels** is on every card for reprints
   (reason required, logged).
5. Not disturbing the current way: the barcode format `G22737-W` is the same style as today's
   HealthRay label. During the trial the lab can keep using today's labels and simply close the
   dialog. (Optional small change if wanted: an on/off setting for opening the dialog at Start
   collection.)

---

## 8. Stage 4 — The lab PC and the analyzers

### Step 1 — Check the analyzer ports first (decides how we avoid impact)

For each analyzer, Ritesh checks: **is anything connected to its host/LIS port today?**

| Answer                                                                | What we do                                                                                                                                                 | Impact on current system                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Port is free (most likely: results are typed by hand today)           | Plug the lab PC in                                                                                                                                         | None                                                |
| Port used, analyzer has a second host port (e.g. Sysmex LAN + serial) | Use the free one                                                                                                                                           | None                                                |
| Port used, only one port                                              | Either a **listen-only serial tap** (needs a small bridge feature, ~2 days) or a planned cutover for that machine with "re-plug the old cable" as rollback | None with the tap; a short planned switch otherwise |

Write the answer per machine into the open-items table in `plan.md` before buying cables.

### Step 2 — Hardware

- Windows 10/11 64-bit desktop, 4 GB RAM, SSD, on a UPS; within **15 m** cable length of the
  serial analyzers.
- **FTDI** USB-serial adapters (one per serial analyzer: c 311, e 411, D-10) or one 4-port
  serial-to-Ethernet box. Label each adapter with the analyzer name.
- Cables: Roche cable per the Roche engineer's pinout; D-10 **null-modem** DB9 (pins 2↔3
  crossed, 5 ground); LAN cable for the Sysmex to the same switch as the PC.

### Step 3 — Windows preparation

1. Separate local user for the bridge; no browsing or email on this PC.
2. **BitLocker** on; Windows Update active hours set to lab hours (no restarts while running);
   power plan: never sleep, USB selective suspend **off**.
3. Install the FTDI driver; Device Manager → Ports: note the COM number of each adapter and
   enter it in Settings → Lab → Analyzers.
4. Fixed IP for the PC (outside `192.168.28.x`, which the Sysmex uses internally).
5. Windows Firewall: allow **inbound TCP 5000 only from the Sysmex's IP**. Outbound HTTPS (443)
   to the Scribe URL must be open. Nothing is opened from the internet to this PC.
6. Set the time to sync automatically (result times come from the analyzers, logs from the PC).

### Step 4 — Install the Lab Bridge program **(when built)**

1. Install **Node.js 20 LTS** (or use the single `.exe` build if we ship one).
2. Copy the release folder to `C:\GiniLabBridge` (only this folder; nothing else from the repo).
3. Create `C:\GiniLabBridge\config.json` with only two values:
   ```json
   { "scribeUrl": "https://<scribe-domain>", "bridgeKey": "<key from Settings → Lab → Bridges>" }
   ```
   Restrict the file to the bridge user (it holds the key). Everything else (which analyzers,
   ports, modes, codes) comes from Scribe and is re-read every 1–2 minutes.
4. `gini-lab-bridge check` — confirms it can reach Scribe, the key is valid, and each COM port
   in Settings can be opened.
5. Install as a Windows service with NSSM (starts on boot, restarts on crash):
   ```bat
   nssm install GiniLabBridge "C:\Program Files\nodejs\node.exe" "C:\GiniLabBridge\src\bridge\main.js"
   nssm set GiniLabBridge AppDirectory C:\GiniLabBridge
   nssm set GiniLabBridge ObjectName .\ginibridge <password>
   nssm start GiniLabBridge
   ```
6. In Scribe → 🧪 Analyzer results, the status strip shows the bridge **online**.

What it keeps on the PC: an outbox of unsent results (so nothing is lost when the internet drops),
a cache of tube → test codes for fast replies (no names), rotating logs in
`C:\GiniLabBridge\logs`, all purged after the retention period.

### Step 5 — Analyzer host settings (vendor engineer / Ritesh)

| Analyzer            | Set on the machine                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| cobas c 311 / e 411 | Host communication ON, ASTM ("cobas type"), 9600 8N1; **no order query yet** (results only)                                                                               |
| Sysmex XN-330       | Host protocol **ASTM 1381-02/1394-97**, TCP, host = lab PC IP, port 5000; results only first                                                                              |
| Bio-Rad D-10        | Service software (`D-10setup`) → LIS: baud/bits/parity as in Settings; Export activated YES, send after each injection; check DATA screen: HbA1c unit **%** (or tell dev) |

Also record each machine's software version and the D-10 control/calibrator sample IDs.

### Step 6 — First connection, per analyzer

1. Settings → Lab → Analyzers: set the machine to **Results only**.
2. Status strip shows it **Connected**.
3. Run one QC sample → appears under 🧪 Analyzer results → **QC**, not in patient results.
4. Run one patient sample with a Scribe label → appears for review with the right patient,
   tests and values (compare with the analyzer screen/printout).
5. If anything looks wrong: set the mode back to **Off** (instant, no restart).

---

## 9. Stage 5 — Parallel run (2–4 weeks per machine)

Goal: prove the analyzer → Scribe values are identical to what the lab releases today, without
the new path touching patient records.

**Needs (to be built, ~2 days):**

- An analyzer mode **Shadow**: results are received, matched and stored, shown in a read-only
  comparison view, but cannot be verified and raise no "waiting for review" alerts.
- A **daily mismatch report** (`lab-parallel-run.report` job, also runnable from
  `server/scripts/`): for each shadow result, the value the lab released the normal way for the
  same tube/test, and any difference (value, unit, flag, missing on either side).

Daily routine during the parallel run:

1. Lab works exactly as today (current entry/release is still the official result).
2. Lab admin opens the mismatch report each morning; every mismatch gets a cause (code map,
   unit/factor, label, rerun, typing error on the old side).
3. Fixes go into Settings (codes, factors, ignored codes) — not code.
4. Exit criteria per machine: **7 consecutive days with zero unexplained mismatches**, all
   ordered tests covered, QC arriving correctly.

---

## 10. Stage 6 — Cutover, one machine at a time

Order: **Sysmex → cobas c 311 / e 411 → Bio-Rad D-10**.

1. Lab head signs off the parallel run for that machine (NABH/NABL records kept: mismatch
   reports, code lists, sign-off).
2. Settings → Lab → Analyzers: mode **Results only** (verify enabled).
3. From that day the lab admin **verifies in 🧪 Analyzer results** instead of typing those tests.
   Tests the machine doesn't run are still typed as today; the order completes when all are in.
4. After a clean week: switch cobas / Sysmex to **Host query** (on the analyzer and in Settings)
   so the machine runs exactly the ordered tests.
5. Keep the old way available (but unused) for **2 weeks** as fallback.

---

## 11. Stage 7 — Removing the old way (after all machines are stable)

Only after every machine has run on Scribe for at least 2 weeks without fallback:

1. Remove analyzer-run tests from manual entry routines (SOP update, staff briefed).
2. Disconnect / decommission any old LIS link that was kept as fallback; record it.
3. Remove temporary parallel-run pieces: Shadow mode can stay for the next new analyzer; stop the
   daily mismatch job.
4. Update this doc and `plan.md` status; archive the parallel-run reports.

---

## 12. Rollback — from smallest to largest

| Problem                             | Do this                                                                         | Effect                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| One analyzer misbehaving            | Settings → Lab → Analyzers → mode **Off**                                       | That machine stops sending/receiving within 1–2 min; others unaffected; lab types results as before |
| Wrong code mapping                  | Retire / fix the code in Codes & ignored codes; reject affected pending results | Past results keep their original mapping                                                            |
| Lab PC compromised or lost          | Settings → Lab → Bridges → **Revoke key**                                       | Bridge locked out immediately                                                                       |
| Lab PC program faulty               | Stop the `GiniLabBridge` service                                                | All machines back to the current manual way                                                         |
| Analyzer must go back to an old LIS | Re-plug the old cable / restore its host settings                               | As before the project                                                                               |
| Server-side problem                 | Redeploy previous commit                                                        | New tables stay unused                                                                              |

Verified results already on a patient record are not removed by any of these; correct them the
normal way if needed (the analyzer evidence stays in `lab_analyzer_results` / `lab_bridge_intake`).

---

## 13. Day to day

| Who                      | What                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| Collection (`lab`)       | Start collection → print labels → stick on tubes → send                                    |
| Processing (`lab_admin`) | 🧪 Analyzer results: verify / reject; check **Could not match**; check QC tab each morning |
| Admin / lab admin        | Settings → Lab: new codes, ignored codes, analyzers; act on bell alerts                    |

Alerts (bell): bridge silent > 5 min, results that could not be sent, results waiting > 30 min.

| Symptom                               | Likely cause                                         | Check                                                                                            |
| ------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Bridge "offline"                      | PC off / service stopped / internet down             | PC on? `services.msc` → GiniLabBridge running? Results wait in the outbox and are sent when back |
| Analyzer "Disconnected"               | Cable, COM number changed, analyzer host setting off | Device Manager COM number vs Settings; cable seated                                              |
| Results in "Could not match"          | Code not mapped, or barcode not a Scribe tube        | Add code (or Ignore it if no test uses it), then **Try matching again**                          |
| "Analyzer could not read the barcode" | Label print/position                                 | Relabel / reprint, rerun                                                                         |
| Value can't be verified               | Analyzer error flag or no value (`----`)             | Rerun or reject with reason                                                                      |

---

## 14. Still to build before go-live

| Item                                                                                          | Estimate    | Blocks                 |
| --------------------------------------------------------------------------------------------- | ----------- | ---------------------- |
| Lab PC program (serial + TCP, outbox, cache, config reload, Windows service, `check` command) | ~1.5 weeks  | Stage 4                |
| Shadow mode + daily mismatch report                                                           | ~2 days     | Stage 5                |
| Listen-only serial tap mode (only if a port is already in use)                                | ~2 days     | Stage 4, that machine  |
| Bio-Rad D-10 driver (variant window, controls, unit)                                          | ~1–1.5 days | D-10                   |
| cobas c 311 code CSV + H/I/L serum-index warnings                                             | ~0.5 day    | c 311                  |
| Optional: on/off for the label dialog at Start collection                                     | ~0.5 day    | Stage 3 (nice to have) |
