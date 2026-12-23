# 105 — Lab Bridge beside HealthRay: listen-only setup

How to read results straight from the analyzers on the lab PC that already runs HealthRay's
program, without changing anything HealthRay uses. Replaces the "Shadow mode" and "listen-only
tap" items of `103-LAB-BRIDGE-SETUP-AND-ROLLOUT.md`.

## How it works

```
Analyzer TX ──┬──► HealthRay's cable and COM port (unchanged, the only one that replies)
              └──► tap: receive + ground only ──► new USB-serial adapter ──► Gini bridge ──► Scribe
```

- A COM port can be opened by one program only, so each analyzer needs its **own tap cable and its
  own new adapter**. Never enter HealthRay's COM port in Scribe or tick it in the app.
- In **Listen only (testing)** the bridge has no code path that sends, and the tap's transmit wire
  is not connected.
- The bridge opens only the COM ports ticked in its window, whatever Settings says.
- Values are stored as **observed**: view only, never verifiable, even after the machine goes live.
- A listener cannot ask for a resend. A missed frame drops that message; the status strip shows
  the count. HealthRay still has the result.
- The patient and test list still come from the HealthRay case sync. Only the values come directly
  from the machine. A result that arrives before its case shows **Not matched**; press
  **Try matching again** once the case has synced.

## The app's two modes

The mode is chosen in the app on the lab PC and wins over Scribe.

| Mode in the app         | What it does                                                                           | When                            |
| ----------------------- | -------------------------------------------------------------------------------------- | ------------------------------- |
| **Read only** (default) | Only listens, even if Scribe says Results only or Host query. Values are view only     | While HealthRay is running      |
| **Full**                | Each analyzer follows its mode in Scribe, so it replies in Results only and Host query | Only after HealthRay is removed |

Turning on Full needs a tick that HealthRay is disconnected and the word FULL typed in.

## Changing things without a new build

Everything is prefilled. Press **Save and start** after a change.

| Page in the app | What it is for                                                                                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview**    | What the bridge is doing now: mode, Scribe, results waiting or refused, each analyzer                                                                                                        |
| **Connection**  | Scribe address and bridge key, **Test connection**                                                                                                                                           |
| **Ports**       | The ports the app may open                                                                                                                                                                   |
| **Mode**        | Read only or Full                                                                                                                                                                            |
| **Machines**    | Port, speed, data bits, parity, stop bits and network address of each analyzer. Filled in from Scribe; a changed value is marked and used on this PC only. **Use Scribe's values** undoes it |
| **Settings**    | Waiting and retry times, DTR and RTS lines, ASTM times, log size and how long refused results are kept. **Reset all to defaults** undoes it                                                  |
| **Help**        | Setup steps, going live, common problems and **Open log**                                                                                                                                    |

The **i** icon beside an option explains what it is for. The setting texts live in
`lab-bridge/src/bridge/settings.js`.

Analyzers, their modes, test codes and ignored codes are changed in Scribe → Settings → Lab. A new
build is needed only for an analyzer model that has no driver yet, or for a fix.

These are fixed on purpose: Read only never replies and keeps DTR and RTS off, only ticked ports
are opened, and the Scribe address must be https.

## Before installing

1. Migration `2027-03-05_lab_bridge_listen.sql` run on production (done 2026-12-15), then API and
   worker deployed.
2. Installer built on a clean machine with Docker: `node lab-bridge/scripts/package-windows.mjs` →
   `lab-bridge/dist/GiniLabBridge-Setup-<version>.exe`. It needs no npm packages.
3. Per analyzer: one receive-only RS-232 tap cable and one USB-serial adapter. The vendor engineer
   confirms the analyzer's transmit pin (D-SUB 9 pin 3 on the Sysmex and the D-10; Roche to confirm
   for the cobas machines) and that two receivers on it are acceptable.

## On the lab PC

1. Device Manager → Ports: write down HealthRay's COM ports.
2. In a quiet period plug in the new adapter **with no analyzer attached**. Note its COM number.
   Check HealthRay still receives. Do not update the driver of HealthRay's adapter.
3. Scribe → Settings → Lab → Bridges: add a **new** bridge and issue its key. Analyzers: add the
   machine on its **new** COM port, same speed and parity as the machine, mode **Off**.
4. Run `GiniLabBridge-Setup-<version>.exe` as administrator. Windows may say the publisher is
   unknown because the file is not signed: More info → Run anyway. It installs to
   `C:\Program Files\GiniLabBridge` and adds one startup task, `GiniLabBridge`. Nothing opens a
   port yet.
5. In the **Gini Lab Bridge** window: paste the Scribe address and the key, press
   **Test connection**, tick **only the new COM ports**, leave **Read only** selected and press
   **Save and start**. The window can be closed; the bridge keeps running and starts with Windows.
6. With the vendor engineer, **analyzer powered off**, fit the tap for **one** machine. Power on and
   confirm **HealthRay receives a result** before going further. If not, power off and remove the tap.
7. Settings → Lab → Analyzers: set that machine to **Listen only (testing)**.
8. Run one QC and one patient sample. Lab station → Analyzer results → **QC** and **Testing**.
9. Repeat for the next machine: e 411 → c 311 → Sysmex (codes confirmed first) → D-10.

To update, run the newer setup file. Settings, unsent results and the running state are kept.

## D-10

The driver reads peak areas. Before switching it on the lab must confirm the control sample IDs
(the D-10 does not mark QC, so controls would arrive as "Not matched") and the HbA1c unit
(% or mmol/mol), and the codes must be added (`A1c`, …).

## Stopping it

| Want            | Do                                                                   |
| --------------- | -------------------------------------------------------------------- |
| One machine off | Settings → Lab → Analyzers → mode **Off** (takes up to a minute)     |
| Everything off  | **Stop** in the Gini Lab Bridge window. It stays off after a restart |
| Remove it       | Windows Settings → Apps → Gini Lab Bridge → Uninstall                |
| Remove a tap    | Power the analyzer off first                                         |

None of these touches HealthRay.

## When HealthRay is switched off

1. Stop HealthRay's program for every analyzer on this PC.
2. Per machine, analyzer powered off: replace the tap with a normal two-way cable.
3. Gini Lab Bridge window: choose **Full**, confirm, **Save and start**.
4. Settings → Lab → Analyzers: change each machine from Listen only to **Results only**, one at a time.

A tap cable cannot be used in Full mode because it cannot reply.

## Troubleshooting

| Log or status                                              | Meaning                                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| `COMx is not ticked in the Gini Lab Bridge app`            | Settings names a port that is not ticked on the lab PC                   |
| `did not open: Access … denied`                            | Another program holds that port. Stop and check it is not HealthRay's    |
| `unreadable bytes` (COM port)                              | Wrong speed, parity or data bits                                         |
| `unreadable bytes` (network)                               | The host format on the machine is not ASTM                               |
| `frame N arrived, M expected`                              | The tap missed a frame; check the cable                                  |
| `The item referred to by this shortcut cannot be accessed` | Version 0.4.0 only. Run the newest setup file over it; settings are kept |
| Nothing heard, HealthRay receives                          | Tap is on the wrong pin                                                  |
