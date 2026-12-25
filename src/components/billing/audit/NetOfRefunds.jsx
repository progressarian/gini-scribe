import { fromPaise } from "../format";

export default function NetOfRefunds({ net, refunded }) {
  if (!(refunded > 0)) return null;
  return (
    <p className="flow-muted audit-net">
      {fromPaise(net + refunded)} received − {fromPaise(refunded)} refunded
    </p>
  );
}
