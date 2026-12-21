import LoadDatePicker from "./LoadDatePicker.jsx";
import { homeCollectionLoadQuery } from "../../queries/hooks/useHomeCollectionLoad.js";

export default function HomeCollectionDatePicker({ patientId, ...props }) {
  return (
    <LoadDatePicker
      {...props}
      noun="home collection"
      heading="Home collections booked"
      loadQuery={(range) => homeCollectionLoadQuery({ ...range, patientId })}
    />
  );
}
