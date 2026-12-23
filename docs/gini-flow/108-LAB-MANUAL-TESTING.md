# 108 — Lab flow: manual testing guide

Step-by-step testing of the whole Gini lab flow, with ready-made test patients, for every role.
Each step says what to do, and **Expect** says what you should see.

- `✔` at the end of a step: it was run on 19 Dec 2026 against the test copy and gave this result.
- `○` at the end of a step: written from the code only. If the result differs, check the guide as well as the app.
- `[x]` at the start of a step: you have tested it by hand.
- Section 17 lists what is still open.

> ⚠️ **Never test with `npm run dev`.** It uses the **production** database. Use only the commands in section 0.

**Contents**

0. Setup, reset and logins
1. Test patients
2. Who can open what
3. Full run: one patient from arrival to doctor
4. Reception
5. Sample collection
6. Outside lab
7. Home collection
8. Processing and results
9. Report release before payment
10. Analyzer results
11. Machine, Echo and X-Ray stations
12. MO and consultant
13. Cancel, urgent cancel and restore
14. Patient app requests and GHM
15. Lab settings
16. Things that must be refused
17. Known issues
18. What this copy cannot test

---

## 0. Setup, reset and logins

Docker must be running. Run everything from the project folder.

**Once**, or after a new migration:

```bash
docker compose up -d postgres
node e2e/setup/rebuild.mjs
```

**Each time**, in three terminals:

```bash
node e2e/manual/seedLab.mjs      # terminal 1: loads the test patients, then ends
node e2e/manual/startLab.mjs     # terminal 2: API on 3101, wait for "running on port 3101"
node e2e/setup/startWeb.mjs      # terminal 3: app on 3100
```

`startWeb.mjs` runs Vite. Run `~/bin/malware-check.sh` first and start it only when you are happy with the result.

- [x] Open **http://localhost:3100**. **Expect:** the login screen with names starting "E2E". ○

**To reset**, run `node e2e/manual/seedLab.mjs` again and refresh the browser. It deletes everything in the test database and loads the patients again, dated today. Reset before each section if you want clean data, and always on a new day.

`npm run test:e2e` uses the same test database and wipes these patients. Do not run both together.

**Logins: the PIN is `4321` for everyone.**

| Login                                   | Role                        | Start page                         |
| --------------------------------------- | --------------------------- | ---------------------------------- |
| E2E Admin                               | admin                       | any                                |
| E2E Reception / E2E Reception Admin     | reception / reception_admin | `/giniflow/station/reception`      |
| E2E Coordinator                         | coordinator                 | `/giniflow/station/reception`      |
| E2E Lab / E2E Tech                      | lab / tech                  | `/giniflow/station/lab/collection` |
| E2E Lab Admin                           | lab_admin                   | `/giniflow/station/lab/processing` |
| E2E Machine Tech                        | machine_tech                | `/giniflow/station/machine`        |
| E2E Echo Tech                           | echo_tech                   | `/giniflow/station/echo`           |
| E2E X-Ray Tech                          | xray_tech                   | `/giniflow/station/xray`           |
| E2E Nurse                               | nurse                       | `/giniflow/station/vitals`         |
| E2E MO / E2E Rx MO                      | mo / rx_mo                  | `/giniflow/station/mo`             |
| Dr E2E Rahul / Beant / Banshali (chief) | consultant                  | `/giniflow/station/doctor`         |
| the two E2E OBT logins                  | obt                         | `/ghm`                             |

Use a separate browser profile for each role to keep several logged in. After several wrong PINs login is blocked for 15 minutes; restarting terminal 2 clears it.

---

## 1. Test patients

File number is `LT_NN`, Health ID `LT-HID-NN`, phone `90001000NN`. All belong to Dr E2E Rahul unless lab only.

| Patient                  | Starts as                                | Use it for               |
| ------------------------ | ---------------------------------------- | ------------------------ |
| LT01 Arjun Fullday       | Booked, not arrived                      | Full run (3)             |
| LT02 Bina Unpaid         | HbA1c + Lipid, not paid, ₹1,100          | Payment, cancel, restore |
| LT03 Charan Tocall       | HbA1c + Lipid, paid                      | Collection, labels       |
| LT04 Divya Collecting    | RFT, sample being drawn                  | Cancel start, break      |
| LT05 Esha Sent           | RFT, sent to lab                         | Receive, urgent cancel   |
| LT06 Farid Received      | HbA1c, received                          | Start processing         |
| LT07 Gita Processing     | HbA1c + Lipid + RFT, processing          | Typing results           |
| LT08 Harish Ready        | RFT, results done                        | Upload report            |
| LT09 Indu Uploaded       | RFT, report uploaded                     | View, replace, remove    |
| LT10 Jatin Outside       | Vit D, collected                         | Send to outside lab      |
| LT11 Kamla Outsidelate   | Vit D, sent outside 3 days ago           | Upload outside report    |
| LT12 Lakhan Hometomorrow | Home collection tomorrow                 | Collect at home          |
| LT13 Meena Homerefuse    | Home collection tomorrow                 | Refuse                   |
| LT14 Naresh Hometoday    | Booked today, home, HbA1c unpaid         | Same-day home sample     |
| LT15 Omkar Release       | Home collected, RFT unpaid, results done | Release before payment   |
| LT16 Parul Labonly       | Booked lab only                          | Lab-only check-in        |
| LT17 Qadir Changetolab   | Checked in for a consultation            | Change to lab only       |
| LT18 Rekha Cancelbefore  | HbA1c + RFT paid, not collected          | Cancel with refund       |
| LT19 Sunil Cancelafter   | HbA1c paid, processing                   | Cancel after collection  |
| LT20 Tara Machines       | ABI + VPT, paid, vitals done             | Machine station          |
| LT21 Uday Echoxray       | X-Ray + 2D Echo, paid, vitals done       | Echo and X-Ray           |
| LT22 Veena Apprequest    | App requests: HbA1c + RFT, Ultrasound    | App requests             |
| LT23 Wasim Datechange    | App request to change the home date      | App requests             |
| LT24 Xenia Hospitalcase  | HealthRay case LT-HR-1: HbA1c, FBS       | Hospital-lab case        |
| LT25 Yash Analyzer       | TSH + FT4, processing                    | Analyzer, normal         |
| LT26 Zoya Analyzerhigh   | TSH + FT4, processing                    | Analyzer, critical       |
| LT27 Anand Moorder       | Vitals done, no tests                    | Ordering tests           |
| LT28 Bhanu Hospitalbench | HealthRay case LT-HR-2, sent to lab      | Hospital case at Lab 2   |
| LT29 Chetan Failedsave   | TSH + FT4, analyzer message failed       | Retry a failed message   |

**Prices:** HbA1c 500 · Lipid 600 · RFT 700 · Fasting Blood Sugar 100 · TSH 280 · FT4 350 · Vit D 900 · ABI 800 · VPT 700 · ECG 300 · 2D Echo 2,200 · X-Ray 500 · Consultation 1,500 new, 1,000 follow-up.

---

## 2. Who can open what

Log in as each role and paste each address. "Yes" opens the page; "–" sends you to your own start page. ✔

| Role                         | Collection | Processing | Lab portal | Lab requests | Lab inbox | Machine | Echo | X-Ray | Reception | MO  | Doctor | GHM |
| ---------------------------- | ---------- | ---------- | ---------- | ------------ | --------- | ------- | ---- | ----- | --------- | --- | ------ | --- |
| admin                        | Yes        | Yes        | Yes        | Yes          | Yes       | Yes     | Yes  | Yes   | Yes       | Yes | Yes    | Yes |
| reception, reception_admin   | –          | –          | –          | Yes          | Yes       | –       | –    | –     | Yes       | –   | –      | Yes |
| coordinator                  | Yes        | –          | –          | –            | –         | –       | –    | –     | Yes       | Yes | –      | Yes |
| lab, tech                    | Yes        | –          | Yes        | Yes          | Yes       | –       | –    | –     | –         | –   | –      | –   |
| lab_admin                    | Yes        | Yes        | Yes        | Yes          | Yes       | –       | –    | –     | –         | –   | –      | –   |
| machine_tech                 | –          | –          | Yes        | Yes          | Yes       | Yes     | –    | –     | –         | –   | –      | –   |
| echo_tech                    | –          | –          | Yes        | Yes          | Yes       | –       | Yes  | –     | –         | –   | –      | –   |
| xray_tech                    | –          | –          | Yes        | Yes          | Yes       | –       | –    | Yes   | –         | –   | –      | –   |
| nurse                        | –          | –          | –          | Yes          | Yes       | –       | –    | –     | –         | –   | –      | –   |
| mo                           | –          | –          | –          | –            | Yes       | –       | –    | –     | –         | Yes | –      | –   |
| rx_mo                        | –          | –          | –          | –            | –         | –       | –    | –     | –         | Yes | Yes    | –   |
| consultant                   | –          | –          | –          | –            | Yes       | –       | –    | –     | –         | Yes | Yes    | –   |
| care_coordinator             | –          | –          | –          | –            | –         | –       | –    | –     | –         | –   | Yes    | –   |
| obt                          | –          | –          | –          | –            | –         | –       | –    | –     | –         | –   | –      | Yes |
| pharmacy, rx, auditor, guest | –          | –          | –          | –            | –         | –       | –    | –     | –         | –   | –      | –   |

Addresses: `/giniflow/station/` + `lab/collection`, `lab/processing`, `machine`, `echo`, `xray`, `reception`, `mo`, `doctor`; and `/lab-portal`, `/lab-requests`, `/lab-inbox`, `/ghm`.

- [ ] Settings → Lab (`/settings/lab`) and Settings → Tests (`/settings/tests`) open for admin and lab_admin only. ✔

---

## 3. Full run: one patient from arrival to doctor

Patient **LT01 Arjun Fullday**. Reset first. Do the steps in order.

| Tested by hand | Result                                                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 20 Dec 2026    | All of sections 3 and 4 done (3.4 checked on LT02). Case L00416, bill LT/000016, ₹1,200 paid. Section 5 done except 5.1 (needs a reset) and 5.3. Sections 6 and 7 done except 7.5 (needs a reset). Next: section 8. |

Before 3.6, check the name at the top left is **E2E Reception**. Each person needs their own open cash shift, and the reset opens one only for E2E Reception. Any other login sees "No shift is open, so cash can't be taken yet".

- [x] **3.1 Reception → Arrivals.** On LT01 press **Arrived**. **Expect:** a panel with "What is this visit?", **New Appt** chosen, and 8 steps. ✔
- [x] **3.2** Under "3. Blood Sample", pick **HbA1c**, then **RFT**, in the **+ which tests?** list. **Expect:** "2 tests · … to collect" with a total of ₹1,200. ✔
- [x] **3.3** Press **Check in only**. **Expect:** "✓ LT01 Arjun Fullday checked in · 8 stops · ~58 min · 2 lab test(s) to bill on the Bill tab". ✔
- [x] **3.4 Lab → Collection.** **Expect:** LT01 shows "💰 Waiting for reception to clear payment" and no **Start collection** button. ✔
- [x] **3.5 Reception → Bill tab**, open LT01. **Expect:** HbA1c ₹500, RFT ₹700, total ₹1,200, Draft. ✔
- [x] **3.6** Mode **Cash**, press **Full**, then **Take payment & print**. **Expect:** "Payment taken. Bill LT/… made final.", Paid ₹1,200, Amount Due ₹0, a receipt number LTR/…, and the bill PDF opens. ✔
- [x] **3.7 Nurse → Vitals.** Call LT01, enter weight, height, BP and pulse, save. **Expect:** LT01 moves to Done. ○
- [x] **3.8 Lab → Collection.** Press **Start collection**. **Expect:** "✓ LT01 Arjun Fullday — drawing" and a **Print sample labels** box with two tubes: Serum `L…-S` for RFT and Whole Blood EDTA `L…-W` for HbA1c. ✔
- [x] **3.9** Close the box and press **Send to lab**. **Expect:** the card reads "Sent to lab". ✔

  Closed the labels box too early? Click the patient's card and press **🏷 Print labels** to open it again, even after sending.

- [x] **3.10 Lab Admin → Processing.** Press **Mark sample received**. **Expect:** "✓ … — sample received". ✔
- [x] **3.11** Press **Start processing**. **Expect:** "✓ … — processing". ✔
- [x] **3.12** Open the card. Type HbA1c **8.2**, open RFT and type Creatinine **1.1**. Press **✓ Save 2 results**. **Expect:** "🧪 2 results saved for LT01 Arjun Fullday — the doctor sees them as labs now". If you save only HbA1c first, it says "still waiting for RFT" and the order stays open. ✔ (run on LT07)
- [x] **3.13 Dr E2E Rahul** → doctor station. **Expect:** LT01 under "In pipeline" with "✓ Ready", HbA1c 8.2 and Creatinine 1.1. Open LT01. **Expect:** Reports "✓ ready", and under **Labs & graphs** HbA1c 8.2 % (4 - 6) and Creatinine, Serum 1.1 mg/dl (0.7 - 1.3), both "Today's visit". **E2E MO** → MO station. **Expect:** LT01 shows "HbA1c 8.2" and "✓ Reports complete". ✔

---

## 4. Reception

Login **E2E Reception**.

**Payment**

- [x] **4.1** Bill tab → **LT02**. **Expect:** HbA1c ₹500, Lipid ₹600, total ₹1,100, Draft. ✔
- [x] **4.2** Before choosing a mode, **Expect:** **Take payment** is disabled. ✔
- [x] **4.3** Mode **Cash**, **Full**, **Take payment & print**. **Expect:** final bill, receipt, due ₹0. At Collection, LT02 now has **Start collection**. ✔

**Lab-only visits**

- [x] **4.4** Arrivals → **LT16** has a "Lab only" tag. Press **Arrived**. **Expect:** 5 steps: Lab Billing, Check-in, Lab Collection, Lab Processing, Report Upload, and no consultation. ✔
- [x] **4.5** Press **Check in only**. **Expect:** LT16 moves to "On the floor". ○
- [x] **4.6** **LT17** → **Change to lab only**. **Expect:** a box naming the patient: they leave Dr Rahul's queue, lab stops are added, and any consultation fee on a draft bill is removed. ✔
- [x] **4.7** Confirm. **Expect:** "LT17 Qadir Changetolab is now lab only." and the row reads "1/5 · next: Lab Billing". ✔
- [x] **4.8** Doctor → My patients. **Expect:** LT17 is gone. ○

**Home sample on the day**

- [x] **4.9** **LT14** → **Home sample**. **Expect:** two choices, "Collected at home" and "Not collected — the patient gives the sample at GHM", with a note. ✔
- [x] **4.10** Choose "Collected at home", Collected by **Harwinder**, **Paid at home**, amount **500**, mode **Cash**, time empty. Press **Save**. **Expect:** the row reads "Sample: Collected at home … (Harwinder)" and "Payment: Paid at home (reported) ₹500 · Cash". ○

---

## 5. Sample collection

Login **E2E Lab**, page Collection.

- [ ] **5.1** Open **LT02** (reset first). **Expect:** payment waiting, no Start button, and cancel buttons for HbA1c, Lipid and "Cancel all 2 tests". ✔
- [x] **5.2** **LT03** → **Start collection**. **Expect:** "✓ LT03 Charan Tocall — drawing" and the labels box with Serum (Lipid) and Whole Blood EDTA (HbA1c). ✔
- [ ] **5.3** In the labels box, each test says "machine not chosen". **Expect:** you can choose **cobas e 411** or **No machine – run by hand**, tick **Use this machine next time**, and use **Change a test's tube**. ✔
- [x] **5.4** Press **Print 2 labels**. **Expect:** the print window with two stickers, each with a barcode, name and tests. ○
- [x] **5.5** **Send to lab**. **Expect:** "— sample sent"; the card reads "Sent to lab". ✔
- [x] **5.6** **LT04** → open → **Cancel start**. **Expect:** it goes back to ready for collection. Press **Start collection** again. ✔
- [x] **5.7** **LT04** → **⏸ Send · patient on break**. **Expect:** "⏸ … — sample sent, on break. Their wait starts when they are back at vitals". ✔
- [x] **5.8** Open **LT24** (HealthRay case). **Expect:** "Sample not taken", "Checked in · nothing drawn yet", case LT-HR-1 with HbA1c and Fasting Blood Sugar, a progress list and **Start collection**. ✔
- [x] **5.9** Before payment, press **Start collection** on LT24. **Expect:** refused with "lab payment is not cleared". Then as E2E Reception take the ₹600 on LT24's bill, and as E2E Lab take LT24 through Start collection. The labels box asks for a tube for Fasting Blood Sugar, because none is set up: untick **Use this tube next time**, then choose **Sample F (name pending)**. Continue with **Send to lab** (this also records the collection), received and processing. Press **Results done — ready to upload**: for a hospital case the result boxes appear only after this. Type HbA1c **7.1** and Fasting Blood Sugar **110**, then **✓ Save 2 results**, then **✓ Mark done**. **Expect:** each progress line gets a time; **Reported** gets its time only from **Mark done**. ○

---

## 6. Outside lab

- [x] **6.1** Collection → **LT10** → **📮 Send to outside lab**. **Expect:** "✓ … — sent outside" and LT10 in **Outside reports pending**. ✔
- [x] **6.2** Open **Outside reports pending**. **Expect:** LT11 is there, sent 3 days ago. ✔
- [x] **6.3** **LT11** → **Upload report**, choose any PDF under 5 MB. **Expect:** "📤 …'s outside report uploaded — it stays here as done for today", with View and Replace. ✔

---

## 7. Home collection

Collection → **Home collection** tab. Leave the date as it opens, **today**: it is the day the sample is collected, for appointments tomorrow.

- [x] **7.1** **LT12** → **🏠 Collect**, then **🏠 Collected at home** in the box. **Expect:** "🏠 … — sample collected at home", status Collected. ✔
- [x] **7.2** **LT12** → Undo. **Expect:** "Undo the home collection?", then "Collection undone for …". ✔
- [x] **7.3** **LT13** → **Refused**. **Expect:** a box "Mark home collection as refused". Press **Mark as refused**. **Expect:** "… marked as refused home collection". ✔
- [x] **7.4** **LT13** → **Withdraw refusal**. **Expect:** it returns to pending. ✔
- [ ] **7.5** After a reset, and before step 4.10: keep today's date. **Expect:** LT14 shows only after turning on **Include same-day pending**. Once 4.10 records LT14 as collected at home, it is no longer pending and does not show. ✔

---

## 8. Processing and results

> The Lab 2 screen changed on 22 Dec 2026. Use `109-LAB-2-TEST-GUIDE.md` for this section.

Login **E2E Lab Admin**, page Processing.

- [ ] **8.1** **LT05** → **Mark sample received** → **Start processing**. **Expect:** both messages name the patient. ✔
- [ ] **8.2** **LT07** → open, type only HbA1c `8.2`, **✓ Save 1 result**. **Expect:** "🧪 1 result saved for LT07 Gita Processing — still waiting for Lipid Profile, RFT", and the order stays in processing. ✔
- [ ] **8.3** Add Total Cholesterol `250` and Creatinine `1.1`, then save. **Expect:** 250 is marked HIGH, the message says the doctor sees them as labs now, and the order moves to uploaded. An order closes when **every test** has at least one value; empty fields inside a test do not hold it. ✔
- [ ] **8.4** **LT08** → **📤 Upload report**, choose a PDF. **Expect:** "📤 LT08 Harish Ready's report uploaded — MO and doctor now see "Results ready"". ✔
- [ ] **8.5** **LT09** → open. **Expect:** View uploaded report, Copy link, WhatsApp, Replace, Remove report. ✔
- [ ] **8.6** **LT09** → **Remove report**. **Expect:** a box saying the file is deleted and cannot be undone. Confirm. **Expect:** "🗑 … report removed — upload the correct one when ready", and the order is back at "Results ready". ✔
- [ ] **8.7** On LT08's card press **Upload report** and choose a file over 5 MB. **Expect:** "Report is larger than 5 MB — nothing was uploaded". The pane gives the same message. ✔

---

## 9. Report release before payment

> The Lab 2 screen changed on 22 Dec 2026. Use `109-LAB-2-TEST-GUIDE.md` for this section.

Patient **LT15**, whose bill is unpaid.

- [ ] **9.1** Lab Admin → Processing → open **LT15**. **Expect:** "💰 PAYMENT PENDING … The report can't be uploaded until it is paid, unless an admin approves releasing it." ✔
- [ ] **9.2** Press **Ask admin to release**, click in the reason box, type `Needed today`, press **Send request**. **Expect:** "PAYMENT PENDING · WAITING FOR APPROVAL". ✔
- [ ] **9.3** Reset, open the box again and press Esc. **Expect:** only the box closes; LT15 stays open. ✔
- [ ] **9.4** **Report release** tab, or as admin `/desk-requests` → Report release. **Expect:** LT15, "Payment pending", your reason, Approve and Reject. ✔
- [ ] **9.5** **Approve** → **Approve release**. **Expect:** "Report release approved for LT15 Omkar Release". ✔
- [ ] **9.6** Open LT15 and upload a PDF. **Expect:** "APPROVED TO RELEASE" and the upload works. ✔
- [ ] **9.7** Reset, ask again, then **Reject**. **Expect:** the lab sees the refusal and can ask again. ○

---

## 10. Analyzer results

> The Lab 2 screen changed on 22 Dec 2026. Use `109-LAB-2-TEST-GUIDE.md` for this section.

A small program pretends to be the cobas analyzer. Keep the API running and use another terminal. First get today's tube numbers, because they change at each reset:

```bash
node e2e/manual/analyzer.mjs tubes
```

Below, `TUBE25` and `TUBE26` are the tubes of LT25 and LT26. Code 820 is TSH (normal 0.27–4.2, critical above 50). Code 21 is FT4 (normal 0.93–1.7).

| Step            | Command                                                     |
| --------------- | ----------------------------------------------------------- |
| Online          | `node e2e/manual/analyzer.mjs online`                       |
| Scan            | `node e2e/manual/analyzer.mjs scan TUBE25`                  |
| QC run          | `node e2e/manual/analyzer.mjs qc PCCC1 820=1.26`            |
| Normal result   | `node e2e/manual/analyzer.mjs result TUBE25 820=2.5 21=1.1` |
| Critical result | `node e2e/manual/analyzer.mjs result TUBE26 820=61 21=0.40` |
| Rerun           | `node e2e/manual/analyzer.mjs rerun TUBE26 820=58`          |
| Unknown tube    | `node e2e/manual/analyzer.mjs result L99999-S 820=3.1`      |
| Unknown code    | `node e2e/manual/analyzer.mjs result TUBE25 999=5`          |

Open Lab Admin → Processing → **Analyzer results**.

- [ ] **10.1** Before any QC or online command. **Expect:** "LT Lab PC offline" and "No QC run today — run QC before verifying". ✔
- [ ] **10.2** Run Online and QC. **Expect:** LT e411 "Connected", and the QC view lists PCCC1 TSH 1.26. ✔
- [ ] **10.3** Scan TUBE25, then `scan L99999-S`. **Expect:** the Scans view shows "Order sent", then "No order found". ✔
- [ ] **10.4** Send the normal and critical results. **Expect:** LT25 Normal, Normal; LT26 TSH "Critical high", FT4 "Low", and "1 critical". ✔
- [ ] **10.5** Send the rerun. **Expect:** TSH 58 with "Rerun · 1 earlier"; opening it shows 61 "replaced by a rerun". ✔
- [ ] **10.6** Send the unknown tube and code. **Expect:** "Could not match (2)" with "No tube with barcode L99999-S" and "No active mapping for host code 999". ✔
- [ ] **10.7** Tick LT25's tube → **Verify**. **Expect:** a box with tube, name, Health ID and both values. Confirm. **Expect:** "2 results verified for LT25 Yash Analyzer. Every test on the order has a result — report marked complete." ✔
- [ ] **10.8** Do the same for LT26. **Expect:** the box marks TSH 61 "Critical high" and says "1 of these values is critical. Check the sample and tell the doctor." Confirm. ✔
- [ ] **10.9** On the unknown tube press **Link to patient**. **Expect:** a patient search and "The results go to review, not straight to the record". ✔ Pick LT26 and its order, **Link tube**. ○
- [ ] **10.10** **Ignore code 999**. **Expect:** a box saying later results with this code are dropped and that it can be undone in Settings. ✔ Confirm. ○
- [ ] **10.11** **Reject** a result. **Expect:** a reason is required. ✔ Confirm. **Expect:** it never reaches the patient. ○

---

## 11. Machine, Echo and X-Ray stations

- [ ] **11.1 Machine Tech**, Machine station. **Expect:** LT20 waits under both ABI and VPT. ✔
- [ ] **11.2** ABI → **Start test**. **Expect:** "LT20 Tara Machines — in progress". ✔
- [ ] **11.3** Open it → **Cancel start — free the patient for other stations**. **Expect:** back to waiting. Start again. ○
- [ ] **11.4** Upload a PDF under "Upload the report". **Expect:** "LT20 Tara Machines's report filed", and ABI moves to Done today. ✔
- [ ] **11.5** VPT → Start, type a value, **✓ Save 1 result**. **Expect:** the test is filed without a PDF. ✔ (run on ABI)
- [ ] **11.6** **Report** tab. **Expect:** "Machine Room report" with today's counts and **Download Excel**. ✔
- [ ] **11.7 X-Ray Tech**: LT21 → Start test → open. **Expect:** the values form opens with no error. Type a value and save, or upload a PDF. **Expect:** the test is filed. ✔
- [ ] **11.8 Echo Tech**: the same for LT21's 2D Echo. Do the X-Ray first, because Echo waits for it. ✔
- [ ] **11.9** A patient without vitals. **Expect:** Start is blocked with "Vitals not recorded yet — the patient goes to vitals first". ✔

---

## 12. MO and consultant

- [ ] **12.1 E2E MO** → MO station. **Expect:** each patient in the pipeline shows the lab stage, such as "waiting on payment", "being drawn at Lab 1 now", "on the analyser". ✔
- [ ] **12.2** Open "Passed on / closed" → **LT27**. In Tests keep **Today — lab now**, pick **RFT** and **2D Echo**, press **Confirm →**. **Expect:** a box naming LT27, the tests, and Today / Tomorrow / Next visit. ✔
- [ ] **12.3** **Order for Today**. **Expect:** "✓ … tests ordered — sent to reception" and the tests listed under "Just ordered · payment pending". ✔
- [ ] **12.4** Reception's Bill tab. **Expect:** LT27 has the ordered tests to pay. ○
- [ ] **12.5** On an ordered test use **Change date**, **+ Staff note** and **✕ Cancel RFT**. **Expect:** each change shows on the list. ○
- [ ] **12.6** Order **2D Echo and X-Ray together** for LT27. **Expect:** LT27 shows at both the Echo and the X-Ray station. ✔
- [ ] **12.7 Dr E2E Rahul** → doctor station. **Expect:** LT20, LT21 and LT27 under "Results ready — waiting for me", the rest in pipeline. ✔
- [ ] **12.8** Open LT21. **Expect:** sections including Labs & graphs, Tests and Reports. ✔ Order a test under **Tests**. **Expect:** it appears at reception for payment. ○

---

## 13. Cancel, urgent cancel and restore

Reset first.

- [ ] **13.1 Not paid.** Lab → Collection → **LT02** → **Cancel all 2 tests**, choose a reason. **Expect:** "✕ All 2 tests cancelled for LT02 Bina Unpaid". ✔
- [ ] **13.2 Restore.** **Cancelled** tab → LT02 → **Restore** → **Restore test**. **Expect:** "HbA1c, Lipid Profile restored for LT02 Bina Unpaid", and LT02 is back in the queue. ✔
- [ ] **13.3 Paid, not collected.** **LT18** → **Cancel RFT**, choose a reason. **Expect:** "RFT cancelled … Refund request raised for ₹700 on bill … — waiting for admin approval". HbA1c stays. ✔
- [ ] **13.4** Cancelled tab → LT18. **Expect:** no Restore button, with the reason and "order the test again". ✔
- [ ] **13.5 Admin** → `/desk-requests` → Billing requests. **Expect:** LT18's ₹700 refund with Approve and Reject. ✔ Approve it. **Expect:** it goes to reception for payout. ○
- [ ] **13.6 Collected, from Collection.** Lab → **LT05** → **Request urgent cancellation**. **Expect:** "The sample is already collected. No refund unless an admin approves…". Choose a reason, **Send to admin**. **Expect:** "Cancellation requested — waiting for admin" and **Withdraw request**. ✔
- [ ] **13.7 Admin** → `/desk-requests` → Test cancellations → LT05 → **Answer**. **Expect:** Paid ₹700, charge −₹70, refund ₹630. ✔
- [ ] **13.8** Press **Approve and cancel test…** with no note. **Expect:** "Write a short note for the record — at least 3 characters". ✔
- [ ] **13.9** Add a note, approve, **Confirm**. **Expect:** status Approved, "Kept ₹70 · refund ₹630" and a credit note LTC/…. ✔
- [ ] **13.10 Collected, from Processing.** Lab Admin → **LT19** → **Cancel HbA1c**. **Expect:** an extra box, "Sample already taken", with ₹500 refund. **Yes, cancel HbA1c**. **Expect:** cancelled, with a ₹500 refund request and no red error. ✔

Compare 13.9 and 13.10: Collection keeps a charge after collection, Processing refunds in full. Check that this is what you want.

---

## 14. Patient app requests and GHM

- [ ] **14.1** Lab Admin → Collection → **Lab requests**. **Expect:** LT22 HbA1c + RFT at ₹1,200, LT23's date change, and LT22's Ultrasound. ✔
- [ ] **14.2** **LT22** → **Approve**. **Expect:** a box with the address, price and collection day. **Approve & add to Home**. **Expect:** it leaves the waiting list. ✔ LT22 is in the Home tab on that day. ○
- [ ] **14.3** **LT23** → **Approve**. **Expect:** it is approved straight away, with no confirm box. ✔ LT23 is in the Home tab on the new day. ○
- [ ] **14.4** Ultrasound → **Accept**. **Expect:** "The patient sees it as accepted in the app. It is not booked on /ghm." ✔
- [ ] **14.5** Reset and use **Reject** / **Decline** on each. **Expect:** it leaves the waiting list. ○
- [ ] **14.6** OBT login → `/ghm`. **Expect:** LT patients listed, with a **Home collection / lab date** column. ✔
- [ ] **14.7** Set a home collection date on LT12. **Expect:** LT12 moves to that day in the lab's Home tab. ○

---

## 15. Lab settings

Login **E2E Lab Admin** or admin.

- [ ] **15.1** `/settings/lab`. **Expect:** Label layout, Sample types, Reports → sample type, Tests → sample type, Analyzers, Tests → machine, Bridges, Analyzer models, Codes & ignored codes, Code coverage. ✔
- [ ] **15.2** Label layout: change the font size, **Show preview**. **Expect:** the sample sticker changes. ○
- [ ] **15.3** Tests → machine: set HbA1c to "No machine", save. At LT03's collection, **Expect:** HbA1c no longer asks for a machine. ○
- [ ] **15.4** Codes & ignored codes: undo code 999 from 10.10. **Expect:** it is no longer ignored. ○
- [ ] **15.5** `/settings/tests`. **Expect:** the test catalogue with station, result fields and price. ✔

Details of each setting: `104-LAB-SETTINGS-GUIDE.md` and `107-LAB-TEST-MACHINES.md`.

---

## 16. Things that must be refused

- [ ] **16.1** Collection cannot start an unpaid order (5.1). ✔
- [ ] **16.2** Login lab: `/giniflow/station/lab/processing` does not open. The server also refuses the processing step with "The collection room does not own this step — it belongs to the other lab room". ✔
- [ ] **16.3** Login lab cannot remove an uploaded report: "Insufficient permissions". ✔
- [ ] **16.4** A nurse cannot move a lab order: "Insufficient permissions". ✔
- [ ] **16.5** An unpaid home-collection report cannot be uploaded without approval (9.1). ✔

---

## 17. Known issues

The eight problems found while preparing this guide were fixed on 19 Dec 2026, and the steps above show the fixed behaviour. Two things to know:

- **Older combined machine orders are not split.** Orders made before the fix with tests for two machines, such as 2D Echo + X-Ray, still show only at the first station. Cancel the missing test and order it again.
- **Refunds after collection differ by screen.** See the note under section 13.

---

## 18. What this copy cannot test

- HealthRay sync, WhatsApp, the patient app and SMS: outside calls are blocked. LT22, LT23 and LT24 are made-up rows standing in for them.
- A real analyzer or lab PC: use `103-LAB-BRIDGE-SETUP-AND-ROLLOUT.md` for that.
- A real label printer: check sticker size and barcode scanning on the printer itself.
- Real file storage: reports are kept in a local folder.
- "Listen only" analyzers: the Testing view stays empty. See `105-LAB-BRIDGE-LISTEN-ONLY.md`.
