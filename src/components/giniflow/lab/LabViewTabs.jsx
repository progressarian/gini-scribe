import { useEffect, useRef } from "react";
import Ico from "../Ico";
import { VIEW_ICONS } from "./labDisplay";

export default function LabViewTabs({ tabs, view, onView }) {
  const selected = useRef(null);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [view]);
  return (
    <div className="st-tabs lab-tabs" role="tablist" aria-label="Lab work">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          ref={view === tab.key ? selected : null}
          type="button"
          role="tab"
          aria-selected={view === tab.key}
          className={`st-tab${view === tab.key ? " on" : ""}`}
          onClick={() => onView(tab.key)}
        >
          <Ico as={VIEW_ICONS[tab.key]} size={15} />
          {tab.label}
          {"count" in tab && <span className="st-tab-n">{tab.count ?? "…"}</span>}
          {tab.critical ? (
            <span className="st-tab-n arv-tab-crit">{tab.critical} critical</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
