import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { API_URL } from "../services/api";
import "./ReportLinkPage.css";

// Public lab report page behind the WhatsApp link (/r/:token). The token is the
// only credential, so the server sends a minimal payload (first name, title,
// values, file link). On a phone with the app installed Android/iOS open the
// app instead (App Links / universal links on this same URL); this page is the
// fallback. Bare fetch — the authenticated axios instance would bounce a
// logged-out visitor to /login.
const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.gini.myhealthgenie";

async function fetchReport(token) {
  const res = await fetch(`${API_URL}/api/public/report/${encodeURIComponent(token)}`);
  if (res.status === 404 || res.status === 401) throw new Error("not_found");
  if (!res.ok) throw new Error("failed");
  return res.json();
}

const formatDate = (iso) =>
  iso
    ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

const FLAG_TEXT = { HIGH: "High", LOW: "Low", H: "High", L: "Low", CRITICAL: "Critical" };

export default function ReportLinkPage() {
  const { token } = useParams();
  const { data, isLoading, error } = useQuery({
    queryKey: ["public-report", token],
    queryFn: () => fetchReport(token),
    retry: (count, err) => err.message !== "not_found" && count < 2,
    staleTime: 60_000,
  });

  if (isLoading) {
    return (
      <main className="rl-page" aria-busy="true">
        <p className="rl-muted">Loading your report…</p>
      </main>
    );
  }

  if (error) {
    return (
      <main className="rl-page">
        <section className="rl-card">
          <h1 className="rl-title">Link not available</h1>
          <p className="rl-muted">
            {error.message === "not_found"
              ? "This report link has expired or is not valid. Open the My Gini app to see all your reports, or ask the hospital for a new link."
              : "We could not load the report right now. Please try again in a moment."}
          </p>
          <a className="rl-btn rl-btn--primary" href={PLAY_STORE_URL}>
            Get the My Gini app
          </a>
        </section>
      </main>
    );
  }

  const fileUrl = `${API_URL}${data.file_url}`;
  const flagged = data.values.filter((v) => v.flag && FLAG_TEXT[String(v.flag).toUpperCase()]);

  return (
    <main className="rl-page">
      <section className="rl-card" aria-labelledby="rl-heading">
        <p className="rl-eyebrow">Gini Advanced Care Hospital</p>
        <h1 id="rl-heading" className="rl-title">
          {data.first_name ? `${data.first_name}, your report is ready` : "Your report is ready"}
        </h1>
        <p className="rl-muted">
          {data.title || "Lab report"}
          {data.doc_date ? ` · ${formatDate(data.doc_date)}` : ""}
        </p>
        <div className="rl-actions">
          <a
            className="rl-btn rl-btn--primary"
            href={fileUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            View full report
          </a>
          <a className="rl-btn" href={PLAY_STORE_URL}>
            Open in the My Gini app
          </a>
        </div>
        {flagged.length ? (
          <p className="rl-note" role="note">
            {flagged.length} value{flagged.length > 1 ? "s are" : " is"} outside the usual range.
            Your doctor will go through them with you — please don&apos;t change any medicine on
            your own.
          </p>
        ) : null}
      </section>

      {data.values.length ? (
        <section className="rl-card" aria-labelledby="rl-values">
          <h2 id="rl-values" className="rl-subtitle">
            Results
          </h2>
          <table className="rl-table">
            <thead>
              <tr>
                <th scope="col">Test</th>
                <th scope="col">Result</th>
                <th scope="col">Normal range</th>
              </tr>
            </thead>
            <tbody>
              {data.values.map((v, i) => {
                const flag = FLAG_TEXT[String(v.flag || "").toUpperCase()];
                return (
                  <tr key={`${v.test_name}-${i}`} className={flag ? "rl-row--flag" : undefined}>
                    <th scope="row">{v.test_name}</th>
                    <td>
                      {v.value ?? "—"} {v.unit ?? ""}
                      {flag ? <span className="rl-flag">{flag}</span> : null}
                    </td>
                    <td>{v.ref_range ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}

      <p className="rl-footer rl-muted">
        This link is private to you and expires on {formatDate(String(data.expires_at))}. Please
        don&apos;t forward it.
      </p>
    </main>
  );
}
