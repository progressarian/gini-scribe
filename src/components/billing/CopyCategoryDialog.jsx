import { useId, useState } from "react";
import { Info } from "lucide-react";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import { useCopyBillingCategory } from "../../queries/hooks/useBillingMaster";
import Dropdown from "../ui/Dropdown.jsx";
import InfoTip from "../ui/InfoTip.jsx";
import BillDialogLayer from "./BillDialogLayer";
import CopySubCategories from "./CopySubCategories";
import { CODE_MAX, LABEL_MAX, plannedCopy, sameText } from "./copyCategoryDraft";
import { categoryCodeTyped, requestErrorOf } from "./format";
import useDialog from "./useDialog";

export default function CopyCategoryDialog({ category, tree, onCopied, onClose }) {
  const copy = useCopyBillingCategory();
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const canSetCap = hasCapability(role, CAPABILITIES.ADMIN);
  const activeSubs = (category.sub_categories ?? []).filter((sub) => sub.is_active);
  const parents = tree
    .filter((top) => top.is_active)
    .map((top) => ({ value: top.code, label: top.label }));
  const [draft, setDraft] = useState({
    label: "",
    code: null,
    subCodes: {},
    subNames: {},
    removed: [],
    withSubs: activeSubs.length > 0,
    parent_code: parents.some((p) => p.value === category.parent_code) ? category.parent_code : "",
  });
  const [error, setError] = useState("");
  const close = () => {
    if (!copy.isPending) onClose();
  };
  const ref = useDialog(true, close);
  const id = useId();

  const isSub = Boolean(category.parent_code);
  const parentAtStart = parents.some((p) => p.value === category.parent_code);
  const name = category.display_label || category.label;
  const { code, subs } = plannedCopy(category, activeSubs, tree, draft);
  const parentLabel = parents.find((p) => p.value === draft.parent_code)?.label;
  const siblings = isSub
    ? (tree.find((top) => top.code === draft.parent_code)?.sub_categories ?? [])
    : tree;
  const sameName = siblings.find((s) => sameText(s.label, draft.label));
  const nameError = sameName
    ? `${isSub ? `${parentLabel} already has a sub-category` : "There is already a category"} called "${sameName.label}"${sameName.is_active ? "" : " (retired)"}. Enter a different name.`
    : "";
  const movesParent = isSub && draft.parent_code && draft.parent_code !== category.parent_code;
  const losesCap =
    !canSetCap && [category, ...subs.map((sub) => sub.source)].some((c) => c.daily_cap !== null);
  const ready =
    code &&
    draft.label.trim() &&
    !nameError &&
    (!isSub || draft.parent_code) &&
    subs.every((sub) => sub.code && !sub.problem);

  const toggleSubs = (withSubs) => setDraft({ ...draft, withSubs, removed: [] });
  const removeSub = (subCode) => {
    const removed = [...draft.removed, subCode];
    const last = removed.length === activeSubs.length;
    setDraft({ ...draft, withSubs: !last, removed: last ? [] : removed });
  };
  const setSub = (key, subCode, value) =>
    setDraft({ ...draft, [key]: { ...draft[key], [subCode]: value } });

  const submit = async (e) => {
    e.preventDefault();
    if (copy.isPending || !ready) return;
    setError("");
    const codes = [code, ...subs.map((sub) => sub.code)];
    if (new Set(codes).size !== codes.length) {
      setError("Two of the new codes are the same. Give each one its own code.");
      return;
    }
    try {
      const created = await copy.mutateAsync({
        from: category.code,
        code,
        label: draft.label.trim(),
        ...(isSub ? { parent_code: draft.parent_code } : {}),
        sub_categories: subs.map((sub) => ({
          from_code: sub.source.code,
          code: sub.code,
          label: sub.name.trim(),
        })),
      });
      onCopied(created, category);
    } catch (err) {
      setError(requestErrorOf(err, "Could not copy the category"));
    }
  };

  return (
    <BillDialogLayer>
      <div className="flow-dialog-backdrop" onClick={close} role="presentation">
        <form
          ref={ref}
          className="flow-card bill-dialog bill-copy-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          onClick={(e) => e.stopPropagation()}
          onSubmit={submit}
        >
          <div className="info-tip-row">
            <h2 id={`${id}-title`} className="bill-dialog__title">
              Copy {name}
            </h2>
            <InfoTip label="copying a category">
              Patients, bills and appointments stay with {name}. A discount limited to {name} does
              not apply to the copy until you add the copy to that discount.
            </InfoTip>
          </div>
          <div className="bill-copy-dialog__body">
            <p className="fset__cardsub">
              Same settings, prices and rules under a new name. {name} does not change.
            </p>
            <div className="fset__field">
              <label htmlFor={`${id}-label`}>New name</label>
              <input
                id={`${id}-label`}
                className="jb-assign"
                required
                maxLength={LABEL_MAX}
                placeholder={`e.g. ${category.label} 2`}
                value={draft.label}
                aria-invalid={Boolean(nameError)}
                aria-describedby={nameError ? `${id}-label-error` : undefined}
                onChange={(e) => setDraft({ ...draft, label: e.target.value })}
              />
              {nameError ? (
                <p id={`${id}-label-error`} className="bill-dialog__error" role="alert">
                  {nameError}
                </p>
              ) : draft.label.trim() ? (
                <small>Code: {code}</small>
              ) : null}
            </div>
            {activeSubs.length ? (
              <CopySubCategories
                total={activeSubs.length}
                subs={subs}
                removed={draft.removed.length}
                showCodes={Boolean(draft.label.trim())}
                onToggle={toggleSubs}
                onRename={(subCode, value) => setSub("subNames", subCode, value)}
                onRemove={removeSub}
              />
            ) : null}
            <p className="bill-copy-note">
              <Info size={16} aria-hidden="true" />
              <span>
                “Who belongs” rules are copied switched off. Patients stay in {name} until you
                activate them on the copy.
              </span>
            </p>
            <details className="bill-copy-more" open={isSub && !parentAtStart}>
              <summary>{isSub ? "Change the category or code" : "Change the codes"}</summary>
              <p className="fset__hint">
                Codes are made from the names. They can't be changed after the copy is created.
              </p>
              <div className="bill-form">
                {isSub ? (
                  <div className="fset__field">
                    <label id={`${id}-parent-label`} htmlFor={`${id}-parent`}>
                      Copy into
                    </label>
                    <Dropdown
                      id={`${id}-parent`}
                      value={draft.parent_code}
                      options={parents}
                      placeholder="Choose a category"
                      onChange={(parent_code) => setDraft({ ...draft, parent_code })}
                    />
                  </div>
                ) : null}
                <div className="fset__field">
                  <label htmlFor={`${id}-code`}>New code</label>
                  <input
                    id={`${id}-code`}
                    className="jb-assign"
                    maxLength={CODE_MAX}
                    value={code}
                    onChange={(e) =>
                      setDraft({ ...draft, code: categoryCodeTyped(e.target.value) })
                    }
                  />
                </div>
                {subs.map((sub) => (
                  <div key={sub.source.code} className="fset__field">
                    <label htmlFor={`${id}-sub-${sub.source.code}`}>Code for {sub.name}</label>
                    <input
                      id={`${id}-sub-${sub.source.code}`}
                      className="jb-assign"
                      maxLength={CODE_MAX}
                      value={sub.code}
                      onChange={(e) =>
                        setSub("subCodes", sub.source.code, categoryCodeTyped(e.target.value))
                      }
                    />
                  </div>
                ))}
              </div>
              {movesParent ? (
                <p className="fset__hint">
                  Prices and rules that {category.label} takes from its current parent are not
                  copied. The copy uses those of {parentLabel}.
                </p>
              ) : null}
            </details>
            {losesCap ? (
              <p className="fset__hint">
                The patients-per-day limit is not copied, because only an admin can set it.
              </p>
            ) : null}
            {error ? (
              <p className="bill-dialog__error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <div className="bill-dialog__actions">
            <button
              type="button"
              className="flow-btn flow-btn-ghost"
              disabled={copy.isPending}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flow-btn flow-btn-primary"
              disabled={!ready || copy.isPending}
            >
              {copy.isPending ? "Copying…" : "Create copy"}
            </button>
          </div>
        </form>
      </div>
    </BillDialogLayer>
  );
}
