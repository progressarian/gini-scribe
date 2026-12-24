import { ListOrdered, Plus, SearchX } from "lucide-react";
import Ico from "../giniflow/Ico";
import LabSection, { LabEmpty } from "../giniflow/lab/LabSection";
import InfoTip from "../ui/InfoTip";
import OrderRow from "./OrderRow";
import { FALLBACK_CATEGORY, matchesSearch, nextKey, swap } from "./orderDraft";

export default function CategoriesSection({ draft, setDraft, errors, editor, term, onClear }) {
  const update = (key, patch) =>
    setDraft((d) => ({
      ...d,
      categories: d.categories.map((c) => (c.key === key ? { ...c, ...patch } : c)),
    }));
  const move = (from, to) => setDraft((d) => ({ ...d, categories: swap(d.categories, from, to) }));
  const remove = (category) =>
    setDraft((d) => ({
      categories: d.categories.filter((c) => c.key !== category.key),
      classes: d.classes.filter((c) => c.category !== category.id),
      pins: d.pins.map((p) =>
        p.category === category.id ? { ...p, category: FALLBACK_CATEGORY } : p,
      ),
    }));
  const add = () => {
    const key = nextKey();
    onClear();
    editor.open(key);
    setDraft((d) => ({
      ...d,
      categories: [...d.categories, { key, id: "", label: "", keywords: "" }],
    }));
  };
  const noteFor = (category) => {
    if (category.id === FALLBACK_CATEGORY)
      return "Catches every medicine no other category matched";
    const classes = draft.classes.filter((c) => c.category === category.id).length;
    if (!classes) return "";
    return `Matched through its ${classes} drug ${classes === 1 ? "class" : "classes"}`;
  };

  const rows = draft.categories
    .map((category, index) => ({ category, index }))
    .filter(({ category: c }) => matchesSearch(c, term) || errors[c.key] || editor.isOpen(c.key));

  return (
    <LabSection
      icon={ListOrdered}
      tone="received"
      title="Category order"
      count={draft.categories.length}
      action={
        <>
          <InfoTip label="how categories are matched">
            Medicines are listed category by category, top to bottom. A medicine joins the first
            category whose keyword appears in its brand name, composition or drug class. Medicines
            that match no keyword go to “Other”.
          </InfoTip>
          <button type="button" className="lab-stage__action mord__add" onClick={add}>
            <Ico as={Plus} size={13} />
            Add category
          </button>
        </>
      }
    >
      {rows.length === 0 ? (
        <LabEmpty
          icon={SearchX}
          title="No category matches that search"
          action={{ label: "Clear search", onClick: onClear }}
        />
      ) : (
        <ol className="pt-list">
          {rows.map(({ category: c, index }) => (
            <OrderRow
              key={c.key}
              row={c}
              position={index + 1}
              kind="category"
              editing={editor.isOpen(c.key) || !!errors[c.key]}
              error={errors[c.key]}
              moveLocked={!!term}
              canUp={index > 0}
              canDown={index < draft.categories.length - 1}
              onMove={(way) => move(index, way === "up" ? index - 1 : index + 1)}
              onToggleEdit={() => editor.toggle(c.key)}
              onChange={(patch) => {
                editor.open(c.key);
                update(c.key, patch);
              }}
              onRemove={c.id === FALLBACK_CATEGORY ? null : () => remove(c)}
              keywordsNote={noteFor(c)}
              keywordsLocked={c.id === FALLBACK_CATEGORY}
            />
          ))}
        </ol>
      )}
    </LabSection>
  );
}
