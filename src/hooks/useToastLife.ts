import { useCallback, useEffect, useState } from "react";
import { useLatest } from "./useLatest";
import { useMediaQuery } from "./useMediaQuery";

// How long it takes to fade out: the toast-out animation in _Toast.scss
const LEAVE_MS = 150;

/**
 * The life of a toast: it shows for `showMs`, fades out (`leaving`, which the toast draws as its leaving class; no fade with reduced
 * motion) and then `onGone` runs. The clock waits while `held` is true and starts over when `restart` changes; null `showMs` runs no
 * clock (nothing is showing). `leave` starts the fade at once, `stay` takes it back (a new message in the same toast).
 */
export function useToastLife(
  showMs: number | null,
  onGone: () => void,
  held = false,
  restart?: unknown,
) {
  const [leaving, setLeaving] = useState(false);
  const gone = useLatest(onGone);
  const still = useMediaQuery("(prefers-reduced-motion: reduce)");

  // biome-ignore lint/correctness/useExhaustiveDependencies: `restart` is only there to start the clock over
  useEffect(() => {
    if (held || showMs === null) return;
    const t = setTimeout(() => setLeaving(true), showMs);
    return () => clearTimeout(t);
  }, [showMs, held, restart]);

  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => gone.current(), still ? 0 : LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving, still, gone]);

  const leave = useCallback(() => setLeaving(true), []);
  const stay = useCallback(() => setLeaving(false), []);
  return { leaving, leave, stay };
}
