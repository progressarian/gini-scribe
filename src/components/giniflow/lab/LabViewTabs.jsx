import { useEffect, useRef } from "react";
import InfoTip from "../../ui/InfoTip";
import Ico from "../Ico";
import { LoadingCount } from "../LoadingRows";
import { VIEW_ICONS, VIEW_INFO } from "./labDisplay";

export default function LabViewTabs({ tabs, view, onView, label = "Lab work", panelId }) {
  const selected = useRef(null);
  const current = tabs.find((tab) => tab.key === view);
  const badges = `${current?.loading ? "" : (current?.count ?? "")}/${current?.critical ?? ""}`;
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [view, badges]);
  return (
    <div className="lab-tabs-row">
      <div className="st-tabs lab-tabs" role="tablist" aria-label={label}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            ref={view === tab.key ? selected : null}
            type="button"
            role="tab"
            aria-selected={view === tab.key}
            aria-controls={panelId}
            className={`st-tab${view === tab.key ? " on" : ""}`}
            onClick={() => onView(tab.key)}
          >
            <Ico as={tab.icon ?? VIEW_ICONS[tab.key]} size={15} />
            {tab.label}
            {"count" in tab && (
              <span className="st-tab-n">
                {tab.loading ? <LoadingCount /> : (tab.count ?? "–")}
              </span>
            )}
            {tab.critical ? (
              <span className="st-tab-n arv-tab-crit">{tab.critical} critical</span>
            ) : null}
          </button>
        ))}
      </div>
      {VIEW_INFO[view] ? (
        <InfoTip label={current?.label ?? "this tab"}>{VIEW_INFO[view]}</InfoTip>
      ) : null}
    </div>
  );
}
