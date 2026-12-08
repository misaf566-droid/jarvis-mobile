import { useCallback, useEffect, useRef, useState } from "react";
import type { Profile } from "../../../shared/types";
import { useSession, type DeepPartial } from "../../state/session";
import { toast } from "../../state/toast";

/** Save a profile patch immediately; errors are shown, the UI resyncs from the server. */
export function useSave() {
  const update = useSession((s) => s.updateProfile);
  return useCallback(
    async (p: DeepPartial<Profile>, okText?: string) => {
      try {
        await update(p);
        if (okText) toast(okText, "success", 2000);
        return true;
      } catch (e) {
        toast((e as Error).message, "error");
        return false;
      }
    },
    [update],
  );
}

/** Local value that is saved with a debounce (for sliders and text inputs). */
export function useDebounced<T>(value: T, save: (v: T) => void, ms = 500): [T, (v: T) => void] {
  const [local, setLocal] = useState(value);
  const timer = useRef(0);
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => setLocal(value), [value]);
  const set = useCallback(
    (v: T) => {
      setLocal(v);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => saveRef.current(v), ms);
    },
    [ms],
  );
  return [local, set];
}
