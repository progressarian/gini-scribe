import { Link } from "react-router-dom";
import { usePastPrescriptions } from "../../queries/hooks/useGiniflowDoctor";
import "../../styles/giniflow-station.css";

const longDay = (iso) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export default function EarlierPrescriptions({ search, initials }) {
  const searching = search.trim().length >= 2;
  const { data, isLoading, isError } = usePastPrescriptions(search);
  if (!searching) return null;
  const patients = data?.patients || [];

  return (
    <section className="dgroup" aria-labelledby="dgroup-past-title">
      <h2 className="dg-head" id="dgroup-past-title">
        📄 Earlier prescriptions <span className="dg-sub">— latest one for each patient</span>
      </h2>
      {isLoading && <div className="sq-foot">Searching earlier prescriptions…</div>}
      {isError && (
        <div className="sq-foot" role="alert">
          Earlier prescriptions could not be searched.
        </div>
      )}
      {data && patients.length === 0 && (
        <div className="sq-foot">No earlier prescription of yours matches this search.</div>
      )}
      {patients.map((p) => (
        <Link key={p.visitId} className="dcard" to={`/giniflow/station/doctor/${p.visitId}`}>
          <div className="dc-time">{longDay(p.visitDate)}</div>
          <div className="dc-av">{initials(p.name)}</div>
          <div className="dc-main">
            <div className="dc-name">{p.name}</div>
            <div className="dc-meta">
              {p.age}
              {(p.sex || "")[0] || ""} · {p.fileNo || "—"}
              {p.doctorName ? ` · ${p.doctorName}` : ""}
            </div>
          </div>
        </Link>
      ))}
    </section>
  );
}
