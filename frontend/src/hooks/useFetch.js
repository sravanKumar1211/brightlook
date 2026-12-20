import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../services/api.js';

/** Runs `fn()` (returning {data, meta}) on mount and when deps change. Ignores stale responses. */
export function useFetch(fn, deps = [], { enabled = true } = {}) {
  const [state, setState] = useState({ data: null, meta: null, loading: enabled, error: '' });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reqIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const run = useCallback(async () => {
    if (!enabled) {
      setState({ data: null, meta: null, loading: false, error: '' });
      return;
    }
    const id = (reqIdRef.current += 1);
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const { data, meta } = await fnRef.current();
      if (mountedRef.current && reqIdRef.current === id) {
        setState({ data, meta, loading: false, error: '' });
      }
    } catch (e) {
      if (mountedRef.current && reqIdRef.current === id) {
        setState({ data: null, meta: null, loading: false, error: errorMessage(e) });
      }
    }
  }, [enabled]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { run(); }, [enabled, ...deps]);
  return { ...state, reload: run };
}
