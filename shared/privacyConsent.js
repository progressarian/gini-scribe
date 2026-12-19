export const NOTICE_VERSION = "2026-12";
export const PRIVACY_NOTICE_URL = "/privacy.html";
export const PRIVACY_CONTACT_EMAIL = "support@ginihealth.in";

export const CONSENT_PURPOSES = [
  {
    value: "care_records",
    label: "Care records",
    question: "Gini may keep and use the patient's health records for their care",
    hint: "Includes trusted services that help the hospital, such as secure storage and AI transcription. Declining does not stop treatment.",
  },
  {
    value: "messages",
    label: "Messages",
    question: "Gini may send visit and report messages by WhatsApp, SMS or the app",
    hint: "If declined, the system will not send these messages. Login codes are still sent.",
  },
];

export const CONSENT_ANSWERS = [
  { value: "granted", label: "Agreed" },
  { value: "declined", label: "Declined" },
];

export const CONSENT_STATUS_LABEL = {
  granted: "Agreed",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

export const MESSAGES_DECLINED =
  "This patient has declined messages, so this was not sent. The choice can be changed under Privacy consent on the patient page.";

export const ADULT_AGE = 18;

export const CONSENT_GIVERS = [
  { value: "patient", label: "The patient" },
  { value: "guardian", label: "Parent or guardian" },
];

export const GUARDIAN_RELATIONS = ["Mother", "Father", "Legal guardian"];

export function isMinor({ dob, age } = {}, today = new Date()) {
  const born = dob ? new Date(`${String(dob).slice(0, 10)}T00:00:00Z`) : null;
  if (born && !Number.isNaN(born.getTime())) {
    const adultOn = new Date(born);
    adultOn.setUTCFullYear(adultOn.getUTCFullYear() + ADULT_AGE);
    return adultOn > today;
  }
  const years = Number.parseInt(age, 10);
  return Number.isInteger(years) && years < ADULT_AGE;
}

export function giverProblems(consents, { minor = false } = {}) {
  if (consents?.given_by !== "guardian") {
    return minor
      ? { consent_given_by: "This patient is under 18. A parent or guardian must answer." }
      : {};
  }
  return {
    ...(consents.guardian_name?.trim()
      ? null
      : { consent_guardian_name: "Enter the parent or guardian's name." }),
    ...(GUARDIAN_RELATIONS.includes(consents.guardian_relation)
      ? null
      : { consent_guardian_relation: "Choose how they are related to the patient." }),
  };
}

const ANSWERS = new Set(CONSENT_ANSWERS.map((a) => a.value));

export const consentProblems = (consents, options) => ({
  ...giverProblems(consents, options),
  ...Object.fromEntries(
    CONSENT_PURPOSES.filter((p) => !ANSWERS.has(consents?.[p.value])).map((p) => [
      `consent_${p.value}`,
      `Record the patient's answer for ${p.label.toLowerCase()}.`,
    ]),
  ),
});
