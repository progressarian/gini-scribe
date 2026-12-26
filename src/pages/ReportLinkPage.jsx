import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import LoadingRows from "../components/giniflow/LoadingRows";
import { API_URL } from "../services/api";
import ReportAppBanner from "../components/reports/ReportAppBanner";
import ReportSheet, { flagText } from "../components/reports/ReportSheet";
import "./ReportLinkPage.css";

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
        <LoadingRows label="Loading your report…" type="lines" rows={5} />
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
              ? "This report link is not valid any more. Open the My Gini app to see all your reports, or ask the hospital for a new link."
              : "We could not load the report right now. Please try again in a moment."}
          </p>
        </section>
        <ReportAppBanner />
      </main>
    );
  }

  const fileUrl = `${API_URL}${data.file_url}`;
  const flagged = data.values.filter((value) => flagText(value.flag));

  return (
    <main className="rl-page">
      <div className="rl-bar">
        <p>
          <strong>
            {data.first_name ? `${data.first_name}, your report is ready` : "Your report is ready"}
          </strong>
          {data.amended ? "Corrected report. It replaces the one printed earlier." : null}
        </p>
        <a
          className="rl-btn rl-btn--primary"
          href={fileUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open PDF report
        </a>
      </div>
      <ReportSheet data={data} />
      {flagged.length ? (
        <p className="rl-note" role="note">
          {flagged.length} value{flagged.length > 1 ? "s are" : " is"} outside the usual range. Your
          doctor will go through {flagged.length > 1 ? "them" : "it"} with you. Please don&apos;t
          change any medicine on your own.
        </p>
      ) : null}
      <ReportAppBanner token={token} />
      <p className="rl-footer rl-muted">
        This link is private to you
        {data.expires_at ? ` and expires on ${formatDate(String(data.expires_at))}` : ""}. Please
        don&apos;t forward it.
      </p>
    </main>
  );
}
