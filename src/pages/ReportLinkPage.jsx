import { useQuery } from "@tanstack/react-query";
import { FileText, RotateCw, TriangleAlert } from "lucide-react";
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
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["public-report", token],
    queryFn: () => fetchReport(token),
    retry: (count, err) => err.message !== "not_found" && count < 2,
    staleTime: 60_000,
  });

  if (isLoading) {
    return (
      <main className="rl-page" aria-busy="true">
        <section className="rl-card">
          <LoadingRows label="Loading your report…" type="lines" rows={5} />
        </section>
      </main>
    );
  }

  if (error) {
    return (
      <main className="rl-page">
        <section className="rl-card">
          <h1 className="rl-title">
            {error.message === "not_found" ? "Link not available" : "Report did not load"}
          </h1>
          <p className="rl-muted">
            {error.message === "not_found"
              ? "This report link is not valid any more. Open the My Gini app to see all your reports, or ask the hospital for a new link."
              : "We could not load the report right now. Please try again in a moment."}
          </p>
          {error.message === "not_found" ? null : (
            <button
              type="button"
              className="rl-btn rl-btn--primary rl-retry"
              onClick={() => refetch()}
              disabled={isFetching}
            >
              <RotateCw size={18} aria-hidden="true" />
              {isFetching ? "Loading…" : "Try again"}
            </button>
          )}
        </section>
        <ReportAppBanner />
      </main>
    );
  }

  const fileUrl = `${API_URL}${data.file_url}`;
  const flagged = data.values.filter((value) => flagText(value.flag));

  return (
    <main className="rl-page">
      <header className="rl-bar">
        <div className="rl-bar__text">
          <p className="rl-bar__lead">Your report is ready</p>
          {data.patient_name ? <p className="rl-bar__name">{data.patient_name}</p> : null}
          {data.amended ? (
            <p className="rl-muted">Corrected report. It replaces the one printed earlier.</p>
          ) : null}
        </div>
        <a
          className="rl-btn rl-btn--primary"
          href={fileUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <FileText size={18} aria-hidden="true" />
          Open PDF report
        </a>
      </header>
      {flagged.length ? (
        <div className="rl-note" role="note">
          <TriangleAlert size={18} aria-hidden="true" />
          <p>
            <strong>
              {flagged.length} value{flagged.length > 1 ? "s are" : " is"} outside the usual range.
            </strong>{" "}
            Your doctor will go through {flagged.length > 1 ? "them" : "it"} with you. Please
            don&apos;t change any medicine on your own.
          </p>
        </div>
      ) : null}
      <ReportSheet data={data} />
      <ReportAppBanner token={token} />
      <p className="rl-footer rl-muted">
        This link is private to you
        {data.expires_at ? ` and expires on ${formatDate(String(data.expires_at))}` : ""}. Please
        don&apos;t forward it.
      </p>
    </main>
  );
}
