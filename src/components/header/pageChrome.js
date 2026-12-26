import { createContext, useCallback, useContext, useId, useLayoutEffect, useState } from "react";

export const PageChromeContext = createContext(null);

export function usePageHeaderOwner() {
  const [owners, setOwners] = useState([]);
  const claim = useCallback((id) => {
    setOwners((current) => [...current, id]);
    return () => setOwners((current) => current.filter((owner) => owner !== id));
  }, []);
  return { owner: owners[0] ?? null, claim };
}

export function usePageChrome() {
  const id = useId();
  const chrome = useContext(PageChromeContext);
  const claim = chrome?.claim;
  useLayoutEffect(() => claim?.(id), [claim, id]);
  return chrome?.owner === id ? chrome : null;
}
