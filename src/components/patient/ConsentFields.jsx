import { useState } from "react";
import FormField from "../ui/FormField.jsx";
import OptionCards from "../ui/OptionCards.jsx";
import {
  CONSENT_ANSWERS,
  CONSENT_GIVERS,
  CONSENT_PURPOSES,
  GUARDIAN_RELATIONS,
} from "../../../shared/privacyConsent.js";
import { NOTICE_LANGUAGES } from "../../../shared/privacyLanguages.js";
import "./Consents.css";

function Problem({ text }) {
  return text ? (
    <span className="consent__error" role="alert">
      {text}
    </span>
  ) : null;
}

function GuardianFields({ value, set, errors, disabled }) {
  return (
    <div className="consent__guardian">
      <FormField label="Parent or guardian's name" required error={errors.consent_guardian_name}>
        <input
          className="consent__input"
          value={value.guardian_name || ""}
          maxLength={120}
          autoComplete="off"
          disabled={disabled}
          onChange={(e) => set({ guardian_name: e.target.value })}
        />
      </FormField>
      <FormField
        label="Relation to the patient"
        required
        hint="Check their ID before saving."
        error={errors.consent_guardian_relation}
      >
        <select
          className="consent__input"
          value={value.guardian_relation || ""}
          disabled={disabled}
          onChange={(e) => set({ guardian_relation: e.target.value })}
        >
          <option value="">Choose</option>
          {GUARDIAN_RELATIONS.map((relation) => (
            <option key={relation}>{relation}</option>
          ))}
        </select>
      </FormField>
    </div>
  );
}

export default function ConsentFields({ value = {}, onChange, errors = {}, disabled = false }) {
  const [language, setLanguage] = useState(NOTICE_LANGUAGES[0]);
  const set = (patch) => onChange({ ...value, ...patch });
  const giver = value.given_by || "patient";
  return (
    <section className="consent" aria-label="Privacy consent">
      <p className="consent__intro">
        Ask the patient and record their answer. Either answer lets you continue.{" "}
        <a href={language.noticeUrl} target="_blank" rel="noreferrer">
          Open the privacy notice
        </a>
      </p>
      <div className="consent__languages" role="group" aria-label="Question language">
        {NOTICE_LANGUAGES.map((option) => (
          <button
            key={option.value}
            type="button"
            lang={option.value}
            className="consent__language"
            aria-pressed={option.value === language.value}
            onClick={() => setLanguage(option)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div>
        <OptionCards
          compact
          legend="Who is answering? *"
          hint="For a patient under 18, a parent or guardian must answer."
          options={CONSENT_GIVERS}
          value={giver}
          onSelect={(given_by) => set({ given_by })}
          disabled={disabled}
        />
        <Problem text={errors.consent_given_by} />
      </div>
      {giver === "guardian" && (
        <GuardianFields value={value} set={set} errors={errors} disabled={disabled} />
      )}
      {CONSENT_PURPOSES.map((p) => (
        <div key={p.value} lang={language.value}>
          <OptionCards
            compact
            legend={`${language.questions[p.value].question} *`}
            hint={language.questions[p.value].hint}
            options={CONSENT_ANSWERS}
            value={value[p.value]}
            onSelect={(answer) => set({ [p.value]: answer })}
            disabled={disabled}
          />
          <Problem text={errors[`consent_${p.value}`]} />
        </div>
      ))}
    </section>
  );
}
