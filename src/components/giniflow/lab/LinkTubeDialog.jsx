import { useEffect, useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import SearchBox from "../../ui/SearchBox";
import {
  useAnalyzerLinkCandidates,
  useLinkAnalyzerTube,
} from "../../../queries/hooks/useLabAnalyzers";
import "./LinkTubeDialog.css";

const SEARCH_DELAY_MS = 300;

const errorOf = (e, fallback) => e?.response?.data?.error || fallback;

const dateText = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : "—";

const choiceKey = (patient, order) => `${patient.id}:${order.kind}:${order.ref}`;

function useDebounced(value) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

function Candidates({ term, picked, onPick }) {
  const { data, isLoading, isError, refetch } = useAnalyzerLinkCandidates(term);
  if (term.trim().length < 2) {
    return <p className="ltd__hint">Type at least 2 characters to search.</p>;
  }
  if (isLoading) return <p className="ltd__hint">Searching…</p>;
  if (isError) {
    return (
      <p className="ltd__hint">
        Could not search patients.{" "}
        <button type="button" className="ltd__link" onClick={() => refetch()}>
          Try again
        </button>
      </p>
    );
  }
  const patients = data?.patients || [];
  if (!patients.length) {
    return <p className="ltd__hint">No patient matches “{term.trim()}”. Check the spelling.</p>;
  }
  return (
    <div className="ltd__list">
      {patients.map((patient) => (
        <fieldset key={patient.id} className="ltd__patient">
          <legend>
            <strong>{patient.name}</strong>
            <span className="ltd__ids">
              File {patient.fileNo || "—"} · Health ID {patient.healthId || "—"}
              {patient.age || patient.sex
                ? ` · ${[patient.age && `${patient.age} y`, patient.sex].filter(Boolean).join(" / ")}`
                : ""}
            </span>
          </legend>
          {patient.orders.length ? (
            patient.orders.map((order) => {
              const key = choiceKey(patient, order);
              return (
                <label key={key} className="ltd__order">
                  <input
                    type="radio"
                    name="ltd-order"
                    checked={picked?.key === key}
                    onChange={() => onPick({ key, patient, order })}
                  />
                  <span>
                    {order.kind === "case" ? "Lab case" : "Lab order"} of{" "}
                    {dateText(order.orderedAt)}
                    <span className="ltd__tests">{order.tests.join(", ") || "No tests"}</span>
                  </span>
                </label>
              );
            })
          ) : (
            <p className="ltd__hint">No open lab order in the last 7 days.</p>
          )}
        </fieldset>
      ))}
    </div>
  );
}

export default function LinkTubeDialog({ tube, onClose, onToast }) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(null);
  const [tubes, setTubes] = useState(null);
  const [tubeId, setTubeId] = useState(null);
  const [error, setError] = useState("");
  const term = useDebounced(search);
  const link = useLinkAnalyzerTube();

  const pick = (choice) => {
    setPicked(choice);
    setTubes(null);
    setTubeId(null);
    setError("");
  };

  const submit = async () => {
    setError("");
    try {
      const out = await link.mutateAsync({
        barcode: tube.accession,
        ...(picked.order.kind === "case"
          ? { caseNo: picked.order.ref }
          : { orderId: picked.order.ref }),
        ...(tubeId ? { sampleId: tubeId } : {}),
      });
      if (out.needsTube) {
        setTubes(out.tubes);
        return;
      }
      onToast?.(
        `Tube ${tube.accession} linked to ${picked.patient.name}. ${out.resolved} result${out.resolved === 1 ? "" : "s"} now waiting for review.`,
      );
      onClose();
    } catch (err) {
      setError(errorOf(err, "The tube could not be linked. Try again."));
    }
  };

  return (
    <ConfirmModal
      open
      width={620}
      variant="primary"
      title={`Link tube ${tube.accession} to a patient`}
      confirmLabel={link.isPending ? "Linking…" : tubes ? "Link to this tube" : "Link tube"}
      confirmDisabled={!picked || (tubes && !tubeId)}
      busy={link.isPending}
      error={error || null}
      onConfirm={submit}
      onCancel={onClose}
      message={
        <div className="ltd">
          <p>
            The analyzer read <strong>{tube.accession}</strong>, which is not a Scribe label. Find
            the patient whose tube this is and pick the lab order it was drawn for. The results go
            to review, not straight to the record.
          </p>
          <SearchBox
            alwaysOpen
            value={search}
            onChange={(value) => {
              setSearch(value);
              pick(null);
            }}
            label="Search patients"
            placeholder="Search by patient name, file no, Health ID or phone"
          />
          <Candidates term={term} picked={picked} onPick={pick} />
          {tubes ? (
            <fieldset className="ltd__patient">
              <legend>
                <strong>Which tube of this order is it?</strong>
              </legend>
              {tubes.map((choice) => (
                <label key={choice.id} className="ltd__order">
                  <input
                    type="radio"
                    name="ltd-tube"
                    checked={tubeId === choice.id}
                    onChange={() => setTubeId(choice.id)}
                  />
                  <span>
                    {choice.sampleType} · {choice.accession}
                    <span className="ltd__tests">{choice.tests.join(", ")}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {picked ? (
            <p className="ltd__summary" role="status">
              Linking <strong>{tube.accession}</strong> to <strong>{picked.patient.name}</strong>{" "}
              (file {picked.patient.fileNo || "—"}, Health ID {picked.patient.healthId || "—"}),{" "}
              {picked.order.kind === "case" ? "lab case" : "lab order"} of{" "}
              {dateText(picked.order.orderedAt)}.
            </p>
          ) : null}
        </div>
      }
    />
  );
}
