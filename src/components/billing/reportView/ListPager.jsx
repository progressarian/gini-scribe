import { ChevronLeft, ChevronRight } from "lucide-react";
import Ico from "../../giniflow/Ico";

export default function ListPager({ data, total, unit, label, onPage }) {
  const first = data.rows.length ? (data.page - 1) * data.page_size + 1 : 0;
  const last = data.rows.length ? first + data.rows.length - 1 : 0;
  return (
    <nav className="blist-pager" aria-label={label}>
      <span>
        Page {data.page} of {data.pages} · {unit} {first}–{last} of {total}
      </span>
      <button
        type="button"
        className="station-bar-btn"
        disabled={data.page <= 1}
        onClick={() => onPage(data.page - 1)}
      >
        <Ico as={ChevronLeft} /> Previous
      </button>
      <button
        type="button"
        className="station-bar-btn"
        disabled={data.page >= data.pages}
        onClick={() => onPage(data.page + 1)}
      >
        Next <Ico as={ChevronRight} />
      </button>
    </nav>
  );
}
