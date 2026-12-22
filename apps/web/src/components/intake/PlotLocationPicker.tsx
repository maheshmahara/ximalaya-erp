'use client';

import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import MapSearch, { type Found } from '@/components/map/MapSearch';
import { useMapFullscreen } from '@/components/map/useMapFullscreen';

export interface PlotLocation {
  lat: number;
  lng: number;
  accuracyM: number | null;
  altitudeM: number | null;
}

/** Boundary corners as [lat, lng], in drawing order (not closed). */
export type Boundary = [number, number][];

const NEPAL_CENTRE: [number, number] = [28.0, 84.0];
const R = 6378137; // WGS84 radius, metres

/** Geodesic polygon area in hectares (same formula Leaflet.draw uses). */
export function boundaryHectares(b: Boundary): number {
  if (b.length < 3) return 0;
  const rad = Math.PI / 180;
  let a = 0;
  for (let i = 0; i < b.length; i++) {
    const [lat1, lng1] = b[i];
    const [lat2, lng2] = b[(i + 1) % b.length];
    a += (lng2 - lng1) * rad * (2 + Math.sin(lat1 * rad) + Math.sin(lat2 * rad));
  }
  return Math.abs((a * R * R) / 2) / 10000;
}

const round6 = (n: number) => Number(n.toFixed(6));

/**
 * Plot location for farmer registration:
 *  - "Use my current location" drops a pin (drag it or tap the map to correct it)
 *  - Map / Satellite switch
 *  - Boundary drawing: tap the corners on the map, or walk the edge and add GPS spots
 */
export default function PlotLocationPicker({
  value,
  onChange,
  boundary,
  onBoundaryChange,
}: {
  value: PlotLocation | null;
  onChange: (v: PlotLocation | null) => void;
  boundary: Boundary;
  onBoundaryChange: (b: Boundary) => void;
}) {
  const [locating, setLocating] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [layer, setLayer] = useState<'map' | 'sat'>('sat');
  const [drawing, setDrawing] = useState(false);
  const [tick, setTick] = useState(0); // bumps once the Leaflet map exists
  const [tilesFailed, setTilesFailed] = useState(false);
  const [full, setFull] = useState(false); // map fills the whole screen
  const [found, setFound] = useState<Found | null>(null); // last place found by search
  const foundRef = useRef<any>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const roRef = useRef<ResizeObserver | null>(null);

  const boxRef = useRef<HTMLDivElement>(null);
  const L_ = useRef<any>(null);
  const mapRef = useRef<any>(null);
  const tilesRef = useRef<{ map: any; sat: any; labels: any } | null>(null);
  const pinRef = useRef<any>(null);
  const polyRef = useRef<any>(null);
  const cornersRef = useRef<any>(null);

  // Latest values for Leaflet event handlers
  const live = useRef({ value, onChange, boundary, onBoundaryChange, drawing });
  live.current = { value, onChange, boundary, onBoundaryChange, drawing };

  const mapVisible = showMap || !!value || boundary.length > 0;

  function getFix(onFix: (p: GeolocationPosition) => void) {
    setErr(null);
    if (!('geolocation' in navigator)) return setErr('This device cannot share its location.');
    if (!window.isSecureContext) return setErr('Location only works over https. Open the ERP with its https address.');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        onFix(pos);
      },
      (e) => {
        setLocating(false);
        setErr(
          e.code === e.PERMISSION_DENIED
            ? 'Location permission was refused. Allow location for this site in the browser settings.'
            : e.code === e.TIMEOUT
              ? 'No GPS fix yet. Step outside or wait a moment, then try again.'
              : 'Could not get the location. Try again.',
        );
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  }

  function locate() {
    getFix((pos) => {
      setShowMap(true);
      onChange({
        lat: round6(pos.coords.latitude),
        lng: round6(pos.coords.longitude),
        accuracyM: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null,
        altitudeM: pos.coords.altitude != null ? Math.round(pos.coords.altitude) : null,
      });
      mapRef.current?.setView([pos.coords.latitude, pos.coords.longitude], 17);
    });
  }

  function addGpsCorner() {
    getFix((pos) => {
      const c: [number, number] = [round6(pos.coords.latitude), round6(pos.coords.longitude)];
      const cur = live.current;
      cur.onBoundaryChange([...cur.boundary, c]);
      mapRef.current?.panTo(c);
    });
  }

  // 1. Create the map when it becomes visible
  useEffect(() => {
    if (!mapVisible || mapRef.current || !boxRef.current) return;
    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !boxRef.current || mapRef.current) return;
      L_.current = L;
      const v = live.current.value;
      const b = live.current.boundary;
      const start: [number, number] = v ? [v.lat, v.lng] : b[0] ?? NEPAL_CENTRE;
      const map = L.map(boxRef.current, { zoomControl: true }).setView(start, v || b.length ? 17 : 7);

      tilesRef.current = {
        map: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap',
        }),
        sat: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
          maxZoom: 19,
          maxNativeZoom: 18,
          attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
        }),
        labels: L.tileLayer(
          'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
          { maxZoom: 19, maxNativeZoom: 18 },
        ),
      };

      // Satellite tiles that fail to load (weak data, blocked host) leave a blank map: say so.
      let errors = 0;
      tilesRef.current.sat.on('tileerror', () => {
        errors += 1;
        if (errors >= 4) setTilesFailed(true);
      });
      tilesRef.current.sat.on('load', () => {
        errors = 0;
        setTilesFailed(false);
      });

      // The box changes size (draw mode is taller, the <details> can be folded, phones rotate):
      // Leaflet must re-measure every time or it draws blank tiles and misplaces the pin.
      const ro = new ResizeObserver(() => {
        map.invalidateSize({ pan: false });
        const cur = live.current;
        if (cur.boundary.length >= 3) map.fitBounds(cur.boundary, { padding: [24, 24], maxZoom: 18 });
        else if (cur.value) map.setView([cur.value.lat, cur.value.lng], map.getZoom(), { animate: false });
      });
      ro.observe(boxRef.current);
      roRef.current = ro;

      polyRef.current = L.polygon([], { color: '#f2c14e', weight: 3, fillColor: '#f2c14e', fillOpacity: 0.25 }).addTo(map);
      cornersRef.current = L.layerGroup().addTo(map);

      map.on('click', (e: any) => {
        const cur = live.current;
        const ll: [number, number] = [round6(e.latlng.lat), round6(e.latlng.lng)];
        if (cur.drawing) {
          cur.onBoundaryChange([...cur.boundary, ll]);
        } else {
          cur.onChange({ lat: ll[0], lng: ll[1], accuracyM: null, altitudeM: cur.value?.altitudeM ?? null });
        }
      });

      mapRef.current = map;
      setTick((t) => t + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [mapVisible]);

  // 2. Map / satellite switch
  useEffect(() => {
    const map = mapRef.current;
    const t = tilesRef.current;
    if (!map || !t) return;
    [t.map, t.sat, t.labels].forEach((l) => map.hasLayer(l) && map.removeLayer(l));
    if (layer === 'map') t.map.addTo(map);
    else {
      t.sat.addTo(map);
      t.labels.addTo(map);
    }
  }, [layer, tick]);

  // 3. Pin
  useEffect(() => {
    const L = L_.current;
    const map = mapRef.current;
    if (!L || !map) return;
    if (!value) {
      if (pinRef.current) map.removeLayer(pinRef.current);
      pinRef.current = null;
      return;
    }
    const here: [number, number] = [value.lat, value.lng];
    if (!pinRef.current) {
      const icon = L.divIcon({
        className: '',
        html: '<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;background:#1e1d21;border:3px solid #efc45f;transform:rotate(-45deg);box-shadow:0 1px 4px rgba(0,0,0,.5)"></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 22],
      });
      const pin = L.marker(here, { draggable: true, icon, zIndexOffset: 1000 }).addTo(map);
      pin.on('dragend', () => {
        const ll = pin.getLatLng();
        const cur = live.current;
        cur.onChange({ lat: round6(ll.lat), lng: round6(ll.lng), accuracyM: null, altitudeM: cur.value?.altitudeM ?? null });
      });
      pinRef.current = pin;
      map.setView(here, Math.max(map.getZoom(), 17));
    } else {
      pinRef.current.setLatLng(here);
    }
  }, [value?.lat, value?.lng, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4. Boundary polygon + corner dots (first corner is yellow)
  useEffect(() => {
    const L = L_.current;
    if (!L || !polyRef.current) return;
    polyRef.current.setLatLngs(boundary);
    cornersRef.current.clearLayers();
    boundary.forEach((c, i) =>
      L.circleMarker(c, {
        radius: i === 0 ? 7 : 5,
        color: '#2a1c13',
        weight: 2,
        fillColor: i === 0 ? '#f2c14e' : '#ffffff',
        fillOpacity: 1,
        interactive: false,
      }).addTo(cornersRef.current),
    );
  }, [boundary, tick]);

  // 6. Full screen: Esc closes it, the page behind does not scroll
  useMapFullscreen(full, setFull, wrapRef);

  // 7. Search result: fly there and mark it (the pin moves only when asked)
  useEffect(() => {
    const L = L_.current;
    const map = mapRef.current;
    if (!L || !map) return;
    if (foundRef.current) map.removeLayer(foundRef.current);
    foundRef.current = null;
    if (!found) return;
    foundRef.current = L.circleMarker([found.lat, found.lng], { radius: 9, color: '#257de0', weight: 3, fillColor: '#ffffff', fillOpacity: 0.9 })
      .bindTooltip(found.label, { permanent: true, direction: 'top', offset: [0, -10] })
      .addTo(map);
    map.setView([found.lat, found.lng], found.sub === 'coordinates' ? 18 : 16);
  }, [found, tick]);

  function pick(f: Found) {
    setShowMap(true);
    setFound(f);
  }

  // 5. Draw-mode cursor
  useEffect(() => {
    const el = mapRef.current?.getContainer();
    if (el) el.style.cursor = drawing ? 'crosshair' : '';
  }, [drawing, tick]);

  useEffect(
    () => () => {
      roRef.current?.disconnect();
      mapRef.current?.remove();
    },
    [],
  );

  const ha = boundaryHectares(boundary);
  function FoundBar({ dark = false }: { dark?: boolean }) {
    if (!found) return null;
    return (
      <div className={`flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-sm ${dark ? 'bg-[#1e1d21]/85 text-white' : 'bg-cream text-ink'}`}>
        <span className="min-w-0 flex-1 truncate">
          Found <b>{found.label}</b>
          {found.sub && found.sub !== 'coordinates' ? <span className={dark ? 'text-white/60' : 'text-muted'}> · {found.sub}</span> : null}
        </span>
        <button
          type="button"
          onClick={() => {
            onChange({ lat: round6(found.lat), lng: round6(found.lng), accuracyM: null, altitudeM: value?.altitudeM ?? null });
            setFound(null);
          }}
          className="min-h-9 rounded-lg bg-[#d49c3d] px-3 text-xs font-semibold text-[#1e1d21]"
        >
          Put the plot pin here
        </button>
        <button type="button" onClick={() => setFound(null)} className={`min-h-9 rounded-lg px-2 text-xs ${dark ? 'text-white/70' : 'text-muted'}`}>
          ✕
        </button>
      </div>
    );
  }
  const chip = (on: boolean) =>
    `min-h-10 rounded-lg border px-3 text-sm disabled:opacity-50 ${on ? 'border-roast bg-roast-soft font-semibold text-roast' : 'border-line bg-paper text-ink'}`;

  return (
    <div className="col-span-2 space-y-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={locate}
          disabled={locating}
          className="min-h-11 flex-1 rounded-xl border border-roast bg-roast-soft px-3 text-sm font-semibold text-roast disabled:opacity-60"
        >
          {locating ? 'Finding location…' : value ? 'Use my location again' : 'Use my current location'}
        </button>
        {!mapVisible && (
          <button type="button" onClick={() => setShowMap(true)} className="min-h-11 rounded-xl border border-line px-3 text-sm text-ink">
            Open map
          </button>
        )}
        {value && (
          <button type="button" onClick={() => onChange(null)} className="min-h-11 rounded-xl border border-line px-3 text-sm text-muted">
            Clear pin
          </button>
        )}
      </div>
      {err && <p className="rounded-xl bg-cherry-soft px-3 py-2 text-xs text-cherry">{err}</p>}

      {mapVisible && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex overflow-hidden rounded-lg border border-line">
              <button
                type="button"
                onClick={() => setLayer('map')}
                className={`min-h-10 px-3 text-sm ${layer === 'map' ? 'bg-roast text-cream' : 'bg-paper text-ink'}`}
              >
                Map
              </button>
              <button
                type="button"
                onClick={() => setLayer('sat')}
                className={`min-h-10 px-3 text-sm ${layer === 'sat' ? 'bg-roast text-cream' : 'bg-paper text-ink'}`}
              >
                Satellite
              </button>
            </div>
            <button type="button" onClick={() => setDrawing(!drawing)} className={chip(drawing)}>
              {drawing ? 'Done drawing' : boundary.length ? 'Edit boundary' : 'Draw boundary'}
            </button>
            <button type="button" onClick={() => setFull(true)} className={chip(false)} aria-label="Show the map full screen">
              ⤢ Full screen
            </button>
          </div>
          <MapSearch onPick={pick} />
          {found && <FoundBar />}

          {/* Leaflet adds its own classes to the box it lives in, so React must never rewrite that
              box's className: the changing size/border classes sit on this outer wrapper instead. */}
          <div
            ref={wrapRef}
            className={
              full
                ? 'fixed inset-0 z-[1000] isolate overflow-hidden bg-[#1e1d21] [&_.leaflet-top]:mt-16'
                : `relative isolate w-full overflow-hidden rounded-xl border ${drawing ? 'h-80 border-roast' : 'h-56 border-line'}`
            }
          >
            <div ref={boxRef} className="h-full w-full" />
            {full ? (
              <>
                {/* top bar over the map */}
                <div className="absolute inset-x-0 top-0 z-[1100] flex flex-wrap items-start gap-2 bg-gradient-to-b from-black/60 to-transparent p-3 pb-6">
                  <MapSearch onPick={pick} dark className="min-w-[220px] flex-1" />
                  <div className="flex overflow-hidden rounded-xl border border-white/30">
                    {(['map', 'sat'] as const).map((k) => (
                      <button key={k} type="button" onClick={() => setLayer(k)} className={`h-11 px-3 text-sm ${layer === k ? 'bg-[#efc45f] text-[#1e1d21]' : 'bg-[#1e1d21]/80 text-white'}`}>
                        {k === 'map' ? 'Map' : 'Satellite'}
                      </button>
                    ))}
                  </div>
                  <button type="button" onClick={() => setDrawing(!drawing)} className={`h-11 rounded-xl border px-3 text-sm ${drawing ? 'border-[#efc45f] bg-[#efc45f] text-[#1e1d21]' : 'border-white/30 bg-[#1e1d21]/80 text-white'}`}>
                    {drawing ? 'Done drawing' : boundary.length ? 'Edit boundary' : 'Draw boundary'}
                  </button>
                  <button type="button" onClick={() => setFull(false)} className="h-11 rounded-xl bg-white px-4 text-sm font-semibold text-[#1e1d21]" aria-label="Leave full screen">
                    ✕ Close
                  </button>
                </div>
                {/* bottom bar: what is set, and the drawing tools */}
                <div className="absolute inset-x-0 bottom-0 z-[1100] space-y-2 bg-gradient-to-t from-black/70 to-transparent p-3 pt-8 text-white">
                  {found && <FoundBar dark />}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={drawing ? addGpsCorner : locate} disabled={locating} className="h-11 rounded-xl bg-[#d49c3d] px-4 text-sm font-semibold text-[#1e1d21] disabled:opacity-60">
                      {locating ? 'GPS…' : drawing ? 'Add my GPS spot' : 'Use my current location'}
                    </button>
                    {drawing && (
                      <>
                        <button type="button" onClick={() => onBoundaryChange(boundary.slice(0, -1))} disabled={!boundary.length} className="h-11 rounded-xl border border-white/30 bg-[#1e1d21]/80 px-3 text-sm disabled:opacity-40">
                          Undo corner
                        </button>
                        <button type="button" onClick={() => onBoundaryChange([])} disabled={!boundary.length} className="h-11 rounded-xl border border-white/30 bg-[#1e1d21]/80 px-3 text-sm disabled:opacity-40">
                          Clear
                        </button>
                      </>
                    )}
                  </div>
                  <p className="tabular text-xs text-white/85">
                    {drawing ? 'Tap each corner of the plot, in order around the edge. ' : 'Tap the map or drag the pin to set the plot. '}
                    {value ? `Pin ${value.lat.toFixed(5)}, ${value.lng.toFixed(5)}. ` : 'No pin yet. '}
                    {boundary.length >= 3 ? `Boundary ${boundary.length} corners · ${ha.toFixed(4)} ha.` : boundary.length ? `${boundary.length} corner(s), at least 3 needed.` : ''}
                  </p>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setFull(true)}
                aria-label="Show the map full screen"
                className="absolute right-2 top-2 z-[1000] grid h-9 w-9 place-items-center rounded-lg border border-white/40 bg-[#1e1d21]/75 text-lg text-white"
              >
                ⤢
              </button>
            )}
          </div>

          {tilesFailed && layer === 'sat' && (
            <p className="rounded-xl bg-honey-soft px-3 py-2 text-xs text-honey">
              Satellite images are not loading (weak connection?). Switch to <b>Map</b>, or keep drawing: the corners
              and area still work without the picture.
            </p>
          )}

          {drawing && (
            <div className="space-y-2 rounded-xl bg-cream p-3">
              <p className="text-xs text-muted">
                Tap each corner of the plot on the map, in order around the edge. In the field you can instead walk
                the edge and press <b>Add my GPS spot</b> at each corner.
              </p>
              <div className="grid grid-cols-3 gap-2">
                <button type="button" onClick={addGpsCorner} disabled={locating} className={chip(false)}>
                  {locating ? 'GPS…' : 'Add my GPS spot'}
                </button>
                <button
                  type="button"
                  onClick={() => onBoundaryChange(boundary.slice(0, -1))}
                  disabled={!boundary.length}
                  className={chip(false)}
                >
                  Undo corner
                </button>
                <button type="button" onClick={() => onBoundaryChange([])} disabled={!boundary.length} className={chip(false)}>
                  Clear
                </button>
              </div>
            </div>
          )}

          <p className="tabular text-xs text-muted">
            {value ? (
              <>
                Pin {value.lat.toFixed(6)}, {value.lng.toFixed(6)}
                {value.accuracyM != null ? ` · ±${value.accuracyM} m` : ' · placed by hand'}
                {value.altitudeM != null ? ` · ${value.altitudeM} m altitude` : ''}
              </>
            ) : (
              'No pin yet: tap the map to place one.'
            )}
            <br />
            {boundary.length >= 3
              ? `Boundary: ${boundary.length} corners · ${ha.toFixed(4)} ha (${Math.round(ha * 10000).toLocaleString('en-IN')} m²)`
              : boundary.length
                ? `Boundary: ${boundary.length} corner${boundary.length > 1 ? 's' : ''}, at least 3 needed`
                : drawing
                  ? ''
                  : 'Drag the pin or tap the map if the spot is off.'}
          </p>
        </>
      )}
    </div>
  );
}
