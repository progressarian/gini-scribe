# 109 — Offer a slot to the patient, book when they accept

Desk requests → Services (`/desk-requests?tab=services`). Staff offer a doctor, date and slot; the
appointment is made on /ghm only when the patient accepts it in the app.

## Flow

| Step                                | Request status | Offer status | Staff list          |
| ----------------------------------- | -------------- | ------------ | ------------------- |
| Patient asks                        | `pending`      | none         | New requests        |
| Staff send a slot                   | `pending`      | `waiting`    | Waiting for patient |
| Patient accepts                     | `accepted`     | `accepted`   | Booked              |
| Slot filled before the answer       | `pending`      | `slot_taken` | New requests        |
| /ghm refuses for another reason     | `pending`      | `not_booked` | New requests        |
| Offered day arrives with no answer  | `pending`      | `expired` \* | New requests        |
| New date, withdrawal, decline, book | as decided     | `replaced`   | as decided          |
| Staff cancel the offer              | `pending`      | `cancelled`  | New requests        |

\* `expired` is worked out when read; the row stays `waiting`.

The request stays `pending` while an offer waits because older app versions show any status they do
not know as Confirmed.

## Rules

- Doctor requests need a doctor, date and slot. Therapy, dietitian and home care need only a date.
- Scans and tests are answered by the lab and have no offers.
- The slot is not held. It is checked when sent and again when accepted, under a lock per doctor, date
  and slot, so two app patients cannot take the last place. A desk booking on /ghm at the same instant
  is not covered by that lock.
- **Patient agreed on call – book now** books at once, on any day from today.
- The offer goes to the patient's phone; tapping it opens the request in the app. If no phone is
  registered, or the push fails, it goes to the reception chat instead. Patients who refused messages
  or are blocked get neither, and the desk is told to call them.
- The patient's message leaves out the service, doctor and time because it shows on the lock screen.
- The staff note goes to /ghm and is never sent to the app.

## Calendar numbers

With a doctor chosen, each day shows booked / total places from the doctor's slot schedule
(`GET /api/availability/month`). A slot's own capacity is used first, otherwise the sum of its
patient-type limits; a day with an unlimited slot shows only the booked count. A day is Full when no
slot has room for this patient's type, so it can be Full at 2/6. Bookings without a time are in the
tooltip only. With no doctor chosen, it shows clinic follow-ups against the daily limit.

## Notifications

`notifyPatient()` in `server/services/patientApp/notifications.js` does both jobs: it saves the row the
app shows in its notification centre (`patient_notifications`) and sends the phone push. Any other
feature can call it with a `kind`, `title`, `message` and `data`. The offer's row is marked read when
the offer is replaced, accepted, declined or cancelled.

Every phone uses Expo push, Android and iPhone alike. Android phones on an older app version still have
a Firebase token; `firebaseMessaging.js` serves those only when `FIREBASE_SERVICE_ACCOUNT` is set, and
can be removed once no such tokens are left in `patient_push_tokens`.

Tapping a notification opens its page: a lab report opens that report (`documentId`), a prescription
opens that day's prescription (`prescriptionDay`), and a staff message opens the page chosen under
"Opens page" (`page`, from `APP_PAGES` in `shared/patientNotifications.js`).

### Turning Expo push on

The server needs no key. Expo holds them, and they are set once with `eas credentials` in `myhealthgenie`:

1. Android: in the Firebase console, add an Android app with the package `com.gini.myhealthgenie`,
   generate a service account key and upload it as the FCM V1 key. Never commit it.
2. Android: upload `google-services.json` to EAS as a file variable named `GOOGLE_SERVICES_JSON`, or
   put it in the root of `myhealthgenie`. `app.config.js` picks up either one.
3. iPhone: let EAS create the Apple push key.
4. Build and release a new app version if the current one was built without `google-services.json`.

## Going live

1. Run `2027-03-19_app_service_offers.sql` and `2027-03-20_patient_notifications.sql` **before**
   deploying the API.
2. Deploy the website, then release the app.
3. Patients on an older app get the message but see no Accept button. Use the book-now button for them.
4. Check on a real phone that the push arrives.
