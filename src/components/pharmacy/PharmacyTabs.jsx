import { useRef } from "react";
import Ico from "../giniflow/Ico";

const STEP = { ArrowRight: 1, ArrowLeft: -1 };

export default function PharmacyTabs({ tabs, value, onChange, label, idPrefix, children }) {
  const refs = useRef({});

  const select = (key) => {
    onChange(key);
    refs.current[key]?.focus();
  };

  const onKeyDown = (e) => {
    if (!STEP[e.key]) return;
    const at = tabs.findIndex((tab) => tab.key === value);
    select(tabs[(at + STEP[e.key] + tabs.length) % tabs.length].key);
  };

  return (
    <>
      <div className="bst-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            ref={(el) => {
              refs.current[tab.key] = el;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${tab.key}`}
            aria-selected={value === tab.key}
            aria-controls={`${idPrefix}-panel-${tab.key}`}
            tabIndex={value === tab.key ? 0 : -1}
            className={`bst-tab${value === tab.key ? " on" : ""}`}
            onClick={() => select(tab.key)}
          >
            <Ico as={tab.icon} size={15} />
            {tab.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${idPrefix}-panel-${value}`}
        aria-labelledby={`${idPrefix}-tab-${value}`}
      >
        {children}
      </div>
    </>
  );
}
