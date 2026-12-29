import LoadingRows from "./giniflow/LoadingRows";
import "./RouteFallback.css";

export default function RouteFallback({ label = "Loading the page…" }) {
  return <LoadingRows label={label} type="page" rows={8} page className="route-fallback" />;
}
