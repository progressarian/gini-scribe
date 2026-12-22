# 107 — Which machine runs each test, and automatic orders by barcode

Printing a tube's label sends its tests to the cobas c 311 or e 411. The machine can also read the
barcode and ask Scribe what to run. Related: `102` (labels), `103` (rollout), `104` (settings), `106` (HealthRay on the lab PC).

## How it works

1. **Collection.** Start collection prints the label, e.g. `G22737-S`. Scribe keeps the tube's tests.
   Printing also sends that machine's test codes to it, usually within a second or two.
2. **Scan.** The tube is loaded and the analyzer reads the barcode. It already holds the order.
3. **Order.** If it has no order, or is set to always ask, it asks and Scribe replies with the codes.
4. **Run.** The analyzer runs them. The same tube can then go to the other machine.
5. **Result.** It returns through the lab PC to Lab station → Analyzer results.
6. **Verify.** The lab admin verifies it, and only then does it reach the patient's record.

The barcode holds only the tube number.

## Orders sent at printing

- Adding a test sends nothing. The order goes when the label is printed.
- Reprinting with the same tests sends nothing. If the tests changed, all tests without a result go again.
- An order whose tests were all cancelled before it was sent is dropped. A test cancelled **after** it was
  sent stays on the machine: remove it there.
- If the machine does not answer, the lab PC tries 10 times with growing gaps, then the order shows
  **Not sent**. An order older than 12 hours is never sent by itself.
- Whole blood, "Other" tubes and other machine makes are not sent at printing.
- Lab station → Analyzer results → **Orders sent** lists every order, with the reason when it did not go
  and a **Send again** button.

Turn on **Ignore host orders for samples with already existing 1st results** on the c 311, so a repeated
order never runs a finished test again.

## Is the machine connected?

The lab PC app (Overview) and Scribe (Analyzer results, Settings → Lab → Analyzers) show the same status:

| Status                                | Meaning                                                                            |
| ------------------------------------- | ---------------------------------------------------------------------------------- |
| Machine connected                     | The machine has answered. The time of its last answer is shown                     |
| Not heard yet / machine not heard yet | The port is open but the machine has not spoken since the bridge started           |
| Not answering / Machine not answering | The bridge sent something and got no reply. Check host communication and the cable |
| Port problem                          | The port could not be opened                                                       |

The status changes when something is sent or received, so a quiet machine keeps its last status.

The app's **Activity** page lists each order given to a machine in the last 7 days: time, machine, tube,
tests with codes, and status (sent, not sent with the reason, results received). Below it is the log.

## Which machine a test goes to

The first one that is set wins:

1. the choice made at collection for this case
2. the machine set in **Settings → Lab → Tests → machine**
3. the machine that has a code for the test ("From codes")
4. otherwise no machine: staff are asked at collection, and the test is not sent anywhere

- A panel can use two machines when its result fields have codes on different ones.
- If one result field has a code on two machines, Scribe asks instead of choosing.
- **No machine** means the test is run by hand. It is not asked again.
- A machine set for a test still needs a code in **Codes & ignored codes**; the page warns when it is missing.
- The c 311 works out codes 961–968 itself and drops an order that asks for one (alarm 111-005), so
  Scribe reads them as results but never orders them. VLDL (963) orders Triglyceride (781); TIBC (961)
  orders Iron (661) and UIBC (779).
- Machines are stored by model, so replacing an analyzer with the same model needs no new setup.

## At collection

The **Print sample labels** dialog shows each test's machine and lists tests with none. Staff can
choose a machine or **No machine – run by hand**, optionally for next time too. They can also print
and choose later from **Print labels**, without printing again.

## Scans

Lab station → Analyzer results → **Scans** lists each scan and what was sent.

| Status              | Meaning                                                                         |
| ------------------- | ------------------------------------------------------------------------------- |
| Order sent          | The machine got its tests                                                       |
| Scanned again       | Same tube on the same machine. The tests were sent again, so they may run twice |
| Machine not chosen  | Those tests were not sent. Choose a machine in Print labels, then scan again    |
| Nothing to run here | No test on this tube belongs to this machine                                    |
| No order found      | The barcode is not a Scribe tube                                                |

A second request within 2 minutes is treated as the analyzer's own retry and is not marked. While the
lab PC is offline it answers from its saved copy, and those scans are not listed.

## Switching on

1. Run `2027-03-17_lab_test_machines.sql` and `2027-03-21_lab_analyzer_order_sends.sql` **before** deploying the API and worker. Label printing and
   order lookup both read the new tables.
2. Settings → Lab → Tests → machine: the lab confirms the list.
3. The lab PC runs app 0.7.2 in **Live** mode, with a two-way cable. Older versions still answer scans but
   send nothing at printing.
4. Start with the **e 411**, at a quiet time. Settings → Lab → Analyzers → **Host query**. The Roche
   engineer turns on the analyzer's order request to the host.
5. Run one QC, then one tube with a known order. The tests on the analyzer must match Scribe.
6. Repeat for the c 311.

**Rollback:** set that analyzer back to **Results only**. Tests are then chosen on the analyzer, and
results still arrive.
