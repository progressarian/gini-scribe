import LoadingRows from "./giniflow/LoadingRows";
import "./RouteFallback.css";

export default function RouteFallback({ label = "Loading the page…" }) {
  return <LoadingRows label={label} type="cards" rows={4} className="route-fallback" />;
}
