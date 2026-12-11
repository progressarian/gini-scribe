import { Apple, FlaskConical, PersonStanding, Pill, Scan, Stethoscope, Users } from "lucide-react";

const ICONS = {
  Therapy: PersonStanding,
  Scan,
  "Blood test": FlaskConical,
  Doctor: Stethoscope,
  Pharmacy: Pill,
  Diet: Apple,
  Camp: Users,
};

export default function RequestIcon({ kind }) {
  const Icon = ICONS[kind] || Stethoscope;
  return (
    <span className="preq-icon" aria-hidden="true">
      <Icon size={26} />
    </span>
  );
}
