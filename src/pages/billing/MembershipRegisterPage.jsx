import { useEffect, useId, useState } from "react";
import {
  APPOINTMENT_STATUS_LABELS,
  MEMBERSHIP_APPOINTMENT_FILTERS,
  MEMBERSHIP_CARD_STATUSES,
  MEMBERSHIP_SORTS,
} from "../../../shared/billingVocab";
import { useMembershipRegister } from "../../queries/hooks/useBilling";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions";
import { requestErrorOf } from "../../components/billing/format";
import { fmtDate } from "../../utils/helpers";
import FilterPopover from "../../components/billing/FilterPopover";
import { CardDetail, StatusBadge } from "../../components/billing/counter/MembershipsPanel";
import MembershipCardAdd from "../../components/billing/counter/MembershipCardAdd";
import "../../styles/flow.css";
import "../../styles/giniflow-station.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "./billingReports.css";
import "./cghsRegister.css";
import "./billingCounter.css";
import "./membershipRegister.css";

const NO_FILTERS = { q: "", status: "", appointments: "", sort: MEMBERSHIP_SORTS[0].key };
const SHOWN_APPOINTMENTS = 3;

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

const appointmentText = (appt) =>
  [
    fmtDate(appt.date),
    appt.time,
    appt.doctor,
    appt.visit_type,
    APPOINTMENT_STATUS_LABELS[appt.status] ?? appt.status,
  ]
    .filter(Boolean)
    .join(" · ");

function Filters({ filters, onChange }) {
  const id = useId();
  const set = (key) => (e) => onChange({ ...filters, [key]: e.target.value });
  const select = (key, label, choices, blankLabel) => (
    <div className="fset__field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <select id={`${id}-${key}`} className="jb-assign" value={filters[key]} onChange={set(key)}>
        {blankLabel ? <option value="">{blankLabel}</option> : null}
        {choices.map((choice) => (
          <option key={choice.key} value={choice.key}>
            {choice.label}
          </option>
        ))}
      </select>
    </div>
  );
  const active = ["status", "appointments"].filter((key) => filters[key]).length;
  const cleared = !active && !filters.q && filters.sort === NO_FILTERS.sort;
  return (
    <div className="reg-bar" role="search" aria-label="Membership filters">
      <label className="cghs-sr" htmlFor={`${id}-q`}>
        Search
      </label>
      <input
        id={`${id}-q`}
        type="search"
        className="jb-assign dues-search"
        value={filters.q}
        onChange={set("q")}
        placeholder="Search name, UHID, phone or card no"
        maxLength={60}
      />
      <FilterPopover active={active} cleared={cleared} onClear={() => onChange(NO_FILTERS)}>
        {select("status", "Card status", MEMBERSHIP_CARD_STATUSES, "Active and used up")}
        {select("appointments", "Appointments", MEMBERSHIP_APPOINTMENT_FILTERS, "All")}
        {select("sort", "Sort", MEMBERSHIP_SORTS)}
      </FilterPopover>
    </div>
  );
}

function PendingAppointments({ row }) {
  if (!row.appointments.length) return <span className="flow-muted">None booked</span>;
  const shown = row.appointments.slice(0, SHOWN_APPOINTMENTS);
  const rest = row.appointments.slice(SHOWN_APPOINTMENTS);
  return (
    <>
      <strong>{plural(row.pending_count, "pending", "pending")}</strong>
      <ul className="mreg-appts">
        {shown.map((appt) => (
          <li key={appt.id}>{appointmentText(appt)}</li>
        ))}
      </ul>
      {rest.length ? (
        <details className="mreg-more">
          <summary>{plural(rest.length, "more appointment", "more appointments")}</summary>
          <ul className="mreg-appts">
            {rest.map((appt) => (
              <li key={appt.id}>{appointmentText(appt)}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

function RegisterTable({ rows, onOpen, onEdit }) {
  return (
    <table className="flow-table" aria-label="Membership cards">
      <thead>
        <tr>
          <th>Card</th>
          <th>Member</th>
          <th>Member since</th>
          <th className="cghs-num">Consultations left</th>
          <th className="cghs-num">Dietitian left</th>
          <th>Pending appointments</th>
          <th>Last visit</th>
          <th className="bill-items__actions-head">Actions</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td data-label="Card">
              <strong className="mreg-card-no">{row.card_no}</strong>
              <div className="flow-muted">{row.plan.name}</div>
              <StatusBadge status={row.status} />
            </td>
            <td data-label="Member">
              <strong>{row.holder.name}</strong>
              <div className="flow-muted">
                {row.holder.file_no || "—"}
                {row.holder.phone ? ` · ${row.holder.phone}` : ""}
              </div>
            </td>
            <td data-label="Member since">
              {row.started_on ? fmtDate(row.started_on) : "Not recorded"}
              <div className="flow-muted">
                {row.source === "import" ? "Before Scribe billing" : row.sold_bill_no || "—"}
              </div>
            </td>
            <td data-label="Consultations left" className="cghs-num">
              <strong>{row.consult_left}</strong> of {row.consult_total}
            </td>
            <td data-label="Dietitian left" className="cghs-num">
              {row.dietitian_total ? `${row.dietitian_left} of ${row.dietitian_total}` : "—"}
            </td>
            <td data-label="Pending appointments">
              <PendingAppointments row={row} />
            </td>
            <td data-label="Last visit">{row.last_visit_on ? fmtDate(row.last_visit_on) : "—"}</td>
            <td data-label="" className="bill-items__actions">
              <div className="mreg-actions">
                <button
                  type="button"
                  className="flow-btn flow-btn-ghost flow-btn-mini"
                  aria-label={`Open card ${row.card_no} of ${row.holder.name}`}
                  onClick={() => onOpen(row.id)}
                >
                  Open card
                </button>
                {onEdit ? (
                  <button
                    type="button"
                    className="flow-btn flow-btn-ghost flow-btn-mini"
                    aria-label={`Edit card ${row.card_no} of ${row.holder.name}`}
                    onClick={() => onEdit(row.id)}
                  >
                    Edit
                  </button>
                ) : null}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Pager({ data, onPage }) {
  const first = (data.page - 1) * data.page_size + 1;
  const last = first + data.rows.length - 1;
  return (
    <nav className="bill-import__pager" aria-label="Membership pages">
      <button
        type="button"
        className="flow-btn flow-btn-ghost flow-btn-mini"
        disabled={data.page <= 1}
        onClick={() => onPage(data.page - 1)}
      >
        Previous
      </button>
      <span className="flow-muted">
        Page {data.page} of {data.pages} · cards {data.rows.length ? first : 0}–
        {data.rows.length ? last : 0} of {data.totals.cards}
      </span>
      <button
        type="button"
        className="flow-btn flow-btn-ghost flow-btn-mini"
        disabled={data.page >= data.pages}
        onClick={() => onPage(data.page + 1)}
      >
        Next
      </button>
    </nav>
  );
}

export default function MembershipRegisterPage() {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [openCard, setOpenCard] = useState(null);
  const [adding, setAdding] = useState(false);
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const canEdit = hasCapability(role, CAPABILITIES.BILLING_MEMBERSHIP_EDIT);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.q.trim()), 250);
    return () => clearTimeout(timer);
  }, [filters.q]);

  const register = useMembershipRegister({ ...filters, q: search, page });
  const data = register.data;
  const rows = data?.rows ?? [];
  const totals = data?.totals ?? { cards: 0, with_pending: 0, pending_appointments: 0 };
  const filtered = Boolean(search || filters.status || filters.appointments);

  const changeFilters = (next) => {
    setFilters(next);
    setPage(1);
  };

  if (adding) {
    return (
      <div className="gf">
        <div className="scroll mreg-scroll">
          <div className="flow-root fset bill-ui cghs-page reg-compact">
            <div className="flow-card bill-stack">
              <MembershipCardAdd
                onDone={(card) => {
                  setAdding(false);
                  setOpenCard({ id: card.id, edit: false });
                }}
                onCancel={() => setAdding(false)}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (openCard) {
    return (
      <div className="gf">
        <div className="scroll mreg-scroll">
          <div className="flow-root fset bill-ui cghs-page reg-compact">
            <div className="flow-card bill-stack">
              <CardDetail
                key={`${openCard.id}:${openCard.edit}`}
                cardId={openCard.id}
                startEditing={openCard.edit}
                onBack={() => setOpenCard(null)}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="gf">
      <div className="scroll mreg-scroll">
        <div className="flow-root fset bill-ui cghs-page reg-compact">
          <div className="flow-card bill-stack">
            <div className="fset__cardhead reg-head">
              <h1 className="flow-sec-title">Memberships</h1>
              <Filters filters={filters} onChange={changeFilters} />
              <p className="cghs-totals reg-total" aria-live="polite">
                <strong>{plural(totals.cards, "member", "members")}</strong> ·{" "}
                <strong>{totals.with_pending}</strong> with a pending appointment ·{" "}
                {plural(totals.pending_appointments, "appointment", "appointments")} pending
              </p>
              {canEdit ? (
                <button
                  type="button"
                  className="flow-btn flow-btn-primary flow-btn-mini reg-export"
                  onClick={() => setAdding(true)}
                >
                  Add membership
                </button>
              ) : null}
            </div>
            {register.isLoading ? (
              <div className="fset__cardsub" role="status">
                Loading memberships…
              </div>
            ) : register.isError ? (
              <div className="fset__cardsub" role="alert">
                {requestErrorOf(register.error, "Could not load the memberships")}{" "}
                <button
                  type="button"
                  className="flow-btn flow-btn-ghost flow-btn-mini"
                  onClick={() => register.refetch()}
                >
                  Try again
                </button>
              </div>
            ) : !rows.length ? (
              <div className="bill-allclear" role="status">
                {filtered
                  ? "No membership matches the current search or filters."
                  : "No memberships yet."}
                {filtered ? (
                  <button
                    type="button"
                    className="flow-btn flow-btn-ghost flow-btn-mini"
                    onClick={() => changeFilters(NO_FILTERS)}
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                <div className="fset__scroll fset__scroll--wide">
                  <RegisterTable
                    rows={rows}
                    onOpen={(id) => setOpenCard({ id, edit: false })}
                    onEdit={canEdit ? (id) => setOpenCard({ id, edit: true }) : null}
                  />
                </div>
                <Pager data={data} onPage={setPage} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
