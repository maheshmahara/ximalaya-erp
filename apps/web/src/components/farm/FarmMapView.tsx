'use client';

/**
 * The farm map: every farmer's plot on satellite (or street) tiles. Plots with a boundary are
 * drawn as polygons; plots with only a pin as circles sized by the coffee delivered. Colour comes
 * from the page (delivered kg, altitude or EUDR status); the selected farmer is outlined and
 * zoomed to.
 */
import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import MapSearch, { type Found } from '@/components/map/MapSearch';
import { useMapFullscreen } from '@/components/map/useMapFullscreen';

export interface MapPlot {
  id: string;
  label: string;
  area_ha: number;
  point: [number, number] | null;
  boundary: [number, number][] | null;
}
export interface MapFarmer {
  id: string;
  name: string;
  code: string;
  kg: number;
  plots: MapPlot[];
}

type L = typeof import('leaflet');

export default function FarmMapView({
  farmers,
  colorOf,
  selectedId,
  onSelect,
  dimIds,
  height = 'h-[min(72vh,640px)]',
}: {
  farmers: MapFarmer[];
  colorOf: (f: MapFarmer) => string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  dimIds?: Set<string>;
  height?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const st = useRef<{ L: L; map: import('leaflet').Map; layer: import('leaflet').LayerGroup; dots: import('leaflet').LayerGroup; base: Record<string, import('leaflet').TileLayer>; fitted: boolean } | null>(null);
  const [ready, setReady] = useState(false);
  const [baseName, setBaseName] = useState<'sat' | 'map'>('sat');
  const live = useRef({ onSelect });
  live.current = { onSelect };
  const wrap = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useMapFullscreen(full, setFull, wrap);
  const foundMk = useRef<import('leaflet').CircleMarker | null>(null);
  function goTo(f: Found) {
    const s = st.current;
    if (!s) return;
    foundMk.current?.remove();
    foundMk.current = s.L.circleMarker([f.lat, f.lng], { radius: 9, color: '#257de0', weight: 3, fillColor: '#fff', fillOpacity: 0.9 })
      .bindTooltip(f.label, { permanent: true, direction: 'top', offset: [0, -10] })
      .addTo(s.map);
    s.map.setView([f.lat, f.lng], f.sub === 'coordinates' ? 17 : 14);
  }

  useEffect(() => {
    let gone = false;
    import('leaflet').then((L) => {
      if (gone || !box.current) return;
      const inner = document.createElement('div');
      inner.style.cssText = 'position:absolute;inset:0';
      box.current.appendChild(inner);
      const map = L.map(inner, { zoomControl: true, attributionControl: true, preferCanvas: false }).setView([28.0, 83.8], 9);
      const base = {
        sat: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
          maxZoom: 19,
          maxNativeZoom: 18,
          attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
        }),
        map: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }),
      };
      const labels = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        maxNativeZoom: 18,
        pane: 'overlayPane',
      });
      base.sat.addTo(map);
      labels.addTo(map);
      const layer = L.layerGroup().addTo(map);
      // zoomed out, a few-hectare plot is a speck: show every farm as a dot until the shapes are big enough
      const dots = L.layerGroup().addTo(map);
      const DOTS_BELOW = 14;
      const sync = () => (map.getZoom() < DOTS_BELOW ? dots.addTo(map) : map.removeLayer(dots));
      map.on('zoomend', sync);
      map.on('click', () => live.current.onSelect(null));
      st.current = { L, map, layer, dots, base, fitted: false };
      const ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(box.current);
      setReady(true);
      (st.current as unknown as { ro: ResizeObserver }).ro = ro;
    });
    return () => {
      gone = true;
      const s = st.current as unknown as { map?: import('leaflet').Map; ro?: ResizeObserver } | null;
      s?.ro?.disconnect();
      s?.map?.remove();
      st.current = null;
    };
  }, []);

  // base layer switch
  useEffect(() => {
    const s = st.current;
    if (!s) return;
    Object.entries(s.base).forEach(([k, t]) => (k === baseName ? t.addTo(s.map) : s.map.removeLayer(t)));
    s.base[baseName].bringToBack();
  }, [baseName, ready]);

  // plots
  useEffect(() => {
    const s = st.current;
    if (!s) return;
    const { L, map, layer, dots } = s;
    layer.clearLayers();
    dots.clearLayers();
    const all: [number, number][] = [];
    const maxKg = Math.max(1, ...farmers.map((f) => f.kg));
    let selBounds: import('leaflet').LatLngBounds | null = null;
    const sorted = [...farmers].sort((a, b) => (a.id === selectedId ? 1 : 0) - (b.id === selectedId ? 1 : 0)); // selected on top
    sorted.forEach((f) => {
      const col = colorOf(f);
      const sel = f.id === selectedId;
      const dim = dimIds?.has(f.id);
      f.plots.forEach((p) => {
        let shape: import('leaflet').Path | null = null;
        if (p.boundary && p.boundary.length >= 3) {
          shape = L.polygon(p.boundary, {
            color: sel ? '#ffffff' : col,
            weight: sel ? 4 : 2,
            fillColor: col,
            fillOpacity: dim ? 0.12 : sel ? 0.55 : 0.42,
            opacity: dim ? 0.35 : 1,
          });
          p.boundary.forEach((c) => all.push(c));
          L.circleMarker(L.polygon(p.boundary).getBounds().getCenter(), {
            radius: 7 + 13 * Math.sqrt(f.kg / maxKg),
            color: sel ? '#ffffff' : '#1e1d21',
            weight: sel ? 3.5 : 1.5,
            fillColor: col,
            fillOpacity: dim ? 0.25 : 0.9,
            opacity: dim ? 0.4 : 1,
          })
            .bindTooltip(`<b>${f.name}</b><br>${f.code} · ${p.label} · ${p.area_ha.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ha<br>${f.kg.toLocaleString('en-IN', { maximumFractionDigits: 0 })} kg delivered`, { sticky: true, direction: 'top', opacity: 0.95 })
            .on('click', (e) => {
              L.DomEvent.stopPropagation(e);
              live.current.onSelect(f.id);
            })
            .addTo(dots);
        } else if (p.point) {
          // pin-only plot: a circle sized by the coffee delivered (area ~ kg)
          const r = 7 + 13 * Math.sqrt(f.kg / maxKg);
          shape = L.circleMarker(p.point, {
            radius: r,
            color: sel ? '#ffffff' : '#1e1d21',
            weight: sel ? 3.5 : 1.5,
            fillColor: col,
            fillOpacity: dim ? 0.25 : 0.9,
            opacity: dim ? 0.4 : 1,
          });
          all.push(p.point);
        }
        if (!shape) return;
        shape
          .bindTooltip(
            `<b>${f.name}</b><br>${f.code} · ${p.label}${p.area_ha ? ` · ${p.area_ha.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ha` : ''}<br>${f.kg.toLocaleString('en-IN', { maximumFractionDigits: 0 })} kg delivered`,
            { sticky: true, direction: 'top', opacity: 0.95 },
          )
          .on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            live.current.onSelect(f.id);
          })
          .addTo(layer);
        if (farmers.length <= 25 && !dim) {
          // name labels while the map is not crowded
          const at = p.boundary ? L.polygon(p.boundary).getBounds().getCenter() : L.latLng(p.point!);
          L.marker(at, {
            interactive: false,
            icon: L.divIcon({ className: 'xi-farm-label', html: `<span>${f.name}</span>`, iconSize: [0, 0], iconAnchor: [0, -22] }),
          }).addTo(layer);
        }
        if (sel) {
          const b = p.boundary ? L.latLngBounds(p.boundary) : L.latLngBounds([p.point!, p.point!]);
          selBounds = selBounds ? selBounds.extend(b) : b;
        }
      });
    });
    if (selBounds) {
      map.flyToBounds((selBounds as import('leaflet').LatLngBounds).pad(0.6), { maxZoom: 17, duration: 0.6 });
    } else if (!s.fitted && all.length) {
      map.fitBounds(L.latLngBounds(all).pad(0.15), { maxZoom: 14 });
      s.fitted = true;
    }
  }, [farmers, colorOf, selectedId, dimIds, ready]);

  return (
    <div ref={wrap} className={full ? 'fixed inset-0 z-[1000] isolate overflow-hidden bg-[#2c2a27]' : `relative isolate w-full overflow-hidden rounded-2xl bg-[#2c2a27] ${height}`}>
      <div ref={box} className="absolute inset-0" />
      <div className={`absolute left-14 top-3 z-[600] ${full ? 'right-56' : 'right-48'} max-w-md`}>
        <MapSearch onPick={goTo} dark />
      </div>
      <button
        type="button"
        onClick={() => setFull(!full)}
        aria-label={full ? 'Leave full screen' : 'Show the map full screen'}
        className="absolute right-3 top-12 z-[500] rounded-lg border border-white/30 bg-[#1e1d21]/80 px-3 py-1.5 text-xs text-night-text backdrop-blur"
      >
        {full ? '✕ Close full screen' : '⤢ Full screen'}
      </button>
      <div className="absolute right-3 top-3 z-[500] flex overflow-hidden rounded-lg border border-white/30 bg-[#1e1d21]/80 text-xs backdrop-blur">
        {(
          [
            ['sat', 'Satellite'],
            ['map', 'Map'],
          ] as const
        ).map(([k, t]) => (
          <button key={k} type="button" onClick={() => setBaseName(k)} className={`px-3 py-1.5 ${baseName === k ? 'bg-gold-bright text-ink' : 'text-night-text'}`}>
            {t}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => {
          const s = st.current;
          if (!s) return;
          const pts = farmers.flatMap((f) => f.plots.flatMap((p) => p.boundary ?? (p.point ? [p.point] : [])));
          if (pts.length) s.map.fitBounds(s.L.latLngBounds(pts).pad(0.15), { maxZoom: 14 });
          live.current.onSelect(null);
        }}
        className="absolute bottom-3 right-3 z-[500] rounded-lg border border-white/30 bg-[#1e1d21]/80 px-3 py-1.5 text-xs text-night-text backdrop-blur"
      >
        Show all farms
      </button>
    </div>
  );
}
