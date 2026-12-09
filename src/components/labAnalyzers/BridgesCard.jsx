import { useState } from "react";
import { KeyRound, Pencil, Power, PowerOff, ShieldOff } from "lucide-react";
import FormField from "../ui/FormField";
import ConfirmModal from "../ui/ConfirmModal";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import {
  useCreateBridge,
  useIssueBridgeKey,
  useRevokeBridgeKey,
  useSetBridgeActive,
  useUpdateBridge,
} from "../../queries/hooks/useLabAnalyzers";
import { dateTime, plural, seenText } from "./display";
import "./labAnalyzers.css";

const EMPTY = { name: "", location: "" };

const problemsOf = (draft) =>
  draft.name.trim().length < 2 ? { name: "Enter a name, e.g. Lab PC 1" } : {};

const bodyOf = (draft) => ({ name: draft.name.trim(), location: draft.location.trim() || null });

function BridgeFields({ draft, setDraft, problems }) {
  return (
    <div className="bill-form lan-form">
      <FormField label="Bridge name" required error={problems.name}>
        <input
          className="jb-assign"
          maxLength={80}
          placeholder="e.g. Lab PC 1"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </FormField>
      <FormField label="Where it is">
        <input
          className="jb-assign"
          maxLength={120}
          placeholder="e.g. Biochemistry, 1st floor"
          value={draft.location}
          onChange={(e) => setDraft({ ...draft, location: e.target.value })}
        />
      </FormField>
    </div>
  );
}

function AddBridge() {
  const [draft, setDraft] = useState(EMPTY);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const create = useCreateBridge();
  const problems = touched ? problemsOf(draft) : {};
  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(problemsOf(draft)).length) return;
    setError("");
    try {
      const created = await create.mutateAsync(bodyOf(draft));
      toast(`Added ${created.name}. Issue its key next`, "success");
      setDraft(EMPTY);
      setTouched(false);
    } catch (err) {
      setError(errorOf(err, "Could not add the bridge"));
    }
  };
  return (
    <form aria-label="Add bridge" onSubmit={submit} noValidate>
      <BridgeFields draft={draft} setDraft={setDraft} problems={problems} />
      {error ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bill-dialog__actions">
        <button type="submit" className="flow-btn flow-btn-primary" disabled={create.isPending}>
          {create.isPending ? "Adding…" : "+ Add bridge"}
        </button>
      </div>
    </form>
  );
}

function statusOf(bridge) {
  if (!bridge.isActive) return { label: "Off", tone: "off" };
  if (!bridge.lastHeartbeatAt) return { label: "Never connected", tone: "off" };
  return bridge.online ? { label: "Online", tone: "on" } : { label: "Offline", tone: "off" };
}

function keyText(bridge) {
  if (bridge.hasLiveKey) return `Issued ${dateTime(bridge.keyIssuedAt)}`;
  if (bridge.keyRevokedAt) return `Revoked ${dateTime(bridge.keyRevokedAt)}`;
  return "No key yet";
}

function BridgeRow({ bridge, onAction }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const update = useUpdateBridge();
  const status = statusOf(bridge);

  if (draft) {
    const problems = problemsOf(draft);
    const save = async () => {
      if (Object.keys(problems).length) return;
      setError("");
      try {
        await update.mutateAsync({
          id: bridge.id,
          ...bodyOf(draft),
          expectedUpdatedAt: bridge.updatedAt,
        });
        toast(`Saved ${draft.name.trim()}`, "success");
        setDraft(null);
      } catch (err) {
        setError(errorOf(err, "Could not save the bridge"));
      }
    };
    return (
      <tr>
        <td colSpan={5}>
          <BridgeFields draft={draft} setDraft={setDraft} problems={problems} />
          {error ? (
            <p className="bill-dialog__error" role="alert">
              {error}
            </p>
          ) : null}
        </td>
        <td className="bill-items__actions">
          <button
            type="button"
            className="flow-btn flow-btn-primary flow-btn-mini"
            disabled={update.isPending || Object.keys(problems).length > 0}
            onClick={save}
          >
            Save
          </button>
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => setDraft(null)}
          >
            Cancel
          </button>
        </td>
      </tr>
    );
  }

  const configBehind =
    bridge.isActive &&
    bridge.runningConfigVersion !== null &&
    bridge.runningConfigVersion !== bridge.configVersion;

  return (
    <tr className={bridge.isActive ? "" : "fset__row--off"}>
      <td data-label="Bridge">
        <strong>{bridge.name}</strong>
        {bridge.location ? <div className="flow-muted">{bridge.location}</div> : null}
      </td>
      <td data-label="Status">
        <span className={`bill-status disc-status--${status.tone}`}>{status.label}</span>
        <div className="flow-muted">Last seen: {seenText(bridge.lastHeartbeatAt)}</div>
      </td>
      <td data-label="Software">
        {bridge.version ? `v${bridge.version}` : "—"}
        {configBehind ? <div className="flow-muted">Picking up the latest settings…</div> : null}
        {bridge.outbox?.dead ? (
          <div className="lan-warn">{plural(bridge.outbox.dead, "result")} could not be sent</div>
        ) : null}
      </td>
      <td data-label="Analyzers">{bridge.analyzerCount}</td>
      <td data-label="Key">{keyText(bridge)}</td>
      <td data-label="" className="bill-items__actions">
        <button
          type="button"
          className="bill-icon-btn"
          aria-label={`Edit ${bridge.name}`}
          title="Edit"
          onClick={() => setDraft({ name: bridge.name, location: bridge.location || "" })}
        >
          <Pencil size={15} aria-hidden="true" />
        </button>
        {bridge.isActive ? (
          <button
            type="button"
            className="bill-icon-btn"
            aria-label={`${bridge.hasLiveKey ? "Replace" : "Issue"} the key for ${bridge.name}`}
            title={bridge.hasLiveKey ? "Replace key" : "Issue key"}
            onClick={() => onAction("key", bridge)}
          >
            <KeyRound size={15} aria-hidden="true" />
          </button>
        ) : null}
        {bridge.hasLiveKey ? (
          <button
            type="button"
            className="bill-icon-btn"
            aria-label={`Revoke the key for ${bridge.name}`}
            title="Revoke key"
            onClick={() => onAction("revoke", bridge)}
          >
            <ShieldOff size={15} aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className="bill-icon-btn"
          aria-label={`${bridge.isActive ? "Turn off" : "Turn on"} ${bridge.name}`}
          title={bridge.isActive ? "Turn off" : "Turn on"}
          onClick={() => onAction("active", bridge)}
        >
          {bridge.isActive ? (
            <PowerOff size={15} aria-hidden="true" />
          ) : (
            <Power size={15} aria-hidden="true" />
          )}
        </button>
      </td>
    </tr>
  );
}

const CONFIRM = {
  key: (bridge) => ({
    title: bridge.hasLiveKey
      ? `Replace the key for ${bridge.name}?`
      : `Issue a key for ${bridge.name}?`,
    message: bridge.hasLiveKey
      ? "The current key stops working at once. The bridge stays offline until the new key is entered on the lab PC."
      : "The key is shown once. Copy it into the bridge's settings on the lab PC.",
    confirmLabel: bridge.hasLiveKey ? "Replace key" : "Issue key",
    variant: bridge.hasLiveKey ? "danger" : "primary",
  }),
  revoke: (bridge) => ({
    title: `Revoke the key for ${bridge.name}?`,
    message:
      "The bridge stops sending results and answering analyzer queries at once. Results it has stored stay on the lab PC until a new key is issued.",
    confirmLabel: "Revoke key",
    variant: "danger",
  }),
  active: (bridge) => ({
    title: `Turn off ${bridge.name}?`,
    message:
      "Its key is revoked and it stops talking to Scribe. Move or turn off its analyzers first.",
    confirmLabel: "Turn off",
    variant: "danger",
  }),
};

function KeyShownOnce({ issued, onClose }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(issued.key);
    setCopied(true);
  };
  return (
    <ConfirmModal
      open
      title={`Key for ${issued.bridge.name}`}
      variant="primary"
      confirmLabel="Done"
      cancelLabel="Close"
      onConfirm={onClose}
      onCancel={onClose}
      message={
        <div className="lan-key">
          <p>
            Copy this key into the bridge settings on the lab PC now.{" "}
            <strong>It will not be shown again.</strong>
          </p>
          <code className="lan-key__value" aria-label="Bridge key">
            {issued.key}
          </code>
          <button type="button" className="flow-btn flow-btn-ghost flow-btn-mini" onClick={copy}>
            {copied ? "Copied" : "Copy key"}
          </button>
        </div>
      }
    />
  );
}

export default function BridgesCard({ bridges }) {
  const [confirming, setConfirming] = useState(null);
  const [issued, setIssued] = useState(null);
  const [error, setError] = useState("");
  const issue = useIssueBridgeKey();
  const revoke = useRevokeBridgeKey();
  const setActive = useSetBridgeActive();
  const busy = issue.isPending || revoke.isPending || setActive.isPending;

  const run = async ({ kind, bridge }) => {
    setError("");
    try {
      if (kind === "key") setIssued(await issue.mutateAsync({ id: bridge.id }));
      if (kind === "revoke") {
        await revoke.mutateAsync({ id: bridge.id });
        toast(`Key for ${bridge.name} revoked`, "success");
      }
      if (kind === "active") {
        await setActive.mutateAsync({
          id: bridge.id,
          isActive: !bridge.isActive,
          expectedUpdatedAt: bridge.updatedAt,
        });
        toast(`${bridge.name} turned ${bridge.isActive ? "off" : "on"}`, "success");
      }
      setConfirming(null);
    } catch (err) {
      setError(errorOf(err, "Could not change the bridge"));
    }
  };

  const onAction = (kind, bridge) =>
    kind === "active" && !bridge.isActive ? run({ kind, bridge }) : setConfirming({ kind, bridge });

  return (
    <section className="flow-card bill-stack" aria-label="Bridges">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Bridges</h2>
        <span className="fset__count">{bridges.filter((b) => b.isActive).length}</span>
      </div>
      <div className="fset__cardsub">
        A bridge is the program on the lab PC that the analyzers are cabled to. It reads its
        analyzer list from here, so changes below reach it within two minutes.
      </div>
      {bridges.length ? (
        <div className="fset__scroll">
          <table className="flow-table" aria-label="Bridges">
            <thead>
              <tr>
                <th>Bridge</th>
                <th>Status</th>
                <th>Software</th>
                <th>Analyzers</th>
                <th>Key</th>
                <th className="bill-items__actions-head">Actions</th>
              </tr>
            </thead>
            <tbody>
              {bridges.map((bridge) => (
                <BridgeRow key={bridge.id} bridge={bridge} onAction={onAction} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="fset__cardsub">
          No bridges yet. Add the lab PC below, then issue its key.
        </div>
      )}
      {error && !confirming ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="fset__add">
        <div className="fset__addtitle">Add bridge</div>
        <AddBridge />
      </div>
      {confirming ? (
        <ConfirmModal
          open
          {...CONFIRM[confirming.kind](confirming.bridge)}
          busy={busy}
          error={error || null}
          onConfirm={() => run(confirming)}
          onCancel={() => {
            setConfirming(null);
            setError("");
          }}
        />
      ) : null}
      {issued ? <KeyShownOnce issued={issued} onClose={() => setIssued(null)} /> : null}
    </section>
  );
}
