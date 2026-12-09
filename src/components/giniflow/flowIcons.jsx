import {
  Activity,
  ArrowRight,
  ArrowUp,
  CircleAlert,
  CircleCheck,
  ClipboardList,
  CreditCard,
  FlaskConical,
  HeartPulse,
  Hospital,
  Hourglass,
  Lightbulb,
  Pill,
  ScanLine,
  Stethoscope,
  Upload,
  UserCog,
  UserRound,
  Wallet,
} from "lucide-react";

const COLUMN_ICONS = {
  checked_in: Hospital,
  vitals: Stethoscope,
  lab: FlaskConical,
  machine: Activity,
  sd: UserCog,
  wait_doctor: Hourglass,
  doctor: UserRound,
  xray: ScanLine,
  echo: HeartPulse,
  rx: ClipboardList,
  pharmacy: Pill,
  done: CircleCheck,
};

const HINT_ICONS = {
  "→": ArrowRight,
  "💡": Lightbulb,
  "💳": CreditCard,
  "🧪": FlaskConical,
  "💰": Wallet,
  "📤": Upload,
};

const PRIORITY_ICONS = { urgent: CircleAlert, high: ArrowUp };

export function Ico({ icon: Icon, size = 12, className = "" }) {
  if (!Icon) return null;
  return (
    <Icon
      size={size}
      strokeWidth={2.25}
      aria-hidden="true"
      focusable="false"
      className={`gf-ico${className ? ` ${className}` : ""}`}
    />
  );
}

export function ColumnIcon({ columnKey, size = 14 }) {
  return <Ico icon={COLUMN_ICONS[columnKey]} size={size} />;
}

export function HintIcon({ icon, size = 11 }) {
  const Icon = HINT_ICONS[icon];
  if (Icon) return <Ico icon={Icon} size={size} />;
  return icon ? <span aria-hidden="true">{icon}</span> : null;
}

export function PriorityIcon({ priority, size = 11 }) {
  return <Ico icon={PRIORITY_ICONS[priority]} size={size} />;
}
