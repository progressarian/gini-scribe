# Data incident response

Draft for review by the hospital's lawyer. Fill in the names before relying on it.

Use this when patient data may have been seen, changed, lost or stolen, or when a system, password or key may be compromised. A suspicion is enough to start.

## Owners

| Role                                                | Person        | Phone |
| --------------------------------------------------- | ------------- | ----- |
| Incident lead (decides and reports)                 | _to be named_ |       |
| Technical lead (contains and investigates)          | _to be named_ |       |
| Grievance Officer (patients, support@ginihealth.in) | _to be named_ |       |
| Lawyer                                              | _to be named_ |       |

## Deadlines

| When                        | What                                                                                             | Who           |
| --------------------------- | ------------------------------------------------------------------------------------------------ | ------------- |
| Straight away               | Tell the incident lead; write down the time it was noticed                                       | Anyone        |
| Within 6 hours of noticing  | Report a cyber incident to CERT-In: incident@cert-in.org.in, 1800-11-4949                        | Incident lead |
| Without delay               | Tell the Data Protection Board and affected patients (once these DPDP duties apply, 13 May 2027) | Incident lead |
| Within 72 hours of noticing | Send the Board the detailed report                                                               | Incident lead |

Don't wait for a full investigation before the 6-hour report. Send what is known and add to it later. Confirm current contacts at cert-in.org.in.

## Steps

1. **Record.** Time noticed, who noticed, what was seen. Keep one running log with times.
2. **Contain.** Disable affected accounts, end sessions, and take the affected service offline if needed.
3. **Preserve.** Export Railway, Supabase and GitHub logs before they expire. Don't delete or rebuild a machine before copying evidence.
4. **Rotate.** Change every secret the affected system could read: database, Supabase, AI providers, MSG91, HealthRay, session signing and GitHub. The Aadhaar key needs a re-encryption plan first; changing it alone makes stored numbers unreadable.
5. **Scope.** Which patients, what data, and what period. Settings → Privacy → Record access shows which staff accounts opened which records. It does not show direct database access, searches, lists or exports.
6. **Report.** Follow the deadlines above.
7. **Tell patients.** In plain words: what happened, what data, what it may mean, what we did, what they can do, and how to contact us.
8. **Learn.** Within two weeks, write down the cause, the fix and who owns each remaining action.

## Logs

CERT-In expects system logs to be kept for 180 days in India. Railway and Supabase plans may keep them for less. Check the plan, and set up an export if needed.
