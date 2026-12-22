import { Barcode } from "lucide-react";
import Ico from "../Ico";

export default function LabNumber({ numbers, pending = false }) {
  const given = numbers.filter(Boolean);
  if (!given.length && !pending) return null;
  return (
    <span className={`lab-no${given.length ? "" : " is-pending"}`}>
      <Ico as={Barcode} size={13} />
      {given.length ? (
        <>
          Lab no. <strong>{given.join(", ")}</strong>
        </>
      ) : (
        "Lab no. is given when the labels are opened to print"
      )}
    </span>
  );
}
