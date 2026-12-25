import Ico from "../giniflow/Ico";

export default function StatusTag({ state }) {
  return (
    <span className="mreq-tag" data-tone={state.tone}>
      {state.icon ? <Ico as={state.icon} size={12} /> : null}
      {state.label}
    </span>
  );
}
