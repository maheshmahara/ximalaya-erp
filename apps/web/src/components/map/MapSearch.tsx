'use client';

/**
 * Place search for the maps: type a village, town or landmark (OpenStreetMap's Nominatim, Nepal first),
 * or paste coordinates like "28.0652, 83.2779". Needs internet; coordinates work offline.
 */
import { useEffect, useRef, useState } from 'react';

export interface Found {
  lat: number;
  lng: number;
  label: string;
  sub?: string;
}

/** "28.0652, 83.2779" / "28.0652 83.2779" / "N 28.0652 E 83.2779" -> point */
export function parseCoords(q: string): Found | null {
  const m = q.trim().match(/^[nN]?\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*[eE]?\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = parseFloat(m[1]);
  const lng = parseFloat(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, label: `${lat.toFixed(6)}, ${lng.toFixed(6)}`, sub: 'coordinates' };
}

export default function MapSearch({ onPick, dark = false, className = '' }: { onPick: (f: Found) => void; dark?: boolean; className?: string }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Found[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const last = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setRes(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  async function search() {
    const text = q.trim();
    if (!text) return;
    setErr(null);
    const c = parseCoords(text);
    if (c) {
      setRes(null);
      onPick(c);
      return;
    }
    if (!navigator.onLine) {
      setErr('No internet: place search needs a connection. Coordinates (e.g. 28.0652, 83.2779) still work.');
      return;
    }
    // Nominatim allows about one search a second
    const wait = 1100 - (Date.now() - last.current);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last.current = Date.now();
    setBusy(true);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=en&countrycodes=np&q=${encodeURIComponent(text)}`;
      let d: any[] = await (await fetch(url, { headers: { Accept: 'application/json' } })).json();
      if (!d.length) {
        // not in Nepal: try everywhere
        d = await (await fetch(url.replace('&countrycodes=np', ''), { headers: { Accept: 'application/json' } })).json();
      }
      const found: Found[] = d.map((x) => {
        const parts = String(x.display_name).split(', ');
        return { lat: parseFloat(x.lat), lng: parseFloat(x.lon), label: parts[0], sub: parts.slice(1, 4).join(', ') };
      });
      setRes(found);
      if (!found.length) setErr(`Nothing found for “${text}”. Try the village or the nearest town.`);
    } catch {
      setErr('Search did not answer. Check the internet and try again.');
    } finally {
      setBusy(false);
    }
  }

  const input = dark
    ? 'bg-[#1e1d21]/85 text-white placeholder:text-white/50 border-white/25'
    : 'bg-white text-ink placeholder:text-muted border-line';
  return (
    <div ref={box} className={`relative ${className}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
        className="flex gap-1.5"
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search a village, town or 28.06, 83.27"
          aria-label="Search a place on the map"
          className={`h-11 min-w-0 flex-1 rounded-xl border px-3 text-sm backdrop-blur focus:outline-none ${input}`}
        />
        <button type="submit" disabled={busy} className="h-11 shrink-0 rounded-xl bg-[#d49c3d] px-4 text-sm font-semibold text-[#1e1d21] disabled:opacity-60">
          {busy ? '…' : 'Find'}
        </button>
      </form>
      {(res?.length || err) && (
        <div className="absolute left-0 right-0 top-12 z-[1200] overflow-hidden rounded-xl border border-line bg-white text-sm text-ink shadow-xl">
          {err && <p className="px-3 py-2 text-xs text-cherry">{err}</p>}
          {res?.map((r, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                setRes(null);
                setQ(r.label);
                onPick(r);
              }}
              className="block w-full border-t border-line px-3 py-2 text-left first:border-t-0 hover:bg-cream"
            >
              <span className="block font-semibold">{r.label}</span>
              {r.sub && <span className="block truncate text-xs text-muted">{r.sub}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
