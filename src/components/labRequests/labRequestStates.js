import { CircleCheck, CircleX, Clock, Layers } from "lucide-react";

export const LAB_REQUEST_STATES = [
  { key: "pending", label: "Pending", sub: "waiting for you", icon: Clock, tone: "results" },
  { key: "approved", label: "Approved", sub: "accepted", icon: CircleCheck, tone: "reported" },
  { key: "rejected", label: "Rejected", sub: "turned down", icon: CircleX, tone: "rejected" },
  { key: "all", label: "All", sub: "every request", icon: Layers, tone: "all" },
];

export const stateOf = (key) => LAB_REQUEST_STATES.find((state) => state.key === key);
