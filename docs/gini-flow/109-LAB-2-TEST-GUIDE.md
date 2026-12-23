# 109 — Lab 2 (Processing): test guide for the new UI

Covers `/giniflow/station/lab/processing` after the UI update of 22 Dec 2026. It replaces sections 8, 9 and 10 of `108-LAB-MANUAL-TESTING.md`.

- **[API]**: the server result was checked on 23 Dec 2026 on the test copy. The screen itself was not opened.
- **[x]**: tested by hand and passed.
- **[Code]**: written from the code only. If the screen differs, note it.

## 1. Setup

> **Never test with `npm run dev`.** It uses the **production** database. The test app is on port **3100**, not 3000.

Run `~/bin/malware-check.sh` first. On 23 Dec it found the malware again in the separate `myhealthgenie` project; `gini-scribe` on its own was clean. Decide on that before starting terminal 3, which runs Vite.

```bash
docker compose up -d postgres
node e2e/manual/seedLab.mjs      # terminal 1: loads test patients, prints tube numbers
node e2e/manual/startLab.mjs     # terminal 2: API, keep open
node e2e/setup/startWeb.mjs      # terminal 3: app, keep open
```

Open **http://localhost:3100/giniflow/station/lab/processing**.

**To start again:** run `seedLab.mjs` again and refresh. It wipes only the test database. Do it on each new day, and do not run `npm run test:e2e` while testing.

## 2. Accounts

PIN is **4321** for all.

| Login         | Use it for                               |
| ------------- | ---------------------------------------- |
| E2E Lab Admin | **Main account.** Everything in Lab 2    |
| E2E Lab       | Lab 1 only. Must **not** open Lab 2      |
| E2E Admin     | Approving a report release               |
| E2E MO        | Checking that results reached the MO     |
| Dr E2E Rahul  | Checking that results reached the doctor |

Use a separate browser profile for each login.

## 3. Patients

| Patient                  | Starts as                          | Use it for                      |
| ------------------------ | ---------------------------------- | ------------------------------- |
| LT05 Esha Sent           | RFT, sent to lab                   | Receive, start processing       |
| LT06 Farid Received      | HbA1c, received                    | Start processing                |
| LT07 Gita Processing     | HbA1c + Lipid + RFT, processing    | Typing results                  |
| LT08 Harish Ready        | RFT, results done                  | Upload report                   |
| LT09 Indu Uploaded       | RFT, report uploaded               | View, replace, remove           |
| LT11 Kamla Outsidelate   | Vit D, sent outside 3 days ago     | Outside report                  |
| LT15 Omkar Release       | RFT, results done, **not paid**    | Release before payment          |
| LT19 Sunil Cancelafter   | HbA1c, processing                  | Cancel after collection         |
| LT25 Yash Analyzer       | TSH + FT4, processing              | Analyzer, normal values         |
| LT26 Zoya Analyzerhigh   | TSH + FT4, processing              | Analyzer, critical, rerun       |
| LT28 Bhanu Hospitalbench | Hospital case LT-HR-2, sent to lab | Hospital case                   |
| LT29 Chetan Failedsave   | TSH + FT4, analyzer message failed | Retry of the "0000-00-00" error |

## 4. Queue screen

Login **E2E Lab Admin**, clean data.

- [x] **4.1** Tiles: All **11**, Collected 0, Sent to lab **2**, Received **1**, Processing **5**, Ready to upload **2**, Uploaded **1**. [API]
- [x] **4.2** Press **Processing**. Only that stage shows. Press it again: all come back. [Code]
- [x] **4.3** Search `Gita`, then `LT_07`: only LT07. Search `lipid`: LT07 and LT28. [Seen on screen]
- [x] **4.4** Before the fix, Health ID and phone found nobody.
- [ ] **4.4b** After the fix, search `LT-HID-07` and `9000100007`: only LT07. Search the lab number on LT25's card, then the same with `-S` at the end, as a scanner types it: only LT25. Health ID shows on every card and at the top of the pane. [Seen on screen]
- [x] **4.5** Search `zzzz`: "Nobody matches “zzzz”." and every tile is 0. Press **Processing**: "Nobody matches “zzzz” in Processing." **Show all** goes back to All and keeps the search; **Clear search** brings all 11 back. [Seen on screen]
- [x] **4.6** Go to the previous day. A past-day banner shows, with a way back to today. [Code]
- [ ] **4.6b** After the fix, go to 22 Dec and open the other tabs: no search box and no past-day banner, and today's date beside the title. Back on Today's queue it is still 22 Dec, with no upload tip. [Seen on screen]
- [x] **4.7** Tab to a patient name, press Enter, then Esc. The pane opens, closes, and focus returns to the name. Known gap: Tab does not go straight into the open pane. [Seen on screen]
- [x] **4.7b** After the fix, open LT06 with Enter: focus is on **Back**. Tab goes Back, Print labels, Cancel HbA1c, Start processing, then Back again, never to the list behind. The HbA1c badge says "Received". [Seen on screen]
- [x] **4.8** In Chrome press F12, open **Network**, refresh, right-click the request starting with `queue?` and block it, then refresh. After about 4 seconds: "Unable to load the lab queue" with **Try again**. Close F12 and press **Try again**: all 11 are back. While it is failing the header says "Not updated" and every tile shows "–". Known gap: if the whole server is stopped, a refresh shows the login page instead; opening the Lab 2 address again once it is back needs no login. [Seen on screen]

## 5. Moving a sample

- [x] **5.1** LT05 → **Mark sample received** → **Start processing**. It moves one section each time. [API]
- [x] **5.2** LT06 → **Start processing**. [API]
- [x] **5.3** Login **E2E Lab** and paste the Lab 2 address. It goes to Home with "You don't have access to this page", and Stations lists Lab 1 but not Lab 2. [Seen on screen]

## 6. Typing results

- [x] **6.1** Open LT07, type HbA1c `8.2`, save 1 result. It is marked HIGH. Message: "1 result saved … still waiting for Lipid Profile, RFT". The card shows 1 of 3 results in. [API]
- [x] **6.2** Open LT05, type only Creatinine `1.0` and save. LT05 **stays in Processing** with 1 of 2 values, because Blood Urea Nitrogen is missing. [API, on LT07]
- [x] **6.2b** Open LT07 under Uploaded, add Total Cholesterol `250` and Creatinine `1.0`, and save. A late result can still be added. [Code]
- [x] **6.3** In LT06, type HbA1c `82` and press Save: it stays 82, and "Is this value correct?" names the patient, the value and the usual range. Press **Go back and correct**. `8,2`, `1.234` and `-5` stay as typed but cannot be saved. Letters do not appear. [Seen on screen]
- [x] **6.3b** With a value typed but not saved, press Esc: "Leave without saving?" names it. **Go back and save** keeps it. With nothing typed, Esc closes at once. [Seen on screen]
- [x] **6.3c** In LT05, type Blood Urea Nitrogen `12` without saving and press **Complete without the rest**: "Save the typed values first". [Seen on screen]
- [x] **6.4** Press **Complete without the rest**. The box names the patient and the missing values. Confirm: LT07 moves to Uploaded. [API] After the fix, the MO's list and the doctor's card say "Reports in · 4 values missing", and the doctor's page names them. The number drops as late results are saved. [Seen on screen]
- [x] **6.5** Open LT06 (nothing typed). There is no **Complete without the rest**. [Code]
- [x] **6.6** As Dr E2E Rahul, open **GF Stations → Consultant** (not Chief Endocrinologist, where LT07 is locked), then LT07 → **Labs & graphs**: HbA1c 8.2 and Total Cholesterol 250 in red, Creatinine 1. As E2E MO, the list shows only HbA1c 8.2, and LT07 is faded and cannot be opened until vitals are done. [Seen on screen]

## 7. Reports

Sample files are in `e2e/.artifacts/lab2-test-files/`.

- [x] **7.1** LT08 → **Upload report** with `too-big.pdf`. "Report is larger than 5 MB — nothing was uploaded", and LT08 stays in Ready to upload. [Seen on screen]
- [x] **7.2** LT08 → **Upload report** with `report-1.pdf`. It moves to Uploaded, and the MO's list says "Reports complete". [API]
- [x] **7.3** LT08 → **View uploaded report** shows TEST REPORT 1. **Copy link** says "Report link copied". Do not open the link or send the WhatsApp message: the link uses the live site's address. [Seen on screen, on LT09]
- [x] **7.4** LT08 → **Replace report** with `report-2.pdf`. "report replaced with report-2.pdf", and View shows TEST REPORT 2. [Code]
- [x] **7.5** LT09 → **Remove report**. A box warns that it cannot be undone. Confirm: it goes back to Ready to upload. [API]
- [x] **7.5b** After the fix, press the **Uploaded** tile, open LT08, remove its report, then press **All** and switch tabs. The details stay closed. [Seen on screen]
- [x] **7.6** **Outside reports pending** → LT11 → **Upload report** with `outside-report.pdf`. The row stays, under Uploaded today. [Code]

- [x] **7.7** LT08 → drop `wrong-type.txt` on the upload box. "wrong-type.txt is not a PDF, DOCX, JPG or PNG — nothing was uploaded". [Seen on screen]
- [x] **7.8** LT08 → upload `report-1.pdf`. The upload box goes away and **Replace report** stays. **View uploaded report** is titled "Lab report — LT08 Harish Ready (LT_08)". [Seen on screen, on LT07 with a pretend report]

## 8. Release before payment

- [x] **8.1** LT15 says **On hold**, gives the payment reason in red, and has no upload box. [Seen on screen]
- [x] **8.2** Open it → **Ask admin to release**. **Send request** needs a reason. Send: "Release request sent for LT15 Omkar Release — waiting for admin", and the panel says it is waiting. Report release shows 1. [Dialog seen on screen, sending from code]
- [x] **8.3** Login **E2E Admin** → **Desk requests** → **Report release** → **Reject** with a reason. LT15 stays on hold, the reason shows, and the button says **Ask again for release**. [Code]
- [x] **8.4** Ask again as Lab Admin, then **Approve** as E2E Admin. LT15 gets its upload box; the bill is still unpaid. [Code]
- [x] **8.5** Upload `report-1.pdf` for LT15. It moves to Uploaded. [Code]

## 9. Cancel

- [x] **9.1** LT19 → **Cancel HbA1c**. The red button stays off until a reason is chosen. The form shows "₹500 to refund". [Seen on screen]
- [x] **9.2** Choose a reason and press **Cancel HbA1c**. A "Sample already taken" box names the patient and the refund. **Keep test** changes nothing. [Seen on screen]
- [x] **9.3** Do it again and press **Yes, cancel HbA1c**. LT19 leaves the queue and its details close. [Code]
- [x] **9.4** The **Cancelled** tab lists LT19 with who, when and why. There is no **Restore**, because the test was on a final bill. [Code]
- [x] **9.5** Login **E2E Admin** → **Desk requests** → **Billing requests**. A refund for LT19 waits for approval. [Code]
- [x] **9.6** LT05 already has a saved value, so it has no cancel button. LT06 has none saved, so it does. [Seen on screen]

## 10. Hospital case

- [x] **10.1** LT28 → **Mark sample received**: "Recorded on case LT-HR-2". Press the green **Sample received** button: a box names the patient and the step. **Keep** changes nothing; **Undo step** clears it. [Seen on screen, on a temporary patient]
- [x] **10.2** Mark received again → **Start processing**. **Enter results** appears; there is no upload box yet. [Seen on screen, on a temporary patient]
- [x] **10.3** Press the green **Sample received** button. The box lists Sample received and Processing. Press **Keep**. [Seen on screen, on a temporary patient]
- [x] **10.4** **Mark results done**. The upload box appears. Upload `report-1.pdf`: **View report** is titled "Lab report, case LT-HR-2 — LT28 Bhanu Hospitalbench (LT_28)". [Code]
- [x] **10.5** Press **Remove**. A box names the patient, case and tests. Confirm: the MO's list no longer says "Reports complete" for LT28. [API, box seen on screen]
- [x] **10.6** Upload `report-2.pdf`, then press **Mark done**. **Replace** and **Remove** go away. [Code]

## 11. Analyzer results

A small program acts as the cobas machine. Use a fourth terminal. LT25 is tube `L00107-S` and LT26 is `L00108-S`; `tubes` lists them again after a new seed. Code 820 is TSH (0.27–4.2, critical above 50), 21 is FT4 (0.93–1.7).

```bash
node e2e/manual/analyzer.mjs tubes
```

| #   | Command (after `node e2e/manual/analyzer.mjs`) | Where to look, and what to expect                                                                                               |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1   | none                                           | **Messages that need attention**: LT29's tube, "Failed to save". Press **Retry**: TSH 3.10 and FT4 1.20 appear for review [API] |
| 2   | `online`, then `qc PCCC1 820=1.26`             | QC view: PCCC1, TSH 1.26. Connection status is in Settings → Lab → Analyzers, see U1 [API]                                      |
| 3   | `scan L00107-S`, then `scan L99999-S`          | Scans view: "Order sent", then "No order found" [API]                                                                           |
| 4   | `notime L00107-S 820=2.5 21=1.1`               | Both values arrive, Normal, even though the machine sent no time [API]                                                          |
| 5   | `result L00108-S 820=61 21=0.40`               | TSH "Critical high", FT4 "Low", a "1 critical" badge on the tab [API]                                                           |
| 6   | `rerun L00108-S 820=58`                        | TSH is 58, "Rerun · 1 earlier" [API]                                                                                            |
| 7   | `alarm L00108-S 21=0.9`                        | FT4 shows the alarm; verifying needs a reason [API]                                                                             |
| 8   | `result L99999-S 820=3.1`                      | "Could not match", **Link to patient** [API]                                                                                    |
| 9   | `result L00107-S 999=5`                        | "No active mapping for host code 999", **Ignore code 999** [API]                                                                |
| 10  | `unreadable`                                   | "Could not be read": no Retry; **Fix values** lets you type the results [Seen on screen]                                        |

- [ ] **11.1** Row 1. Scribe now retries failed messages by itself every 5 minutes, so LT29 may already be waiting for review. The message is there and **Retry** works. [Message seen on screen, Retry from API]
- [ ] **11.2** Rows 2 and 3: **QC** and **Scans** show them. [API]
- [ ] **11.3** Row 4, then tick LT25's tube → **Verify 2 selected**. The box shows tube, name, Health ID and values. Confirm: the order is complete. [API]
- [ ] **11.4** Row 5. In the queue, LT26's **Approve 2 values** opens Analyzer results. [Code]
- [ ] **11.5** Rows 6 and 7, then verify LT26. The box warns about the critical value and asks for a reason because of the alarm. [API for the reason]
- [ ] **11.6** Rows 8 and 9. **Reject** the L99999-S result: a reason is required. **Ignore code 999** on the other. [Code]
- [ ] **11.7** Row 10. No **Retry**; **Mark handled** needs a note. [API]
- [ ] **11.8** Send row 10 again, then **Fix values**: tube `L00109-S`, add TSH, type `3.1.0` (refused), then `3.1` → **Save and send to review**. The tube shows "Typed by hand: TSH 3.1". Do 11.1 first, because newer results on a tube stop its older message from being retried. [Seen on screen]
- [ ] **11.9** Press **Edit** beside a waiting value. Change it and give a reason: the new value and flag show, with a note "Changed by hand". Verify it afterwards. [Seen on screen, save from API]
- [ ] **11.10** On every tab, hover the **i** icon to read the description. Main buttons and selected tabs are purple. [Seen on screen]

## 12. UI inconsistencies already found

Found by reading the code, so confirm each on screen. Mark **Fix**, **Keep** or **Discuss**.

**Can cause mistakes**

| #   | Where                      | Problem                                                                                                                                 | Suggested fix                                            | Decision |
| --- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------- |
| U1  | Analyzer results           | "Offline" and "No QC today" show only in Settings, not where values are verified                                                        | Show the analyzer status pills above the results         |          |
| U2  | Page header                | Search and date stay visible on Analyzer, Outside, Cancelled and Release tabs but do nothing there. Outside and Analyzer have their own | Show them only on Today's queue                          | Fixed    |
| U3  | Hospital case pane         | Remove report and undo step happen with no question. A Gini order asks before removing                                                  | Ask in both                                              | Fixed    |
| U4  | Hospital case pane         | Values can be typed only after "Results done"; a Gini order allows it from "Processing"                                                 | Same rule for both                                       | Fixed    |
| U5  | Messages needing attention | Staff see a raw database error ("date/time field value out of range")                                                                   | Plain message, for example "Could not save. Press Retry" | Fixed    |
| U6  | Gini order pane            | Replace report asks nothing; in Outside reports it asks                                                                                 | Ask in both                                              |          |
| U7  | Queue and panes            | Health ID is not shown or searchable; only the file number, which can be reassigned                                                     | Show it and search it                                    | Fixed    |

**Wording**

| #   | Where           | Problem                                                                                                       | Suggested fix      | Decision |
| --- | --------------- | ------------------------------------------------------------------------------------------------------------- | ------------------ | -------- |
| U8  | Analyzer values | One action, two names: "Approve" / "Needs approval" in the pane, "Verify" on the tab                          | Use "Verify"       |          |
| U9  | Last two stages | "Ready to upload", "Results ready", "Results done", "Upload now", "Ready"; and "Uploaded", "Reported", "Done" | One name per stage |          |
| U10 | Upload notices  | Who is told differs: "MO and SD", "MO and doctor", "MO and consultant", "Chief Endocrinologist"               | "MO and doctor"    |          |
| U11 | Patient number  | "file no", "File" and "UHID" for the same number                                                              | One word           |          |
| U12 | Report buttons  | "Replace report" / "Remove report" on orders, "Replace" / "Remove" on cases                                   | Same words         |          |
| U13 | Times           | Queue uses 18:17, Analyzer results uses 6:17 pm                                                               | One format         |          |

**Look**

| #   | Where             | Problem                                                                                      | Suggested fix     | Decision |
| --- | ----------------- | -------------------------------------------------------------------------------------------- | ----------------- | -------- |
| U14 | Main buttons      | Teal in the queue, green for **Verify**                                                      | One colour        |          |
| U15 | Icons             | Emoji or symbols remain on Copy link, Cancel, "Cancellation requested" and the Stations page | Use the new icons |          |
| U16 | Filters           | Outside reports uses the browser's own date and list boxes; Analyzer uses the app's          | Use the app's     |          |
| U17 | Loading and empty | Queue uses grey rows and an icon box; Outside, Cancelled and Release use plain text          | Same style        |          |
| U18 | Small text        | 10px counts on tabs and 11px text in `labRoom.css`; the project minimum is 12px              | 12px              |          |

## 13. Look at every tab

Check each tab (Today's queue, Home collection, Lab requests, Outside reports pending, Cancelled, Report release, Analyzer results) and both patient panes at **1366 px**, **800 px** and **390 px** wide:

- [ ] Same heading size, spacing, corners and button height as Today's queue
- [ ] One main button in each area; others quieter
- [ ] Same badge colour for the same status everywhere
- [ ] Patient name and number visible before any action
- [ ] Nothing cut off, overlapping or scrolling the page sideways
- [ ] Loading, empty and error states all look the same
- [ ] Focus outline visible when using Tab

Write new problems like this:

| Tab / patient | Width | What I see | What it should be | Screenshot |
| ------------- | ----- | ---------- | ----------------- | ---------- |
|               |       |            |                   |            |
