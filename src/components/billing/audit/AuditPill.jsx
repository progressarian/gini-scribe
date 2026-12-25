export const STATUS_TONE = { draft: "draft", final: "final", cancelled: "cancelled" };
export const PAYMENT_TONE = {
  paid: "ok",
  partial: "warn",
  unpaid: "bad",
  no_charge: "muted",
  not_applicable: "muted",
};

export default function AuditPill({ tone, children }) {
  return <span className={`audit-pill audit-pill--${tone}`}>{children}</span>;
}
