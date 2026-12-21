# 107 — Which machine runs each test, and automatic orders by barcode

The cobas c 311 and e 411 read the tube barcode, ask Scribe what to run and start those tests by
themselves. Related: `102` (labels), `103` (rollout), `104` (settings), `106` (HealthRay on the lab PC).

## How it works

1. **Collection.** Start collection prints the label, e.g. `G22737-S`. Scribe keeps the tube's tests.
2. **Scan.** The tube is loaded. The analyzer reads the barcode and asks the lab PC what to run.
3. **Order.** Gini Lab Bridge asks Scribe, which replies with that machine's test codes only.
4. **Run.** The analyzer runs them. The same tube can then go to the other machine.
5. **Result.** It returns through the lab PC to Lab station → Analyzer results.
6. **Verify.** The lab admin verifies it, and only then does it reach the patient's record.

Printing sends nothing to a machine; the scan does. The barcode holds only the tube number, so tests
added or cancelled before the scan are handled correctly.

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
- Machines are stored by model, so replacing an analyzer with the same model needs no new setup.

## At collection

The **Print sample labels** dialog shows each test's machine and lists tests with none. Staff can
choose a machine or **No machine – run by hand**, optionally for next time too. They can also print
and choose later from **Print labels**, without printing again.

## Scans

Lab station → Analyzer results → **Scans** lists each scan and what was sent.

| Status              | Meaning                                                                           |
| ------------------- | --------------------------------------------------------------------------------- |
| Order sent          | The machine got its tests                                                         |
| Scanned again       | Same tube on the same machine. The tests were sent again, so they may run twice   |
| Machine not chosen  | Those tests were not sent. Choose a machine in Print labels, then scan again      |
| Nothing to run here | No test on this tube belongs to this machine                                      |
| No order found      | The barcode is not a Scribe tube                                                  |

A second request within 2 minutes is treated as the analyzer's own retry and is not marked. While the
lab PC is offline it answers from its saved copy, and those scans are not listed.

## Switching on

1. Run `2027-03-17_lab_test_machines.sql` **before** deploying the API and worker. Label printing and
   order lookup both read the new tables.
2. Settings → Lab → Tests → machine: the lab confirms the list.
3. The lab PC runs app 0.6.0 in **Live** mode, with a two-way cable.
4. Start with the **e 411**, at a quiet time. Settings → Lab → Analyzers → **Host query**. The Roche
   engineer turns on the analyzer's order request to the host.
5. Run one QC, then one tube with a known order. The tests on the analyzer must match Scribe.
6. Repeat for the c 311.

**Rollback:** set that analyzer back to **Results only**. Tests are then chosen on the analyzer, and
results still arrive.
