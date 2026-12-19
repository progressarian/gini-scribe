import { useState } from "react";
import ConfirmModal from "../../components/ui/ConfirmModal";
import FormField from "../../components/ui/FormField";
import SearchBox from "../../components/ui/SearchBox";
import { useCreatePrivacyRequest, usePatientMatches } from "../../queries/hooks/usePrivacy";
import { toast } from "../../stores/uiStore";
import { REQUEST_KINDS } from "../../../shared/privacyRequests";
import useDebounced from "../../hooks/useDebounced";

const describe = (p) => [p.name, p.file_no, p.phone].filter(Boolean).join(" · ");

function PatientChoice({ patient, onPick }) {
  const [q, setQ] = useState("");
  const term = useDebounced(q.trim());
  const { data = [], isFetching, isError } = usePatientMatches(term);
  if (patient) {
    return (
      <div className="priv__picked">
        <b>{describe(patient)}</b>
        <button
          type="button"
          className="flow-btn flow-btn-ghost flow-btn-mini"
          onClick={() => onPick(null)}
        >
          Change
        </button>
      </div>
    );
  }
  const searched = term.length >= 3 && !isFetching;
  return (
    <div>
      <SearchBox
        alwaysOpen
        value={q}
        onChange={setQ}
        label="Find the patient"
        placeholder="Patient name, file no or phone"
      />
      <ul className="priv__matches">
        {data.map((p) => (
          <li key={p.id}>
            <button type="button" className="priv__match" onClick={() => onPick(p)}>
              {describe(p)}
            </button>
          </li>
        ))}
      </ul>
      {searched && isError && <p role="alert">Patient search failed. Try again.</p>}
      {searched && !isError && !data.length && <p>No patient found for “{term}”.</p>}
    </div>
  );
}

export default function NewRequestDialog({ onClose }) {
  const [patient, setPatient] = useState(null);
  const [kind, setKind] = useState("");
  const [details, setDetails] = useState("");
  const create = useCreatePrivacyRequest();

  const submit = async () => {
    try {
      await create.mutateAsync({ patient_id: patient.id, kind, details: details.trim() });
      toast("Privacy request logged.", "success");
      onClose();
    } catch {
      return;
    }
  };

  return (
    <ConfirmModal
      open
      width={520}
      variant="primary"
      title="New privacy request"
      message={
        <div className="priv__form">
          <PatientChoice patient={patient} onPick={setPatient} />
          <FormField label="What the patient is asking for" required>
            <select className="priv__input" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">Choose a type</option>
              {REQUEST_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField
            label="Details"
            required
            hint="What they asked for and how you checked it was them. Don't write ID numbers here."
          >
            <textarea
              className="priv__input"
              rows={4}
              maxLength={2000}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
          </FormField>
        </div>
      }
      confirmLabel={create.isPending ? "Saving…" : "Log request"}
      confirmDisabled={!patient || !kind || details.trim().length < 5}
      busy={create.isPending}
      error={
        create.isError
          ? create.error?.response?.data?.error || "Could not log the request. Try again."
          : null
      }
      onConfirm={submit}
      onCancel={onClose}
    />
  );
}
