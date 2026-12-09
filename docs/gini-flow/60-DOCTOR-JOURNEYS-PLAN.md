# 60 — Dr Katyal's floor journeys

Status: Flow A and Flow B built (2026-10-06). Tests: `e2e/giniflow/G60-katyal-flow-a.spec.js`, `G61-echo-referral.spec.js`.

Two routes for Dr Rahul Katyal's patients that today's journey model cannot follow on its own:
nothing in routing depends on the booked doctor (only the samples-only `LAB_ONLY_DOCTOR`).

## Decisions (hospital, 2026-10-05)

| #   | Decision                                                                                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | Only Dr Rahul Katyal. Named once in `shared/` (like `LAB_ONLY_DOCTOR`), matched on the appointment's doctor name.                                                 |
| K2  | Dr Katyal orders tests in Scribe (Consultant station).                                                                                                            |
| K3  | An echo referral has **two** same-day HealthRay appointments: one under Dr Katyal (the echo) and one with the referring doctor (Dr Beant, Dr Simran, Dr Bansal…). |
| K4  | Staff work these patients on the Scribe stations (vitals, echo, Rx, pharmacy).                                                                                    |
| K5  | Every same-day pair (a Dr Katyal appointment + another consultant's appointment) is an echo referral — no booking-type check.                                     |
| K6  | In an echo referral, vitals are never held for the echo: the patient can do vitals before or after it. The referring doctor still waits for the echo report.      |

## Flow A — Dr Katyal's own patients

Reception (appointment + billing) → Vitals → **Dr Katyal** (no Chief Endocrinologist step) →
if tests: **Reception (test payment)** → Lab / machine → reports uploaded → **back to Dr Katyal**
→ Rx explain → Pharmacy → exit.

| Gap today                                                                                                             | Change                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The route has the Chief step unless reception picks "Consultant Only" by hand                                         | A visit whose only consult appointment is Dr Katyal's gets a plan without `mo_assessment`; vitals then goes straight to `ready_for_doctor` (existing `planSkips` path).                                                                  |
| When a consultant orders tests the patient stays `with_doctor`, so the lab refuses the draw; only lab steps are added | The consultant's `orderTests` releases the patient the way the MO path does (back to waiting for the doctor, tests pending) and inserts machine steps as well as lab steps. Reception's Payments tab and the payment gate are unchanged. |
| "Back to Dr Katyal after reports" is implicit                                                                         | The board card and the patient tracker say "Back to Dr Katyal — reports in" once the ordered tests are reported. Superseded: tests no longer hold his patients (see "Tests are optional" below).                                         |

### Tests are optional for every consultant (2026-12-01)

Originally only Dr Katyal ("Runs own floor"). Extended to every doctor and MO: the hospital
wants all of them able to prescribe without waiting for labs.

- A separate per-consultant setting, "Prescribe before lab results" (`doctors.tests_optional`,
  migration `2026-12-01_doctor_tests_optional.sql`, default on). "Runs own floor" still implies it.
- A visit is test-optional unless its assigned consultant (or, if unassigned, the booked one) has
  the setting off. Reassigning to such a consultant restores the hold.
- The MO side follows the same rule: the MO can call the patient in (`with_sd`) with tests
  pending; the MO queue shows them under "Waiting for me" with "Lab pending · N tests" instead of
  "Awaiting results".
- When a result arrives after the prescription (order uploaded/reported, or a `lab_results` row
  for the visit's order or same-day HealthRay case), the worker (`labResultAlerts.js`, every 2 min)
  raises a bell notification to the visit's consultant, MO (`assigned_sd_id`) and whoever
  finalized. It is critical when a result is flagged critical, and resolves once the prescription
  is amended after the result, or after 30 days.
- The doctor station's "Earlier visits" list (new reports on a past prescription) now covers every
  consultant, limited to the last 30 days.

Original rules, unchanged:

- The visit's doctor is its assigned consultant, or the booked one if nobody is assigned.
- The consultant can call the patient in with tests pending, unless the patient is at a lab or machine station at that moment.
- After finalize the patient can go to Rx explain, pharmacy and exit; unfinished tests stay pending.
- Pending tests stay on the lab and machine queues on later days. Late results are dated by the day they were collected or run.
- The prescription can be edited on a later day until a newer prescription exists.

## Flow B — echo referral

Appointment under Dr Katyal (echo) + same-day appointment with the referring doctor →
**Echo** and **Vitals** (either order) → echo report uploaded → **report collected at Rx** → **referring doctor** →
Rx explain → Pharmacy → exit.

| Gap today                                                                          | Change                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Two same-day appointments collapse into one visit; the sync keeps the first doctor | Detect the pair: a Dr Katyal appointment plus another consultant's appointment the same day. The visit's doctor is the **referring** doctor; Dr Katyal's echo becomes a test step.                                       |
| Echo demands vitals first                                                          | An "Echo referral" visit type whose vitals step comes after the echo; echo's vitals check is skipped on this route.                                                                                                      |
| Rx only does prescription → pharmacy                                               | A "Hand over echo report" action at Rx for a reported echo before the doctor: the patient goes on to the referring doctor (Chief step as that doctor's patients normally have it). After that doctor, Rx works as today. |
| The echo test is billed under Dr Katyal                                            | Unchanged — billing follows the HealthRay bill; only routing changes.                                                                                                                                                    |

Other tests ordered on either route follow the same rule as everywhere: reception payment first,
then the station, then the report.

## Not changing

- No other doctor's routing changes.
- The status chain keeps its order; no new statuses.
- HealthRay stays authoritative for appointments and completion.

## As built

- `shared/directConsult.js`: Dr Katyal's name rule (`consultsDirect`, SQL `directConsultSql`) and
  the consult-side helpers reception and the server share (`withoutChief`).
- Flow A: `journey.ensurePlan` / `checkInWithJourney` drop the Chief steps for his visits;
  reception defaults to "Consultant Only" and greys out the other choices; `moStation.orderTests`
  releases his patient from `with_doctor` to `ready_for_doctor` and adds machine steps (and no
  blood-sample step for a machine-only order); the board card reads "Waiting for reports · then
  back to …" / "Back to … · reports in".
- HealthRay guard (2026-10-06): Dr Katyal consults in Scribe, not HealthRay, so the appointment
  sync may only write `no_show` / `cancelled` for his visits (`appointmentSync.js`,
  `DIRECT_CONSULT_HEALTHRAY_WRITES`). A HealthRay "completed" can no longer move his patient past the
  Scribe consult to the Rx desk. Tests: G60 #7–8.
- Flow B: migration `2026-11-07_echo_referral_visits.sql` (`echo_referral`,
  `echo_handed_over_at`, `echo_handed_over_by`). The appointment sync flags the pair and points the
  visit at the referring doctor's appointment and doctor, and ignores Dr Katyal's appointment for
  status. Echo steps go first (`echoFirst`, also after `placeTestsBeforeDoctors`); the echo starts
  without vitals; the vitals queue no longer holds the patient for the echo (changed 2026-10-09: the
  floor was leaving referrals unseen for an hour while the echo queue was busy). The Rx desk's
  "Hand over report" (`rxStation.handOverEchoReport`, refused until every echo order is reported)
  stays; the doctors' "awaiting results" hold keeps the referring doctor from calling them early.
