import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  Bone,
  ClipboardList,
  ConciergeBell,
  Heart,
  HeartPulse,
  ListChecks,
  Map,
  Microscope,
  Pill,
  Stethoscope,
  Syringe,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { Link } from "react-router-dom";
import { LoadingCount } from "../../components/giniflow/LoadingRows";
import api from "../../services/api";
import useAuthStore from "../../stores/authStore";
import {
  GINIFLOW_LAUNCHER_CAPABILITY,
  hasCapability,
  normalizeRole,
  ROLES,
} from "../../../shared/permissions.js";
import "../../styles/giniflow-theme.css";
import "./StationsLauncherPage.css";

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
    icon: ListChecks,
    name: "Triage",
    desc: "Tomorrow's list · reports in · categorise · assign",
    href: "/giniflow/triage",
  },
  {
    key: "manager",
    icon: Map,
    name: "Flow Coordinator",
    desc: "Real-time floor view · patient tracking · bottleneck alerts",
    href: "/giniflow/manager",
  },
  {
    key: "vitals",
    icon: Activity,
    name: "Vitals Station",
    desc: "Weight · BP · pulse · SpO2 · voice entry",
    href: "/giniflow/station/vitals",
  },
  {
    key: "reception",
    icon: ConciergeBell,
    name: "Reception",
    desc: "Check-ins, billing and refunds at the front desk",
    href: "/giniflow/station/reception",
  },
  {
    key: "lab_collect",
    icon: Syringe,
    name: "Lab 1 — Collection",
    desc: "Test ordered · collect the sample · send it to the lab",
    href: "/giniflow/station/lab/collection",
  },
  {
    key: "lab_process",
    icon: Microscope,
    name: "Lab 2 — Processing",
    desc: "Receive the sample · run it · upload the report",
    href: "/giniflow/station/lab/processing",
  },
  {
    key: "machine",
    icon: HeartPulse,
    name: "Machine Tests",
    desc: "ABI · VPT · Fundus · TMT · ECG — call the patient, run the machine, file the report",
    href: "/giniflow/station/machine",
  },
  {
    key: "echo",
    icon: Heart,
    name: "Echo Station",
    desc: "2D Echo — call the patient, run the scan, file the report",
    href: "/giniflow/station/echo",
  },
  {
    key: "xray",
    icon: Bone,
    name: "X-Ray Station",
    desc: "X-Ray — call the patient, run the scan, file the report",
    href: "/giniflow/station/xray",
  },
  {
    key: "mo_sd",
    icon: Stethoscope,
    name: "Chief Endocrinologist",
    desc: "Workup · plan · order tests · ready for doctor",
    href: "/giniflow/station/mo",
  },
  {
    key: "doctor",
    icon: UserRound,
    name: "Consultant",
    desc: "Brief · labs · prescription · plan",
    href: "/giniflow/station/doctor",
  },
  {
    key: "rx",
    icon: ClipboardList,
    name: "Prescription Explain",
    desc: "Explain the prescription · print for the patient · send to pharmacy",
    href: "/giniflow/station/rx",
  },
  {
    key: "pharmacy",
    icon: Pill,
    name: "Pharmacy",
    desc: "Dispense · patient counselling · exit confirmation",
    href: "/giniflow/station/pharmacy",
  },
  {
    key: "referrals",
    icon: ArrowUpRight,
    name: "Referrals",
    desc: "Today's external referrals · generate referral letters · track specialist follow-up",
    href: "/giniflow/station/referrals",
  },
];

const HIDDEN_STATIONS_BY_ROLE = {
  [ROLES.LAB_ADMIN]: ["manager", "machine"],
};

export default function StationsLauncherPage() {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const { data, isPending, isError } = useQuery({
    queryKey: ["giniflow", "stations", "summary"],
    queryFn: async () => (await api.get("/api/giniflow/stations/summary")).data,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });

  const stations = data?.stations || {};
  const role = normalizeRole(doctor?.role);
  const rxMo = role === ROLES.RX_MO;
  const hiddenStations = HIDDEN_STATIONS_BY_ROLE[role] || [];
  const chiefName = doctor?.assists?.chief ? doctor.assists.name : null;
  const visible = STATIONS.filter(
    (s) =>
      !hiddenStations.includes(s.key) &&
      (!s.href || hasCapability(doctor, GINIFLOW_LAUNCHER_CAPABILITY[s.key])) &&
      !(s.key === "doctor" && doctor?.has_rx_mos) &&
      !(rxMo && s.key === "mo_sd" && !chiefName) &&
      !(rxMo && s.key === "doctor" && chiefName),
  );
  const today = new Date().toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return (
    <div className="gf gf-land">
      <p className="land-date">Choose your station · {today}</p>

      {data?.bottleneck && (
        <p className="land-alert" role="status">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>
            Bottleneck right now: <strong>{data.bottleneck.label}</strong>
          </span>
        </p>
      )}

      {visible.length === 0 ? (
        <p className="land-empty">
          No stations are assigned to your role yet. Ask an admin for access.
        </p>
      ) : (
        <ul className="role-grid">
          {visible.map((s) => {
            const live = stations[s.key];
            const Icon = s.icon;
            const assisting = rxMo && ["mo_sd", "doctor"].includes(s.key);
            const body = (
              <>
                <span className="rc-ico">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <span className="rc-name">
                  {assisting
                    ? s.key === "mo_sd"
                      ? `${s.name} · ${chiefName}`
                      : "Prescriptions"
                    : s.name}
                </span>
                <span className="rc-desc">
                  {assisting
                    ? s.key === "mo_sd"
                      ? `Work ${chiefName}'s patients assigned to you, on the screen ${chiefName} uses`
                      : "Write prescriptions for the patients assigned to you by any consultant"
                    : s.desc}
                </span>
                {s.href && isPending ? (
                  <span className="rc-count rc-loading" role="status">
                    <LoadingCount />
                  </span>
                ) : s.href && isError && !live ? (
                  <span className="rc-count rc-soon">Count unavailable</span>
                ) : s.href ? (
                  <>
                    <span
                      className={`rc-count rc-count--${live?.count === 0 ? "teal" : (live?.tone ?? "teal")}`}
                    >
                      {live?.label ?? "open the counter"}
                    </span>
                    {assisting && live?.assigned === 0 && (
                      <span className="rc-note">Assigned from the triage board</span>
                    )}
                  </>
                ) : (
                  <span className="rc-count rc-soon">Coming soon</span>
                )}
              </>
            );
            return (
              <li key={s.key}>
                {s.href ? (
                  <Link className="role-card" to={s.href}>
                    {body}
                  </Link>
                ) : (
                  <div className="role-card is-disabled" aria-disabled="true">
                    {body}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
