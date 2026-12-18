import { Stethoscope } from "lucide-react";
import Ico from "./Ico";

const SHAPES = {
  abi: (
    <>
      <path d="M8 2v19.5h11.5c0-2.6-1.6-3.8-4-4.2-1-.2-1.5-.8-1.5-1.8V2" />
      <rect x="5.5" y="6" width="11" height="5" rx="1.2" fill="currentColor" />
    </>
  ),
  vpt: (
    <>
      <path d="M12 2.5c-2.6 0-4.2 1.9-4.2 4.6 0 2.4 1.4 3.8 1.4 6.4 0 1.5-.4 2.6-.4 4.2 0 2.2 1.3 3.8 3.2 3.8s3.2-1.6 3.2-3.8c0-1.6-.4-2.7-.4-4.2 0-2.6 1.4-4 1.4-6.4 0-2.7-1.6-4.6-4.2-4.6Z" />
      <path d="M4.5 10.5c-1.3 2.6-1.3 5.4 0 8M19.5 10.5c1.3 2.6 1.3 5.4 0 8" />
    </>
  ),
  fundus: (
    <>
      <path d="M2 7V4.5A2.5 2.5 0 0 1 4.5 2H7M17 2h2.5A2.5 2.5 0 0 1 22 4.5V7M22 17v2.5a2.5 2.5 0 0 1-2.5 2.5H17M7 22H4.5A2.5 2.5 0 0 1 2 19.5V17" />
      <path d="M4 12c1.8-3.3 4.6-5 8-5s6.2 1.7 8 5c-1.8 3.3-4.6 5-8 5s-6.2-1.7-8-5Z" />
      <circle cx="12" cy="12" r="1.8" fill="currentColor" />
    </>
  ),
  tmt: (
    <>
      <path d="M2 21h16l2.5-15H17" />
      <circle cx="11.5" cy="4" r="1.8" />
      <path d="M6 10.5 8.5 8l3 .5 1.5 2.5 2.5.5" />
      <path d="m11 8.5-1.5 4.5 3 1.8-.5 3.2M9.5 13 8 16H5" />
    </>
  ),
  ecg: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="2.5" />
      <path d="M5 12.5h3l1.8-4.5 3.4 8 1.8-3.5h4" />
    </>
  ),
  echo: (
    <>
      <path d="M12 21.5 4 13.6a5.2 5.2 0 0 1 7.4-7.4l.6.6.6-.6a5.2 5.2 0 0 1 7.4 7.4Z" />
      <path d="M8.5 12.6a5 5 0 0 1 7 0M10.4 15.2a2.3 2.3 0 0 1 3.2 0" />
    </>
  ),
  x_ray: (
    <>
      <rect x="3" y="2" width="18" height="20" rx="2.5" />
      <path d="M12 5.5v13" />
      <path d="M12 8c-2.5-.8-4.5 0-5.5 2M12 8c2.5-.8 4.5 0 5.5 2M12 11.5c-2.5-.8-4.5 0-5.5 2M12 11.5c2.5-.8 4.5 0 5.5 2M12 15c-2-.6-3.8 0-4.8 1.6M12 15c2-.6 3.8 0 4.8 1.6" />
    </>
  ),
};

export default function MachineIcon({ id, size = 15 }) {
  if (!SHAPES[id]) return <Ico as={Stethoscope} size={size} />;
  return (
    <svg
      className="lu-ico"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {SHAPES[id]}
    </svg>
  );
}
