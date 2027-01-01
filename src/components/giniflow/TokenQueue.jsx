import { errorText } from "../../lib/errorText";
import { useMemo, useState } from "react";
import {
  Hourglass,
  Layers,
  SearchX,
  Stethoscope,
  Ticket,
  TicketX,
  TriangleAlert,
} from "lucide-react";
import SearchBox from "../ui/SearchBox";
import TimePicker from "../ui/TimePicker";
import DatePicker from "../DatePicker";
import Ico from "./Ico";
import LoadingRows from "./LoadingRows";
import TokenInput from "./TokenInput";
import LabSection, { LabEmpty } from "./lab/LabSection";
import { FilterTiles } from "./lab/LabStageTiles";
import useDebounced from "../../hooks/useDebounced";
import { useSetToken, useTokenQueue } from "../../queries/hooks/useGiniflowTokens";
import { istClock } from "../../../shared/homeCollection.js";
import { isEmergencyToken } from "../../../shared/giniflowStatus.js";
import RecentConsultChip from "./RecentConsultChip.jsx";
import InfoTip from "../ui/InfoTip";
import "./lab/labRoom.css";
import "./tokenQueue.css";
import { doctorLabel } from "../../../shared/labOnly.js";

const EMPTY_FILTERS = { from: "", to: "", q: "" };

const VIEWS = {
  all: { label: "All", sub: "in the list", icon: Layers, has: () => true },
  untokened: {
    label: "No token",
    sub: "still to be given",
    icon: TicketX,
    has: (row) => row.token == null,
  },
  waiting_chief: {
    label: "Waiting for Chief",
    sub: "ready to be seen",
    icon: Hourglass,
    has: (row) => row.stage === "waiting_chief",
  },
  with_chief: {
    label: "With Chief",
    sub: "in the room now",
    icon: Stethoscope,
    has: (row) => row.stage === "with_chief",
  },
};

function TokenRow({ row, compact }) {
  const setToken = useSetToken();
  const tone =
    row.token == null ? " tq-row--none" : isEmergencyToken(row.token) ? " tq-row--emergency" : "";
  const doctor = doctorLabel(row.doctorName);
  return (
    <tr className={`tq-row${tone}`}>
      <td className="tq-order">
        <span className="tq-order__no">{row.position ?? "—"}</span>
      </td>
      <th scope="row" className="tq-patient">
        <span className="tq-patient__name" title={row.name}>
          {row.name}
        </span>
        <span className="tq-patient__meta">
          {[row.fileNo, [row.age, row.sex?.[0]].filter(Boolean).join("")]
            .filter(Boolean)
            .join(" · ")}
          <RecentConsultChip recent={row.recentConsult} />
        </span>
      </th>
      <td className="tq-tokencell" data-label="Token">
        <TokenInput row={row} setToken={setToken} />
      </td>
      <td data-label="Status">
        <span className="tq-status" data-tone={row.stage || "other"}>
          {row.statusLabel}
        </span>
      </td>
      <td className="tq-num" data-label="Appointment">
        {row.appointmentTime || "—"}
      </td>
      <td className="tq-num" data-label="Arrived">
        {row.arrivedAt ? istClock(row.arrivedAt) : <span className="tq-muted">Not arrived</span>}
      </td>
      <td data-label="Consultant">
        <span className="tq-doctor" title={doctor || undefined}>
          {doctor || "—"}
        </span>
      </td>
      {!compact && (
        <td className="tq-setby" data-label="Token set by">
          {row.tokenSetBy ? (
            <>
              <span className="tq-setby__who" title={row.tokenSetBy}>
                {row.tokenSetBy}
              </span>
              <small>{istClock(row.tokenSetAt)}</small>
            </>
          ) : (
            "—"
          )}
        </td>
      )}
    </tr>
  );
}

function EmptyState({ hasConsultants, filtered, onClear }) {
  if (!hasConsultants)
    return (
      <LabEmpty icon={Ticket} title="No consultant uses the token queue yet">
        An administrator turns it on per consultant in Doctor Management → “Token queue at Chief
        Endocrinologist”.
      </LabEmpty>
    );
  if (filtered)
    return (
      <LabEmpty
        icon={SearchX}
        title="No patients found"
        action={{ label: "Clear filters", onClick: onClear }}
      >
        No patients match the current filters.
      </LabEmpty>
    );
  return (
    <LabEmpty icon={Ticket} title="No patients found">
      No patients of token-queue consultants are booked for this day yet.
    </LabEmpty>
  );
}

const COLUMNS = ["Order", "Patient", "Token", "Status", "Appointment", "Arrived", "Consultant"];

export default function TokenQueue({ date: fixedDate, compact = false }) {
  const [pickedDate, setPickedDate] = useState("");
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [view, setView] = useState("all");
  const q = useDebounced(filters.q, 300);
  const date = fixedDate ?? pickedDate;
  const { data, isLoading, isError, error, refetch, isFetching } = useTokenQueue({
    date,
    from: filters.from,
    to: filters.to,
    q,
  });

  const set = (key) => (value) => setFilters((f) => ({ ...f, [key]: value ?? "" }));
  const filtered =
    view !== "all" || Object.keys(EMPTY_FILTERS).some((k) => filters[k] !== EMPTY_FILTERS[k]);
  const clear = () => {
    setFilters(EMPTY_FILTERS);
    setView("all");
  };
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const shown = rows.filter(VIEWS[view].has);
  const tokened = rows.filter((r) => r.token != null).length;
  const columns = compact ? COLUMNS : [...COLUMNS, "Token set by"];

  const orderTip = (
    <InfoTip label="the token order">
      Token 0 is for an emergency and goes to the top. Then the lowest token sees the Chief
      Endocrinologist first; the same token goes by arrival. Patients without a token follow.
    </InfoTip>
  );
  const summary = isLoading
    ? "Loading patients…"
    : isError && !data
      ? ""
      : `${tokened} of ${rows.length} with a token${isFetching ? " · updating…" : ""}`;

  const list = (
    <>
      <div className="tq-filters" role="search" aria-label="Filter tokens">
        <div className="tq-filters__search">
          <SearchBox
            value={filters.q}
            onChange={set("q")}
            placeholder="Search by patient name, UHID or phone"
            label="Search patients"
            alwaysOpen
          />
        </div>
        {fixedDate === undefined && (
          <div className="tq-filters__day">
            <DatePicker
              value={pickedDate}
              onChange={(d) => setPickedDate(d || "")}
              placeholder="Today"
              ariaLabel="Day"
            />
          </div>
        )}
        <TimePicker
          value={filters.from}
          onChange={set("from")}
          ariaLabel="Appointment from"
          placeholder="From any time"
          tone="brand"
        />
        <TimePicker
          value={filters.to}
          onChange={set("to")}
          ariaLabel="Appointment until"
          placeholder="Until any time"
          tone="brand"
        />
        {filtered && (
          <button type="button" className="tq-clear" onClick={clear}>
            Clear filters
          </button>
        )}
        <p className="tq-summary">
          <span aria-live="polite">{summary}</span>
          {orderTip}
        </p>
      </div>

      {isLoading ? (
        <LoadingRows label="Loading the token list" type="table" rows={6} className="tq-loading" />
      ) : isError && !data ? (
        <div role="alert">
          <LabEmpty
            icon={TriangleAlert}
            title="Unable to load the token list"
            action={{ label: "Try again", onClick: () => refetch() }}
          >
            {errorText(error)}
          </LabEmpty>
        </div>
      ) : shown.length === 0 ? (
        <EmptyState
          hasConsultants={(data?.consultants ?? []).length > 0}
          filtered={filtered}
          onClear={clear}
        />
      ) : (
        <div className="tq-tablewrap">
          <table className="tq-table">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <TokenRow key={row.visitId} row={row} compact={compact} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );

  if (compact)
    return (
      <section className="tq tq--compact" aria-label="Chief Endocrinologist tokens">
        {list}
      </section>
    );

  return (
    <div className="tq lab-queue">
      <FilterTiles
        label="Filter tokens by status"
        ready={!!data}
        loading={isLoading}
        value={view}
        onChange={setView}
        tiles={Object.entries(VIEWS).map(([key, { label, sub, icon, has }]) => ({
          key,
          label,
          sub,
          icon,
          tone: key,
          count: rows.filter(has).length,
        }))}
      />
      <LabSection
        icon={Ticket}
        title="Chief Endocrinologist tokens"
        count={data ? shown.length : undefined}
      >
        {list}
      </LabSection>
    </div>
  );
}
