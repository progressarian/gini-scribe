import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  CalendarSync,
  CalendarX2,
  CircleHelp,
  Clock,
  House,
  Phone,
  PhoneCall,
  PhoneMissed,
  PhoneOff,
  Repeat,
  Stethoscope,
  UserPlus,
  Users,
} from "lucide-react";
import api from "../services/api";
import { todayInIndia } from "../components/billing/RequestFilters";
import DatePicker from "../components/DatePicker.jsx";
import LoadFailed from "../components/billing/reportView/LoadFailed";
import Ico from "../components/giniflow/Ico";
import LoadingRows from "../components/giniflow/LoadingRows";
import StationBar from "../components/giniflow/StationBar";
import LabSection, { LabEmpty } from "../components/giniflow/lab/LabSection";
import { Tile } from "../components/giniflow/lab/LabStageTiles";
import "../styles/giniflow-station.css";
import "../components/giniflow/lab/labRoom.css";
import "./OBTDashboardPage.css";

const tomorrowInIndia = () => {
  const day = new Date(`${todayInIndia()}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
};

const prettyDate = (day) =>
  day
    ? new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "Choose a date";

const DATE_STYLE = {
  height: 32,
  padding: "0 10px 0 32px",
  borderColor: "var(--bd2)",
  borderRadius: "var(--r)",
  fontSize: 12,
  fontWeight: 600,
};

const CALL_TILES = [
  { key: "total", label: "Appointments", sub: "for this day", icon: Users, tone: "all" },
  { key: "need_call", label: "Still to call", icon: Phone, tone: "due" },
  { key: "spoke", label: "Spoke", sub: "call answered", icon: PhoneCall, tone: "good" },
  { key: "not_picked", label: "No answer", sub: "not picked up", icon: PhoneMissed, tone: "bad" },
  {
    key: "unreachable",
    label: "Unreachable",
    sub: "could not connect",
    icon: PhoneOff,
    tone: "due",
  },
  {
    key: "call_later",
    label: "Will call later",
    sub: "asked for another time",
    icon: Clock,
    tone: "due",
  },
  {
    key: "rescheduled",
    label: "Rescheduled",
    sub: "moved to a new date",
    icon: CalendarSync,
    tone: "info",
  },
  {
    key: "no_call_needed",
    label: "No call needed",
    sub: "nothing to do",
    icon: CalendarDays,
    tone: "all",
  },
];

const visitLook = (type) => {
  const name = (type || "").toLowerCase();
  if (name.startsWith("new")) return { icon: UserPlus, tone: "info" };
  if (name.startsWith("follow")) return { icon: Repeat, tone: "all" };
  if (name === "not set") return { icon: CircleHelp, tone: "due" };
  return { icon: Stethoscope, tone: "all" };
};

const shareOf = (count, total) =>
  total ? `${Math.round((count / total) * 100)}% of the day` : "for this day";

const usePart = (part, date) =>
  useQuery({
    queryKey: ["obtDashboard", part, date],
    queryFn: async () => (await api.get(`/api/obt-dashboard/${part}`, { params: { date } })).data,
    enabled: Boolean(date),
    staleTime: 20_000,
    refetchInterval: 60_000,
  });

function DateControls({ date, onDate }) {
  const days = [
    ["Today", todayInIndia()],
    ["Tomorrow", tomorrowInIndia()],
  ];
  return (
    <div className="obt-dates" role="group" aria-label="Day shown">
      {days.map(([label, day]) => (
        <button
          key={label}
          type="button"
          className={`station-bar-btn${date === day ? " obt-dates__on" : ""}`}
          aria-pressed={date === day}
          onClick={() => onDate(day)}
        >
          {label}
        </button>
      ))}
      <div className="obt-dates__picker">
        <DatePicker
          ariaLabel="Dashboard date"
          value={date}
          onChange={onDate}
          clearable={false}
          yearNav
          style={DATE_STYLE}
        />
      </div>
    </div>
  );
}

function VisitTypes({ query, total }) {
  if (query.isLoading) return <LoadingRows label="Loading visit types" rows={2} />;
  if (query.isError && !query.data)
    return (
      <LoadFailed
        title="Unable to load the visit types"
        error={query.error}
        onRetry={query.refetch}
      />
    );
  const visitTypes = query.data?.visitTypes ?? [];
  if (!visitTypes.length)
    return (
      <LabEmpty icon={CalendarX2} title="No appointments on this day">
        Choose another date to see its visit types.
      </LabEmpty>
    );
  return (
    <div className="obt-grid">
      {visitTypes.map((visit) => (
        <Tile
          key={visit.type}
          ready
          {...visitLook(visit.type)}
          label={visit.type}
          sub={shareOf(visit.count, total)}
          value={visit.count}
        />
      ))}
    </div>
  );
}

export default function OBTDashboardPage() {
  const [date, setDate] = useState(tomorrowInIndia);
  const calls = usePart("summary", date);
  const types = usePart("visit-types", date);
  const summary = calls.data?.summary;
  const callsFailed = calls.isError && !calls.data;
  const refreshing =
    (calls.isFetching && !calls.isLoading) || (types.isFetching && !types.isLoading);

  return (
    <main className="gf lab-room obt">
      <StationBar
        icon={<Ico as={PhoneCall} size={16} />}
        title="OBT Dashboard"
        sub={`${prettyDate(date)}${refreshing ? " · refreshing…" : ""}`}
        failed={calls.isError || types.isError}
        showStations={false}
        tools={<DateControls date={date} onDate={setDate} />}
      />
      <div className="scroll">
        <div className="inner">
          <LabSection icon={PhoneCall} title="Calling">
            {callsFailed ? (
              <LoadFailed
                title="Unable to load the calling figures"
                error={calls.error}
                onRetry={calls.refetch}
              />
            ) : (
              <div className="obt-grid">
                {CALL_TILES.map((tile) => (
                  <Tile
                    key={tile.key}
                    ready={Boolean(summary)}
                    loading={calls.isLoading}
                    icon={tile.icon}
                    tone={tile.tone}
                    label={tile.label}
                    sub={
                      tile.key === "need_call"
                        ? `${summary?.not_called ?? 0} not called yet`
                        : tile.sub
                    }
                    value={summary?.[tile.key] ?? 0}
                  />
                ))}
              </div>
            )}
          </LabSection>

          <LabSection icon={Stethoscope} title="Visit type">
            <VisitTypes query={types} total={summary?.total} />
          </LabSection>

          {callsFailed ? null : (
            <LabSection icon={House} title="Home collection">
              <div className="obt-grid">
                <Tile
                  ready={Boolean(summary)}
                  loading={calls.isLoading}
                  icon={House}
                  tone="info"
                  label="Needs home collection"
                  sub={`of ${summary?.total ?? 0} for this day`}
                  value={summary?.home_collection ?? 0}
                />
              </div>
            </LabSection>
          )}
        </div>
      </div>
    </main>
  );
}
