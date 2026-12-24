import { FlaskConical, Layers, Plus, SearchX } from "lucide-react";
import Ico from "../giniflow/Ico";
import LabSection, { LabEmpty, LabGroup } from "../giniflow/lab/LabSection";
import InfoTip from "../ui/InfoTip";
import CategorySelect from "./CategorySelect";
import OrderRow from "./OrderRow";
import { matchesSearch, nextKey, swap } from "./orderDraft";

export default function ClassesSection({ draft, setDraft, errors, editor, term, onClear }) {
  const savedCategories = draft.categories.filter((c) => c.id);
  const update = (key, patch) =>
    setDraft((d) => ({
      ...d,
      classes: d.classes.map((c) => (c.key === key ? { ...c, ...patch } : c)),
    }));
  const moveWithin = (key, direction) =>
    setDraft((d) => {
      const from = d.classes.findIndex((c) => c.key === key);
      const category = d.classes[from].category;
      const step = direction === "up" ? -1 : 1;
      let to = from + step;
      while (to >= 0 && to < d.classes.length && d.classes[to].category !== category) to += step;
      if (to < 0 || to >= d.classes.length) return d;
      return { ...d, classes: swap(d.classes, from, to) };
    });
  const remove = (key) =>
    setDraft((d) => ({ ...d, classes: d.classes.filter((c) => c.key !== key) }));
  const add = () => {
    const key = nextKey();
    onClear();
    editor.open(key);
    setDraft((d) => ({
      ...d,
      classes: [
        ...d.classes,
        { key, id: "", category: savedCategories[0].id, label: "", keywords: "" },
      ],
    }));
  };

  const groups = savedCategories
    .map((category) => {
      const classes = draft.classes.filter((c) => c.category === category.id);
      const rows = classes
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => matchesSearch(row, term) || errors[row.key] || editor.isOpen(row.key));
      return { category, total: classes.length, rows };
    })
    .filter((g) => g.rows.length);

  return (
    <LabSection
      icon={Layers}
      tone="received"
      title="Drug classes inside a category"
      count={draft.classes.length}
      action={
        <>
          <InfoTip label="how class order works">
            Within a category, medicines follow this class order. For example, in Diabetes: insulin,
            then metformin, then SGLT2. Medicines with no matching class come after the listed
            classes, A–Z.
          </InfoTip>
          {savedCategories.length > 0 && (
            <button type="button" className="lab-stage__action mord__add" onClick={add}>
              <Ico as={Plus} size={13} />
              Add drug class
            </button>
          )}
        </>
      }
    >
      {groups.length === 0 &&
        (term ? (
          <LabEmpty
            icon={SearchX}
            title="No drug class matches that search"
            action={{ label: "Clear search", onClick: onClear }}
          />
        ) : (
          <LabEmpty icon={Layers} title="No drug classes yet">
            Add one to order medicines inside a category.
          </LabEmpty>
        ))}
      {groups.map(({ category, total, rows }) => (
        <LabGroup key={category.key} icon={FlaskConical} title={category.label} count={total}>
          {rows.map(({ row: c, index }) => (
            <OrderRow
              key={c.key}
              row={c}
              position={index + 1}
              kind="drug class"
              editing={editor.isOpen(c.key) || !!errors[c.key]}
              error={errors[c.key]}
              moveLocked={!!term}
              canUp={index > 0}
              canDown={index < total - 1}
              onMove={(way) => moveWithin(c.key, way)}
              onToggleEdit={() => editor.toggle(c.key)}
              onChange={(patch) => {
                editor.open(c.key);
                update(c.key, patch);
              }}
              onRemove={() => remove(c.key)}
            >
              <div className="mord__field">
                <label className="rxf__label" id={`${c.key}-cat-label`} htmlFor={`${c.key}-cat`}>
                  Category
                </label>
                <CategorySelect
                  id={`${c.key}-cat`}
                  value={c.category}
                  categories={savedCategories}
                  onChange={(next) => {
                    editor.open(c.key);
                    update(c.key, { category: next });
                  }}
                />
              </div>
            </OrderRow>
          ))}
        </LabGroup>
      ))}
    </LabSection>
  );
}
