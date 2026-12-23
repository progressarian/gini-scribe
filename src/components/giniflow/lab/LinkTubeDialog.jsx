import { useEffect, useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import InfoTip from "../../ui/InfoTip";
import OptionCards from "../../ui/OptionCards";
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
        <OptionCards
          key={patient.id}
          compact
          legend={patient.name}
          hint={`File ${patient.fileNo || "—"}${
            patient.age || patient.sex
              ? ` · ${[patient.age && `${patient.age} y`, patient.sex].filter(Boolean).join(" / ")}`
              : ""
          }`}
          meta={patient.orders.length ? null : "No open lab order in the last 7 days."}
          options={patient.orders.map((order) => ({
            value: choiceKey(patient, order),
            label: `${order.kind === "case" ? "Lab case" : "Lab order"} of ${dateText(order.orderedAt)}`,
            description: order.tests.join(", ") || "No tests",
          }))}
          value={picked?.key}
          onSelect={(key) =>
            onPick({
              key,
              patient,
              order: patient.orders.find((order) => choiceKey(patient, order) === key),
            })
          }
        />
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
      variant="brand"
      title={
        <span className="ltd__title">
          Link tube {tube.accession} to a patient
          <InfoTip label="linking this tube">
            The analyzer read {tube.accession}, which is not a Scribe label. Find the patient whose
            tube this is and pick the lab order it was drawn for. The results go to review, not
            straight to the record.
          </InfoTip>
        </span>
      }
      confirmLabel={link.isPending ? "Linking…" : tubes ? "Link to this tube" : "Link tube"}
      confirmDisabled={!picked || (tubes && !tubeId)}
      busy={link.isPending}
      error={error || null}
      onConfirm={submit}
      onCancel={onClose}
      message={
        <div className="ltd">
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
            <OptionCards
              legend="Which tube of this order is it?"
              options={tubes.map((choice) => ({
                value: choice.id,
                label: `${choice.sampleType} · ${choice.accession}`,
                description: choice.tests.join(", "),
              }))}
              value={tubeId}
              onSelect={setTubeId}
            />
          ) : null}
          {picked ? (
            <p className="ltd__summary" role="status">
              Linking <strong>{tube.accession}</strong> to <strong>{picked.patient.name}</strong>{" "}
              (file {picked.patient.fileNo || "—"}),{" "}
              {picked.order.kind === "case" ? "lab case" : "lab order"} of{" "}
              {dateText(picked.order.orderedAt)}.
            </p>
          ) : null}
        </div>
      }
    />
  );
}
