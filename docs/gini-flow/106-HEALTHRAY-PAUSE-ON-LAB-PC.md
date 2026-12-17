# 106 — Pausing HealthRay on the lab PC to test Gini Lab Bridge

How to stop HealthRay's analyzer program for one machine for a short time, let Gini Lab Bridge use
that machine's COM port, and give the port back afterwards. Related: `105-LAB-BRIDGE-LISTEN-ONLY.md`
(the bridge app) and `103-LAB-BRIDGE-SETUP-AND-ROLLOUT.md` (the full rollout).

## What runs on the lab PC today

HealthRay does not read the analyzers itself. Small Windows services on the lab PC do it:

| Windows service          | Job                                        | COM port |
| ------------------------ | ------------------------------------------ | -------- |
| `1_cobas_c_311`          | Talks to the cobas c 311                   | COM4     |
| `2_cobas_e_411`          | Talks to the cobas e 411                   | COM3     |
| `3_register_patient_api` | Receives orders from HealthRay (port 5000) | —        |
| `5_db`                   | Saves results to MySQL for HealthRay       | —        |
| `6_cleanup`              | Deletes old data                           | —        |

Only one program can hold a COM port. To let Gini use the c 311, stop **only** `1_cobas_c_311`.
The e 411 and the rest of HealthRay keep working.

```
Normal:          c 311 ──COM4──► 1_cobas_c_311 (HealthRay)
During a test:   c 311 ──COM4──► Gini Lab Bridge ──► Scribe     (1_cobas_c_311 stopped)
After the test:  c 311 ──COM4──► 1_cobas_c_311 (HealthRay)     (Gini let go of COM4)
```

For the e 411, use the same steps with `2_cobas_e_411` and COM3.

## Before you start

- Pick a quiet time. The c 311 must not be running samples. Tell the lab staff.
- Do not send c 311 orders from HealthRay during the pause. They may fail and need sending again.
- Results the analyzer finishes during the pause do not reach HealthRay. Re-send them from the
  analyzer afterwards if HealthRay needs them.
- Note how the service starts today, to put it back the same way:
  ```powershell
  Get-Service 1_cobas_c_311 | Select-Object Name, Status, StartType
  ```
- In Scribe → Settings → Lab → Analyzers, the c 311 has **Port COM4**, 9600 / 8 / None / 1, Mode
  **Off**. In the Gini Lab Bridge window, **Connection → Test connection** works.

Every command below runs in PowerShell as administrator: right-click PowerShell in the Start menu
→ **Run as administrator**.

## Option A — Timed pause (recommended)

HealthRay starts again by itself after the number of minutes you set. Change `30` as needed.

```powershell
& {
  $minutes = 30
  try {
    Stop-Service 1_cobas_c_311 -ErrorAction Stop
    Write-Host "Stopped. HealthRay c 311 starts again in $minutes minutes."
    Start-Sleep -Seconds ($minutes * 60)
  } finally {
    Start-Service 1_cobas_c_311
    Get-Service 1_cobas_c_311
  }
}
```

- Keep this window open. If you close it, HealthRay does **not** start again by itself.
- To finish early, press **Ctrl + C**. HealthRay starts again.
- Free COM4 in Gini (step 2 of "Ending the pause") **before** the time runs out, or HealthRay
  cannot open COM4.

## Option B — Manual pause

Stop:

```powershell
Stop-Service 1_cobas_c_311
```

Start again (free COM4 in Gini first):

```powershell
Start-Service 1_cobas_c_311
```

The same can be done from **Win + R → `services.msc`** → right-click `1_cobas_c_311` → Stop / Start.

## During the pause: use the c 311 from Gini

1. Gini Lab Bridge window → **Ports**: tick **COM4**.
2. **Mode**: choose **Full**, tick the confirmation and type `FULL`.
3. Press **Save and start**.
4. Scribe → Settings → Lab → Analyzers: set the c 311 to **Results only**.
5. Gini **Overview** shows the c 311 open on COM4.
6. Run one QC: it appears in Scribe → Lab station → 🧪 Analyzer results → **QC**.
7. Run one patient sample with a Scribe-printed label: it appears under **Waiting for review** with
   the right patient. Compare the values with the c 311 screen.

## Ending the pause: give COM4 back to HealthRay

1. Scribe → Settings → Lab → Analyzers: set the c 311 to **Off**.
2. Gini Lab Bridge window → **Ports**: untick **COM4** → **Save and start**.
   Closing the Gini window does **not** free COM4: the bridge keeps running in the background.
   If the window does not respond, run `Stop-ScheduledTask GiniLabBridge`.
3. Start HealthRay's c 311 program (or let the timer in Option A do it):
   ```powershell
   Start-Service 1_cobas_c_311
   ```
4. Check it has COM4 again:
   ```powershell
   Get-Service 1_cobas_c_311
   Select-String "C:\ASTM\root\log_file\logging_for_c_311_info.log" -Pattern "Connection established" | Select-Object -Last 1
   ```
   You should see **Running**, and a COM4 "Connection established" line with today's date and the
   current time.
5. Run one QC on the c 311 and confirm the result reaches HealthRay.
6. Re-send from the analyzer any c 311 results made during the pause that HealthRay needs.

## If HealthRay does not reconnect

No new "Connection established" line means Gini is probably still holding COM4.

1. Press **Stop** in the Gini Lab Bridge window, or run:
   ```powershell
   Stop-ScheduledTask GiniLabBridge
   ```
2. Restart HealthRay's c 311 program:
   ```powershell
   Restart-Service 1_cobas_c_311
   ```
3. Check again with step 4 above.

## Switching permanently to Scribe

For a permanent move, stop **and disable** the service. Otherwise a PC restart starts HealthRay
again and it fights Gini for COM4.

```powershell
Stop-Service 1_cobas_c_311
Set-Service 1_cobas_c_311 -StartupType Disabled
```

To undo, set it back to the StartType you noted before starting, then start it:

```powershell
Set-Service 1_cobas_c_311 -StartupType Automatic
Start-Service 1_cobas_c_311
```

## Quick reference

| Want                         | Command / action                                              |
| ---------------------------- | ------------------------------------------------------------- |
| See the service state        | `Get-Service 1_cobas_c_311`                                   |
| Stop HealthRay c 311         | `Stop-Service 1_cobas_c_311`                                  |
| Start HealthRay c 311        | `Start-Service 1_cobas_c_311`                                 |
| Free COM4 in Gini            | Ports → untick COM4 → Save and start                          |
| Stop Gini completely         | **Stop** in the window, or `Stop-ScheduledTask GiniLabBridge` |
| Turn the c 311 off in Scribe | Settings → Lab → Analyzers → Mode **Off**                     |
| e 411 instead of c 311       | Same steps with `2_cobas_e_411` and COM3                      |
