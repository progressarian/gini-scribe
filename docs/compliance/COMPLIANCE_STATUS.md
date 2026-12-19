# Compliance status

As of 18 December 2026. This is an engineering summary, not a certificate or legal advice.

**The platform should not be called DPDP compliant yet.** The access fixes below protect patients only once they are deployed, and the remaining open items need the new app version and hospital decisions.

Migration `2027-03-16_privacy_guardians_and_exports.sql` must be applied before this version is deployed.

## Done in code

| Item                                                              | Rule it helps with           | Where                                                               |
| ----------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------- |
| Aadhaar is never saved unencrypted                                | Aadhaar rules, DPDP security | `server/utils/aadhaarCrypt.js`                                      |
| Log of who opened which patient record, kept one year             | DPDP security, CERT-In, NABH | Settings → Privacy → Record access                                  |
| Failed staff logins are recorded                                  | CERT-In                      | `audit_log`                                                         |
| Consent asked at registration, with history and withdrawal        | DPDP consent                 | Registration forms, patient page, reception arrivals                |
| Declined messages are not sent by the system                      | DPDP consent                 | Check-in WhatsApp, app push, medicine card, patient referral letter |
| Patient requests tracked with a 30-day due date                   | DPDP patient rights          | Settings → Privacy → Patient requests                               |
| Capital letters in an address no longer skip the login            | DPDP security                | `server/utils/routePath.js`, `server/middleware/auth.js`            |
| An app patient can only reach their own and linked family records | DPDP security                | `server/middleware/patientScope.js`                                 |
| Four patient addresses the app no longer uses now need a login    | DPDP security                | `server/middleware/auth.js`                                         |
| Parent or guardian must answer for a patient under 18             | DPDP children                | Consent questions, `shared/privacyConsent.js`                       |
| Consent questions and notice in English, Hindi and Punjabi        | DPDP notice                  | `/privacy.html`, `/privacy-hi.html`, `/privacy-pa.html`             |
| Copy of records as a PDF                                          | DPDP right to access         | Settings → Privacy, open an access request                          |
| Nominated person can be recorded as a request                     | DPDP right to nominate       | Settings → Privacy → Patient requests                               |
| Main patient search and data exports are logged                   | DPDP security                | Settings → Privacy → Record access                                  |
| The test phone number can no longer open every patient            | DPDP security                | `PATIENT_APP_DEV_PHONES`, empty by default                          |
| Browser security headers                                          | DPDP security                | `server/middleware/securityHeaders.js`                              |
| Privacy notice and incident plan (drafts)                         | DPDP notice, CERT-In         | `/privacy.html`, `INCIDENT_RESPONSE.md`                             |

Production was checked on 18 December 2026: no Aadhaar or scheme card number is stored unencrypted.

## Partly done

| Item                      | What is missing                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Website allowlist         | `CORS_ORIGINS` must be set in production                                                                                               |
| Access log                | Doesn't record list pages, other search boxes, lab results opened by case number, or direct database access                            |
| Messages consent          | Staff can still share a report by hand in WhatsApp                                                                                     |
| AI processing             | Explained in the notice; patients can't opt out of it separately                                                                       |
| Children                  | The guardian's name and relation are recorded; staff check the ID by eye and no proof is stored. An unknown age is treated as an adult |
| Copy of records           | Lists main records; scanned files are named, not attached, and consultation notes are not included                                     |
| Hindi and Punjabi wording | Draft translations; a fluent speaker and the lawyer must check them                                                                    |
| Patients' own control     | Consent is changed at reception or by email, not inside the app                                                                        |

## Not done

| Item                                                                                                                                                                                                                          | Owner                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| **Four patient-app addresses still work without a login** (care team, chat attachment, attachment link, pre-visit symptoms). The app code now sends the login; release that version, then set `PATIENT_APP_LOGIN_REQUIRED=1`. | Engineering, app release    |
| Rotate secrets after the December 2026 malware incident, and decide on breach reporting                                                                                                                                       | Hospital management, urgent |
| Name the Grievance Officer and incident owners                                                                                                                                                                                | Hospital management         |
| Legal review of the privacy notice                                                                                                                                                                                            | Lawyer                      |
| Contracts with AI, hosting and messaging providers                                                                                                                                                                            | Hospital management, lawyer |
| 180-day log storage in India                                                                                                                                                                                                  | Engineering, hosting plan   |
| ABDM/ABHA, NABH, ISO 27001, CERT-In empanelled audit                                                                                                                                                                          | Outside bodies              |
