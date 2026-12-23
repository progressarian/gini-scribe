import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import useSortableRows from "../../hooks/useSortableRows";
import "./SortableList.css";

const moved = (list, from, to) => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

export default function SortableList({ items, idOf, labelOf, onChange, renderItem }) {
  const move = (from, to) => onChange(moved(items, from, to));
  const sortable = useSortableRows(
    items.map(idOf),
    (_id, _toId, from, to) => move(from, to),
    items.length > 1,
  );

  return (
    <ol className="sortl">
      {items.map((item, index) => {
        const id = idOf(item);
        const label = labelOf(item, index);
        const { pressed, lifted, style } = sortable.rowState(index);
        return (
          <li
            key={id}
            ref={sortable.rowRef(id)}
            className={`sortl__row${sortable.sorting ? " is-sorting" : ""}${
              pressed || lifted ? " is-held" : ""
            }${lifted ? " is-lifted" : ""}`}
            style={style}
            onPointerDown={sortable.onPointerDown(id)}
          >
            <span className="sortl__grip" title="Drag to reorder" aria-hidden="true">
              <GripVertical size={15} />
            </span>
            <div className="sortl__content">{renderItem(item, index)}</div>
            <button
              type="button"
              className="sortl__move"
              aria-label={`Move ${label} up`}
              disabled={index === 0}
              onClick={() => move(index, index - 1)}
            >
              <ArrowUp size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="sortl__move"
              aria-label={`Move ${label} down`}
              disabled={index === items.length - 1}
              onClick={() => move(index, index + 1)}
            >
              <ArrowDown size={14} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
