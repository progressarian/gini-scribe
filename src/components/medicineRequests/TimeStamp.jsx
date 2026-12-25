import { fullTime, timeAgo } from "./requestText";

export default function TimeStamp({ at, prefix = "" }) {
  if (!at) return null;
  return (
    <time className="mreq-time" dateTime={at} title={fullTime(at)}>
      {prefix} {timeAgo(at)}
    </time>
  );
}
