import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import useAuthStore from "../../stores/authStore";
import {
  GINIFLOW_LAUNCHER_CAPABILITY,
  hasCapability,
  normalizeRole,
  ROLES,
} from "../../../shared/permissions.js";
import StationDateFilter, {
  StationPastDayBanner,
} from "../../components/giniflow/StationDateFilter";
import useStationDate from "../../hooks/useStationDate";
import { longDay } from "../../components/billing/counter/CounterDate";
import "../../styles/giniflow-station.css";

// Every station a person can open, with what is waiting at each. The summary is
// filtered server-side by capability and always returns a value for a station
// the role may open, so a missing key means "not yours" and the tile is left out
// entirely — a nurse sees vitals and the board, a coordinator holding every desk
// sees all of them from one screen.
//
// Stations not built yet still appear, greyed with "Coming soon": the floor
// should be able to see what is coming.
const STATIONS = [
  {
    key: "triage",
    icon: "🗂",
    name: "Triage",
    desc: "Tomorrow's list · reports in · categorise · assign",
    href: "/giniflow/triage",
  },
  {
    key: "manager",
    icon: "🗺",
    name: "Flow Coordinator",
    desc: "Real-time floor view · patient tracking · bottleneck alerts",
    href: "/giniflow/manager",
  },
  {
    key: "vitals",
    icon: "⚖️",
    name: "Vitals Station",
    desc: "Weight · BP · pulse · SpO2 · voice entry",
    href: "/giniflow/station/vitals",
  },
  {
    key: "reception",
    icon: "🏥",
    name: "Reception",
    desc: "Check-ins, billing and refunds at the front desk",
    href: "/giniflow/station/reception",
  },
  {
    key: "lab_collect",
    icon: "🩸",
    name: "Lab 1 — Collection",
    desc: "Test ordered · collect the sample · send it to the lab",
    href: "/giniflow/station/lab/collection",
  },
  {
    key: "lab_process",
    icon: "🔬",
    name: "Lab 2 — Processing",
    desc: "Receive the sample · run it · upload the report",
    href: "/giniflow/station/lab/processing",
  },
  {
    key: "machine",
    icon: "🫀",
    name: "Machine Tests",
    desc: "ABI · VPT · Fundus · TMT · ECG — call the patient, run the machine, file the report",
    href: "/giniflow/station/machine",
  },
  {
    key: "echo",
    icon: "❤️",
    name: "Echo Station",
    desc: "2D Echo — call the patient, run the scan, file the report",
    href: "/giniflow/station/echo",
  },
  {
    key: "xray",
    icon: "🩻",
    name: "X-Ray Station",
    desc: "X-Ray — call the patient, run the scan, file the report",
    href: "/giniflow/station/xray",
  },
  {
    key: "mo_sd",
    icon: "👨‍⚕️",
    name: "Chief Endocrinologist",
    desc: "Workup · plan · order tests · ready for doctor",
    href: "/giniflow/station/mo",
  },
  {
    key: "doctor",
    icon: "🧑‍⚕️",
    name: "Consultant",
    desc: "Brief · labs · prescription · plan",
    href: "/giniflow/station/doctor",
  },
  {
    key: "rx",
    icon: "🗒️",
    name: "Prescription Explain",
    desc: "Explain the prescription · print for the patient · send to pharmacy",
    href: "/giniflow/station/rx",
  },
  {
    key: "pharmacy",
    icon: "💊",
    name: "Pharmacy",
    desc: "Dispense · patient counselling · exit confirmation",
    href: "/giniflow/station/pharmacy",
  },
  {
    key: "referrals",
    icon: "↗",
    name: "Referrals",
    desc: "Today's external referrals · generate referral letters · track specialist follow-up",
    href: "/giniflow/station/referrals",
  },
];

const TONE = {
  red: { background: "rgba(220,38,38,.2)", color: "#fca5a5" },
  blue: { background: "rgba(37,99,235,.2)", color: "#93c5fd" },
  teal: { background: "rgba(13,148,136,.2)", color: "#5dd6ca" },
};

export default function StationsLauncherPage() {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const { date, setDate, today } = useStationDate();
  const { data, isPending, isError } = useQuery({
    queryKey: ["giniflow", "stations", "summary", date || "today"],
    queryFn: async () =>
      (await api.get("/api/giniflow/stations/summary", { params: date ? { date } : {} })).data,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });

  const stations = data?.stations || {};
  const rxMo = normalizeRole(doctor?.role) === ROLES.RX_MO;
  const chiefName = doctor?.assists?.chief ? doctor.assists.name : null;
  const visible = STATIONS.filter(
    (s) =>
      (!s.href || hasCapability(doctor, GINIFLOW_LAUNCHER_CAPABILITY[s.key])) &&
      !(s.key === "doctor" && doctor?.has_rx_mos) &&
      !(rxMo && s.key === "mo_sd" && !chiefName) &&
      !(rxMo && s.key === "doctor" && chiefName),
  );
  const hrefFor = (href) => (date ? `${href}?date=${date}` : href);

  return (
    <div className="gf gf-land">
      <div className="land-logo">Gini Flow</div>
      <div className="land-sub">Choose your station · {longDay(date || today)}</div>
      <StationDateFilter date={date} today={today} onDate={setDate} />
      <StationPastDayBanner date={date} onToday={() => setDate("")} />

      {!date && data?.bottleneck && (
        <div className="land-alert">
          🚨 Bottleneck right now: <strong>{data.bottleneck.label}</strong>
        </div>
      )}

      {visible.length === 0 ? (
        <div className="land-sub">
          No stations are assigned to your role yet — ask an admin for access.
        </div>
      ) : (
        <div className="role-grid">
          {visible.map((s) => {
            const live = stations[s.key];
            const assisting = rxMo && ["mo_sd", "doctor"].includes(s.key);
            const body = (
              <>
                <div className="rc-ico">{s.icon}</div>
                <div className="rc-name">
                  {assisting
                    ? s.key === "mo_sd"
                      ? `${s.name} · ${chiefName}`
                      : "Prescriptions"
                    : s.name}
                </div>
                <div className="rc-desc">
                  {assisting
                    ? s.key === "mo_sd"
                      ? `Work ${chiefName}'s patients assigned to you, on the screen ${chiefName} uses`
                      : "Write prescriptions for the patients assigned to you by any consultant"
                    : s.desc}
                </div>
                {s.href && isPending ? (
                  <div className="rc-count rc-loading" role="status">
                    Loading…
                  </div>
                ) : s.href && isError && !live ? (
                  <div className="rc-count rc-soon">Count unavailable</div>
                ) : s.href ? (
                  <>
                    <div className="rc-count" style={TONE[live?.tone] || TONE.teal}>
                      {live?.label ?? "open the counter"}
                    </div>
                    {assisting && live?.assigned === 0 && (
                      <div className="rc-desc">Assigned from the triage board</div>
                    )}
                  </>
                ) : (
                  <div className="rc-count rc-soon">Coming soon</div>
                )}
              </>
            );
            return s.href ? (
              <a className="role-card" key={s.key} href={hrefFor(s.href)}>
                {body}
              </a>
            ) : (
              <div className="role-card is-disabled" key={s.key} aria-disabled="true">
                {body}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
