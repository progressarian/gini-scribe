import { errorText } from "../../lib/errorText";
import { TriangleAlert } from "lucide-react";
import LoadingRows from "../giniflow/LoadingRows";
import { LabEmpty } from "../giniflow/lab/LabSection";
import { countOf } from "../giniflow/lab/labDisplay";
import PaneSection from "../giniflow/reception/PaneSection";
import { usePatientHistorySection } from "../../queries/hooks/usePatientHistory";

function RecordRow({ title, badge, details, amounts, open }) {
  return (
    <li className="pr-row">
      <div className="pr-row__main">
        <div className="pr-row__line">
          <strong>{title}</strong>
          {badge && <span className={`badge ${badge.tone}`}>{badge.text}</span>}
        </div>
        <p className="pr-row__sub">{details.filter(Boolean).join(" · ")}</p>
        {amounts && (
          <dl className="pr-amounts">
            {amounts.map(({ label, value, strong }) => (
              <div key={label} className={strong ? "is-due" : undefined}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <div className="pr-acts">{open}</div>
    </li>
  );
}

function Records({ query, label, icon, emptyText, rowOf }) {
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = query;
  const name = label.toLowerCase();
  if (isLoading) return <LoadingRows label={`Loading ${name}`} rows={4} />;
  if (isError && !data)
    return (
      <LabEmpty
        icon={TriangleAlert}
        title={`Unable to load ${name}`}
        action={{ label: "Try again", onClick: () => refetch() }}
      >
        {errorText(error)}
      </LabEmpty>
    );
  const records = data.pages.flatMap((page) => page.records);
  if (!records.length)
    return (
      <LabEmpty icon={icon} title={`No ${name} found`}>
        {emptyText}
      </LabEmpty>
    );
  return (
    <>
      <ul className="pr-rows">
        {records.map((record) => (
          <RecordRow key={record.key} {...rowOf(record)} />
        ))}
      </ul>
      {isError && (
        <p className="pr-note" role="alert">
          Unable to load older records. Please try again.
        </p>
      )}
      {hasNextPage && (
        <button
          type="button"
          className="st-btn st-btn-g pr-older"
          disabled={isFetchingNextPage}
          onClick={() => fetchNextPage()}
        >
          {isFetchingNextPage ? "Loading…" : "Show older"}
        </button>
      )}
    </>
  );
}

export default function RecordList({ patientId, section, label, ...list }) {
  const query = usePatientHistorySection(patientId, section);
  const shown = query.data?.pages.reduce((sum, page) => sum + page.records.length, 0);
  return (
    <PaneSection
      title={label}
      meta={shown ? `${countOf(shown, "record")}${query.hasNextPage ? " shown" : ""}` : null}
      flush
    >
      <Records query={query} label={label} {...list} />
    </PaneSection>
  );
}
