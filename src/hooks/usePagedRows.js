import { useCallback, useEffect, useState } from "react";

export default function usePagedRows(rows, { perPage, seconds, auto }) {
  const [wanted, setWanted] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const page = Math.min(wanted, pages - 1);

  const go = useCallback((step) => setWanted((page + step + pages) % pages), [page, pages]);

  useEffect(() => {
    if (!auto || pages < 2) return undefined;
    const timer = setTimeout(() => go(1), seconds * 1000);
    return () => clearTimeout(timer);
  }, [auto, pages, seconds, go]);

  const start = page * perPage;
  return { shown: rows.slice(start, start + perPage), page, pages, start, go };
}
