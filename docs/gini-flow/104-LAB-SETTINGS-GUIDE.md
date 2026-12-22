# Settings → Lab: guide for the lab admin

Everything about **tube labels** and **analyzers** is set up here, by you, without asking IT.
Open **Settings → Lab**. The list on the left has three groups; click an item to open it.

```
SAMPLE LABELS             ANALYZERS                 ANALYZER CODES
  Label layout              Analyzers                 Codes & ignored codes
  Sample types              Bridges (lab PCs)         Code coverage
  Reports → sample type     Analyzer models
  Tests → sample type
```

**Who can use it:** admin and lab admin. Other staff don't see this tab.
**Every change is recorded** (who, when, before and after).
**Nothing is ever deleted** — things are turned off or retired, so old results always keep their
history.

---

## How the pieces fit together

```
Report (e.g. Lipid Profile) ──needs──► Sample type (Serum, letter S) ──► label  G22737-S
                                                                            │
Bridge (the lab PC) ◄── cable ── Analyzer (our cobas e 411) ◄── tube scanned┘
                                      │ is a
                                      ▼
                               Analyzer model (Roche cobas e 411) ──► its Codes
                                                                       820 → TSH
```

- A **sample type** decides which tube a test goes in and the letter at the end of the barcode.
- A **bridge** is the lab PC that the analyzers are cabled to.
- An **analyzer** is one physical machine in our lab.
- An **analyzer model** is the kind of machine (two machines of the same kind share one model).
- **Codes** belong to the model: what number/name the machine uses for each Scribe test.

---

# Sample labels

## 1. Label layout

**What it is for:** what is printed on each tube sticker and how big it is.

| Setting                              | What it means                                                                                             | Normal value                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Width / Height (mm)                  | Size of the sticker roll in the printer                                                                   | 50 × 25                                                                         |
| Font size                            | Text size; long text shrinks to fit                                                                       | as in the preview                                                               |
| Longest barcode                      | Most characters the analyzers can read                                                                    | 13 (the cobas c 311 limit)                                                      |
| Case number prefix for Scribe orders | Letter(s) before the case number for tests ordered in Scribe. HealthRay cases keep their own **G** number | 1–3 capital letters, **not G**                                                  |
| Fields to print                      | Tick what appears on the sticker                                                                          | Barcode, Case number, Patient name, Age, Sex, Collection date-time, Sample type |

Fields you can choose: Barcode, Case number, "Case No:" prefix, Patient name, Age, Sex, Mobile
number, Collection date-time, Barcode print date, Referral doctor, Consultant, UHID, Health ID,
Token no, Sample type, Investigations on this tube, All investigations.

**How to manage:**

1. Change the settings → **Show preview** (uses a made-up patient) → **Save**.
2. Print one sticker and **scan it on every analyzer** before using a new size or font.
3. Keep **Mobile number off** unless there is a real need (patient privacy).
4. If someone else saved at the same time you'll be asked to reload — your change is not lost
   silently.

## 2. Sample types

**What it is for:** the kinds of tube the lab uses. Each has a **barcode letter** added after the
case number: `G22737-W` = whole blood, `G22737-S` = serum.

| Column   | Meaning                                                                                      |
| -------- | -------------------------------------------------------------------------------------------- |
| Sample   | Name staff see, e.g. "Whole Blood EDTA"                                                      |
| Suffix   | Letter(s) on the barcode (1–6 capital letters/digits). **Must be unique**                    |
| Tube     | Tube colour name and its colour code (e.g. Lavender top, `#7B3FA0`), shown as a coloured dot |
| Stickers | How many stickers print by default for this tube type                                        |
| Reports  | How many reports use this tube                                                               |
| Status   | On / Off                                                                                     |

**How to manage:**

- **Add sample type** (bottom of the page): name, suffix, tube colour, **tube colour code**,
  stickers per tube. For the colour code, click the colour box to pick it, or type the hex code
  (`#` and 6 letters/digits, e.g. `#7B3FA0`). The coloured dot then shows next to that tube in
  Sample types, in the Reports/Tests → sample type grids and in the **Print sample labels** dialog,
  so staff grab the right tube. Labels themselves still print in black on the thermal printer.
- **Edit**: change name, colour, colour code or stickers. Avoid changing the **suffix** of a type in use —
  tubes already labelled keep the old barcode.
- **Turn off** a type you no longer use. It disappears from new labels; old labels are untouched.
- Current list to finish: **F, PP and R** still need their real names.

## 3. Reports → sample type

**What it is for:** tells Scribe which tube each report needs, so the right labels print. A
Lipid Profile and a TSH both on **Serum** = one serum tube, one barcode.

**How to manage:**

1. Search the report by name.
2. Tick the sample type it needs.
3. Reports showing **"No sample type"** will ask the collection staff to choose a tube every
   time — fix these first.

Tip: when a new test is added to the test catalogue, set its sample type in **Tests → sample
type** the same day.

## 3a. Tests → sample type

**What it is for:** the same as Reports → sample type, but for each test that can be ordered
(the list in Settings → Test catalogue). Most orderable tests — e.g. ALDOSTERONE, UACR, LDL —
are not linked to any report, so only this screen can tell Scribe their tube.

**How Scribe picks the tube for a test**, first match wins:

1. HealthRay cases: the tube HealthRay sent for that sample.
2. The test's own tick on this screen.
3. Its report's tick on Reports → sample type (shown here as **"From report: S"**).
4. Nothing set: the collection staff choose the tube in the print dialog.

**How to manage:**

1. Search the test by name, or tick **Only tests without a sample type** to work down the list.
   Rows stay in A–Z order while you tick.
2. Tick the sample type it needs. A tick here wins over the report's.
3. Untick to go back to the report's sample type.

### Choosing or changing a tube while printing labels

The **Print sample labels** dialog in the collection room gives the staff two options:

- **A test with no tube:** choose the tube from the list. **Use this tube next time** is ticked
  by default and saves the choice here, so the next order of that test needs no choice. Untick
  it for a one-off. (Tests that are not in the test catalogue, such as some HealthRay names, can
  only be placed for that case.)
- **Change a test's tube:** pick the test and the tube to move it to, then **Move test**. This
  changes only this case or order, unless **Also use this tube for this test next time** is
  ticked. If the tube it left is now empty and was never printed, it disappears.

Every choice saved for next time is recorded with who made it, like any other settings change.

---

# Analyzers

## 4. Analyzers

**What it is for:** each physical machine in the lab, which lab PC it is cabled to, and whether
Scribe is talking to it.

| Setting                                 | Meaning                                                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Name                                    | What staff call it, e.g. "cobas e 411"                                                                                     |
| Model                                   | The kind of machine (from Analyzer models)                                                                                 |
| Bridge                                  | The lab PC it is cabled to                                                                                                 |
| Section, Serial number                  | For your records                                                                                                           |
| Connection                              | **Serial** (COM port, e.g. COM3 — from the lab PC's Device Manager) or **Network** (port number, e.g. 5000 for the Sysmex) |
| Baud rate, Data bits, Parity, Stop bits | Must be exactly what is set on the analyzer (cobas: 9600, 8, None, 1)                                                      |
| **Mode**                                | **Off** · **Listen only** · **Results only** · **Host query** (see below)                                                  |

The table also shows **Link** (Connected / Waiting / Disconnected) and how many results are
**Waiting for review**.

**The three modes:**

| Mode                  | What happens                                                                                   | When to use                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Off                   | Scribe ignores this machine                                                                    | New machine being set up; anything goes wrong                           |
| Listen only (testing) | Hears a copy on a tap cable and never replies. Values are stored but no longer shown in Scribe | While HealthRay is still connected to that machine                      |
| Results only          | The machine sends results to Scribe; tests are chosen on the machine as today                  | First weeks on every machine                                            |
| Host query            | The machine also asks Scribe which tests to run on each tube                                   | After a clean week of Results only, and only if the machine supports it |

**How to manage:**

- ⚠️ **Results only** and **Host query** reply to the machine. Never use them while HealthRay is
  connected to it; use **Listen only** (see `105-LAB-BRIDGE-LISTEN-ONLY.md`).
- **Add analyzer** (needs a bridge first). Start it in **Off**, then **Results only** once the
  engineer has connected the cable.
- **Edit** to change the port, line settings or mode. Scribe asks you to confirm and explains what
  changes (e.g. "The analyzer stops getting orders from Scribe. Staff must type the tests on the
  analyzer").
- **Turn off** when a machine is removed. Not allowed while it still has results **waiting for
  review** — verify or reject them first.
- The lab PC picks up every change by itself within 1–2 minutes; nobody needs to restart it.

## 4a. Tests → machine

**What it is for:** which analyzer runs each test when its tube is scanned. A tick here wins over
the machine taken from the analyzer codes. **No machine** means run by hand. Tests left empty with
no code are asked about at collection. Full rules: `107-LAB-TEST-MACHINES.md`.

## 5. Bridges (lab PCs)

**What it is for:** the lab PC(s) running the Lab Bridge program. Each bridge has a **key** — a
password the lab PC uses to talk to Scribe.

| Column                   | Meaning                                     |
| ------------------------ | ------------------------------------------- |
| Bridge name, Where it is | e.g. "Lab PC 1", "Biochemistry"             |
| Status                   | Online / Offline / **Never connected**      |
| Key                      | No key yet / Issued (date) / Revoked (date) |
| Software                 | Version the lab PC is running               |
| Analyzers                | Machines cabled to it                       |

**How to manage:**

- **Add bridge** → then **Issue key**. The key is shown **once**: give it straight to the person
  installing the lab PC (in person or a password manager — not WhatsApp/email). Click **Done**.
- **Issue key** again later = a new key; the old one stops working **at once** and the lab PC is
  offline until the new key is entered on it.
- **Revoke key** if the lab PC is lost, stolen or replaced: it stops sending results and answering
  the machines **immediately**. Results already on that PC stay there until a new key is issued.
- **Turn off** a bridge only after its analyzers are moved or turned off.
- If a bridge shows **Offline** for more than 5 minutes you get a bell alert.

## 6. Analyzer models

**What it is for:** the kinds of machine we have. Already set up: Roche cobas e 411, Roche cobas
c 311, Sysmex XN-330, Bio-Rad D-10. You only add a model when a **new kind** of machine arrives.

| Setting                                | Meaning                                                                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code                                   | Short permanent ID, e.g. `sysmex-xn330` — never changes once saved                                                                                |
| Maker, Model name                      | e.g. Sysmex, XN-330                                                                                                                               |
| Driver                                 | The software "language" for this maker (only ones the lab PC supports are listed)                                                                 |
| Longest barcode it reads               | From the machine's manual                                                                                                                         |
| Order query timeout (seconds)          | How long Scribe has to answer the machine                                                                                                         |
| Can ask Scribe for orders (host query) | Tick only if the machine supports it (D-10 does not)                                                                                              |
| When Scribe has no order for a tube    | "Tell it there is no order" (it may run its default tests) **or** "Tell it not to sample the tube". A cancelled tube is always told not to sample |

**How to manage:** change these only with the vendor engineer or IT. A brand-new maker also needs
a new driver from IT first.

---

# Analyzer codes

## 7. Codes & ignored codes

**What it is for:** each machine uses its own code for a test (cobas e 411 sends **820** for TSH;
Sysmex sends **WBC** for the white cell count). This page links each code to the Scribe test it
fills. Pick the **Analyzer model** at the top first.

**The code list (table):** host code, machine code, Scribe test, unit, results received, status. Use the search box; tick **Show retired codes** to see old ones; **Export CSV** to
download the list.

**Add code** form:

| Field                             | Meaning                                                                                                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Host code *                       | What the machine sends, e.g. `820` or `NEUT#`                                                                                 |
| Machine code                      | The number on the machine's screen, if different                                                                              |
| Scribe test *                     | Search and pick the test it fills                                                                                             |
| Unit                              | Leave empty to use the machine's unit                                                                                         |
| Multiply value by *               | **1** normally. Use another number only when the machine reports in a different unit (e.g. Sysmex WBC 6.2 × 1000 = 6200 /mm³) |
| LOINC, Notes                      | Optional                                                                                                                      |
| Result is reactive / non-reactive | Tick for qualitative tests                                                                                                    |

**Import codes from CSV** (best for a full list):

1. Choose the CSV file → Scribe shows a **preview**: new, changed, unchanged, unmatched, duplicate.
   Nothing is saved yet.
2. Fix any "unmatched" rows (test name not found, or two tests share the name — then add the
   `test_id` column).
3. Press **Import**. Importing the same file again changes nothing.
4. Ready files are in `lab-bridge/codes/` (cobas e 411, Sysmex XN-330). **Check every row
   with the lab before importing.**

**Edit / retire a code:**

- **Edit** a code that already has results: Scribe keeps the old version for those results and
  uses the new one from now on.
- **Retire** a code: results with that code will wait in **"Could not match"** instead. Scribe
  tells you this before you confirm.

**Ignored codes** (bottom of the page):

Some machines send extra values no Scribe test uses (e.g. Sysmex IG#, PDW, P-LCR). Without this
they would fill the "Could not match" list every day.

- Type the codes (comma or space separated), optional reason → **Ignore codes**. Waiting results
  with those codes are closed automatically.
- **Stop ignoring** to undo.
- A code that is linked to a test **cannot** be ignored (retire it first if it really should go).
- Lab admins can also click **Ignore code X** directly on a row in the Analyzer results →
  "Could not match" list.
- For the Sysmex, paste the list from `lab-bridge/codes/sysmex-xn330-ignore.txt`.

## 8. Code coverage

**What it is for:** a check list of **tests that are on a report but have no code on any working
analyzer**. These tests can never come from a machine and must be typed by hand.

**How to manage:** go through the list after every import. For each test: add the code on the
right model, or accept that it is a manual test (e.g. done outside the lab). When everything is
covered it says "Every report test has a code on an active analyzer."

---

## Common tasks

| I want to…                                   | Go to                                                                                           |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Change what prints on the sticker            | Label layout                                                                                    |
| Add a new tube type                          | Sample types → Add sample type                                                                  |
| A new test prints on the wrong tube          | Tests → sample type (or Reports → sample type)                                                  |
| Staff keep choosing a machine for a test     | Tests → machine, or tick **Use this machine next time** in the print dialog                     |
| Staff keep choosing a tube for the same test | Tests → sample type, or tick **Use this tube next time** in the print dialog                    |
| Connect a new machine                        | Bridges (key) → Analyzers (Off → Results only) → Codes & ignored codes (import) → Code coverage |
| A machine is broken / being serviced         | Analyzers → Edit → Mode **Off**                                                                 |
| Stop the machine choosing tests from Scribe  | Analyzers → Edit → Mode **Results only**                                                        |
| A result is stuck in "Could not match"       | Add the code (Codes) or Ignore it, then **Try matching again** on the Analyzer results screen   |
| Lab PC replaced or lost                      | Bridges → **Revoke key**, then **Issue key** for the new PC                                     |
| A test value is 1000× too big/small          | Codes → Edit → **Multiply value by**                                                            |

## Daily checks (2 minutes)

1. Lab station → **🧪 Analyzer results**: the top strip — every machine **Connected**, bridge
   online, nothing "could not be sent".
2. **Could not match** list is empty or explained.
3. **QC** tab: today's controls arrived from each machine.
4. Bell: no open bridge / analyzer alerts.

## Rules of thumb

- New machine or new code list → **Results only** first, compare with the machine's printout for
  a week, only then **Host query**.
- Never share a bridge key in chat or email.
- When unsure, set the analyzer to **Off** — the lab simply works the manual way until it is fixed.
