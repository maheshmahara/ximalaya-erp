'use client';

import { useEffect, type RefObject } from 'react';

/**
 * While `full` is on, the map box (`wrapRef`, styled fixed inset-0 by the caller) covers the screen:
 * the page behind stops scrolling, glass panels around it stop trapping it, the browser's real full screen
 * is used where allowed, and Esc or the system's own exit turns it off.
 */
export function useMapFullscreen(full: boolean, setFull: (v: boolean) => void, wrapRef: RefObject<HTMLElement>) {
  useEffect(() => {
    if (!full) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Glass panels (backdrop-filter / transform) would trap a fixed box inside them: lift those off
    // the map's ancestors while it is full screen.
    const changed: [HTMLElement, string, string, string][] = [];
    for (let el = wrapRef.current?.parentElement; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (cs.backdropFilter !== 'none' || cs.transform !== 'none' || cs.filter !== 'none' || ((cs as any).webkitBackdropFilter && (cs as any).webkitBackdropFilter !== 'none')) {
        changed.push([el, el.style.backdropFilter, el.style.transform, el.style.filter]);
        el.style.backdropFilter = 'none';
        (el.style as any).webkitBackdropFilter = 'none';
        el.style.transform = 'none';
        el.style.filter = 'none';
      }
    }
    // real full screen where the browser allows it (tablets, desktop)
    const w = wrapRef.current as any;
    try {
      (w?.requestFullscreen ?? w?.webkitRequestFullscreen)?.call(w)?.catch?.(() => {});
    } catch {
      /* the fixed box is enough */
    }
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false);
    const fs = () => {
      if (!document.fullscreenElement && !(document as any).webkitFullscreenElement) setFull(false);
    };
    window.addEventListener('keydown', k);
    document.addEventListener('fullscreenchange', fs);
    document.addEventListener('webkitfullscreenchange', fs);
    return () => {
      document.body.style.overflow = prev;
      changed.forEach(([el, b, t, f]) => {
        el.style.backdropFilter = b;
        (el.style as any).webkitBackdropFilter = b;
        el.style.transform = t;
        el.style.filter = f;
      });
      window.removeEventListener('keydown', k);
      document.removeEventListener('fullscreenchange', fs);
      document.removeEventListener('webkitfullscreenchange', fs);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    };
  }, [full]);
}
