import { useEffect, useRef } from "react";
import { ClipboardList, History, Users } from "lucide-react";
import FormField from "../../components/ui/FormField";
import Pagination from "../../components/ui/Pagination";
import PillGroup from "../../components/pharmacy/Pills";
import { DateInput } from "../../components/pharmacy/Fields";
import RxPatientPane from "../../components/pharmacy/rx/RxPatientPane";
import FlowStatus from "../../components/pharmacy/rx/FlowStatus";
import { inr, localDate, showDate } from "../../components/pharmacy/format";
import { useRxQueue } from "../../queries/hooks/usePharmacyPrescriptions";
import { usePharmacyLive } from "../../queries/hooks/usePharmacyLive";
import useUrlState, { asNumber, useUrlSearch } from "../../hooks/useUrlState";
import PharmacyShell from "../../components/pharmacy/PharmacyShell";
import CardTitle from "../../components/pharmacy/CardTitle";
import { ListEmpty, ListFailed, ListLoading } from "../../components/pharmacy/ListStates";
import ListResizer, { useListWidth } from "../../components/ui/ListResizer";
import { doctorLabel } from "../../../shared/labOnly.js";

const CATEGORIES = [
  { key: "ready", label: "Ready at counter" },
  { key: "coming", label: "On the way" },
  { key: "done", label: "Done" },
  { key: "all", label: "All" },
];

const EMPTY = {
  ready: "Nobody is waiting at the pharmacy right now.",
  coming: "Nobody on the way with a prescription.",
  done: "Nobody has finished at the pharmacy yet.",
  all: "No prescriptions for this day.",
};
const PAGE_SIZE = 25;
const LIST_WIDTH = { key: "pharmacy-rx-list-width", min: 300, max: 560, initial: 360 };

function Progress({ row }) {
  const given = row.given + row.partial;
  const pct = row.total ? Math.round((given / row.total) * 100) : 0;
  return (
    <span className="prx-progress">
      <span className="prx-progress__text">
        {given
          ? `${given} of ${row.total} given today`
          : `${row.total} ${row.total === 1 ? "medicine" : "medicines"} · none given yet`}
      </span>
      <span
        className="prx-progress__bar"
        role="progressbar"
        aria-label="Medicines given today"
        aria-valuemin={0}
        aria-valuemax={row.total}
        aria-valuenow={given}
      >
        <span className="prx-progress__fill" style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}

function BillBadge({ row }) {
  if (row.has_final) {
    return Number(row.due) > 0 ? (
      <span className="bill-status phs-badge phs-badge--review">Due {inr(row.due)}</span>
    ) : (
      <span className="bill-status phs-badge prx-badge--paid">Billed</span>
    );
  }
  if (row.has_draft) return <span className="bill-status phs-badge">Draft</span>;
  return null;
}

export default function PharmacyPrescriptionsPage() {
  const [date, setDate] = useUrlState("date", localDate());
  const [category, setCategory] = useUrlState("category", "ready");
  const [page, setPage] = useUrlState("page", 1, asNumber);
  const [patientId, setPatientId] = useUrlState("patient", "");
  const { search, setSearch, q } = useUrlSearch("q", () => setPage(1));
  usePharmacyLive();
  const detailRef = useRef(null);
  const [listWidth, setListWidth] = useListWidth(LIST_WIDTH);

  useEffect(() => {
    if (!patientId || !window.matchMedia?.("(max-width: 960px)").matches) return;
    detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [patientId]);

  const query = useRxQueue({
    date,
    category,
    ...(q ? { q } : {}),
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  const rows = query.data?.rows ?? [];

  return (
    <PharmacyShell
      icon={ClipboardList}
      title="Prescriptions"
      info="Bill prescribed medicines and collect payment"
      fill
      className="prx"
    >
      <div className="prx-layout" style={{ "--prx-list": `${listWidth}px` }}>
        <section className="flow-card prx-list" aria-labelledby="prx-list-title">
          <div className="fset__cardhead">
            <CardTitle icon={Users} id="prx-list-title">
              Patients
            </CardTitle>
            <span className="fset__count">{query.data?.total ?? 0}</span>
          </div>
          <div className="prx-filters">
            <FormField label="Date">
              <DateInput
                value={date}
                maxDate={localDate()}
                onChange={(value) => {
                  setDate(value);
                  setPage(1);
                  setPatientId("");
                }}
              />
            </FormField>
            <FormField label="Search">
              <input
                type="search"
                className="jb-assign"
                placeholder="Name, file number or mobile"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </FormField>
            <PillGroup
              label="Show patients"
              value={category}
              options={CATEGORIES.map((c) => ({
                ...c,
                label: query.data ? `${c.label} (${query.data.categories[c.key]})` : c.label,
              }))}
              onChange={(key) => {
                setCategory(key);
                setPage(1);
              }}
            />
          </div>

          {query.isError ? (
            <ListFailed onRetry={query.refetch}>
              Unable to load prescriptions. Please try again.
            </ListFailed>
          ) : query.isLoading ? (
            <ListLoading>Loading…</ListLoading>
          ) : !rows.length ? (
            <ListEmpty>
              {q ? "No patient matches your search." : (EMPTY[category] ?? EMPTY.all)}
            </ListEmpty>
          ) : (
            <>
              <ul className="prx-patients">
                {rows.map((row) => {
                  const on = patientId === String(row.patient_id);
                  return (
                    <li key={row.patient_id}>
                      <button
                        type="button"
                        className={`prx-row${on ? " is-on" : ""}`}
                        aria-current={on ? "true" : undefined}
                        onClick={() => setPatientId(String(row.patient_id))}
                      >
                        <span className="prx-row__top">
                          <span className="prx-row__name">{row.name}</span>
                          <BillBadge row={row} />
                        </span>
                        <span className="prx-row__meta">
                          {[row.file_no, doctorLabel(row.doctor_name)].filter(Boolean).join(" · ")}
                        </span>
                        <FlowStatus status={row.current_status} label={row.status_label} />
                        <Progress row={row} />
                        <span className="prx-row__last">
                          <History size={13} aria-hidden="true" />
                          {row.last_collected
                            ? `Last collected ${showDate(row.last_collected)}`
                            : "First collection from us"}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={query.data?.total ?? 0}
                onChange={setPage}
                disabled={query.isFetching}
                unit="patients"
              />
            </>
          )}
        </section>
        <ListResizer width={listWidth} limits={LIST_WIDTH} onChange={setListWidth} />

        <section ref={detailRef} className="prx-detail" aria-label="Prescription and bill">
          {patientId ? (
            <RxPatientPane key={`${patientId}:${date}`} patientId={patientId} date={date} />
          ) : (
            <div className="phb-nolines">
              <ClipboardList size={20} className="phb-nolines__icon" aria-hidden="true" />
              <p className="phb-nolines__title">Choose a patient</p>
              <p className="phs-meta">Their prescription opens here, split by what is in stock.</p>
            </div>
          )}
        </section>
      </div>
    </PharmacyShell>
  );
}
