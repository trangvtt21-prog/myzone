import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

/** Calls `open` with the value of ?name=… (from search or a quick-add link), then removes it from the address. */
export function useOpenParam(name: string, open: (value: string) => void) {
  const [params, setParams] = useSearchParams();
  const value = params.get(name);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (value === null) return;
    latest.current(value);
    setParams((p) => { const n = new URLSearchParams(p); n.delete(name); return n; }, { replace: true });
  }, [value, name, setParams]);
}
