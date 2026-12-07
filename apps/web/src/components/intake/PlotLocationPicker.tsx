'use client';

import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';

export interface PlotLocation {
  lat: number;
  lng: number;
  accuracyM: number | null;
  altitudeM: number | null;
}

/**
 * "Use my location" button + small OpenStreetMap preview.
 * The pin can be dragged, or the map tapped, to correct the GPS fix.
 */
export default function PlotLocationPicker({
  value,
  onChange,
}: {
  value: PlotLocation | null;
  onChange: (v: PlotLocation | null) => void;
}) {
  const [locating, setLocating] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const pinRef = useRef<any>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;

  function locate() {
    setErr(null);
    if (!('geolocation' in navigator)) {
      setErr('This device cannot share its location.');
      return;
    }
    if (!window.isSecureContext) {
      setErr('Location only works over https. Open the ERP with its https address.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        onChange({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyM: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null,
          altitudeM: pos.coords.altitude != null ? Math.round(pos.coords.altitude) : null,
        });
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

  // Create the map once a location exists; move the pin when it changes.
  useEffect(() => {
    if (!value || !boxRef.current) return;
    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !boxRef.current) return;
      const here: [number, number] = [value.lat, value.lng];
      if (!mapRef.current) {
        const map = L.map(boxRef.current, { zoomControl: true, attributionControl: true }).setView(here, 16);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap',
        }).addTo(map);
        const icon = L.divIcon({
          className: '',
          html: '<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;background:#6b3e26;border:3px solid #faf6f0;transform:rotate(-45deg);box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>',
          iconSize: [22, 22],
          iconAnchor: [11, 22],
        });
        const pin = L.marker(here, { draggable: true, icon }).addTo(map);
        const move = (ll: { lat: number; lng: number }) => {
          const cur = valueRef.current;
          onChangeRef.current({
            lat: Number(ll.lat.toFixed(6)),
            lng: Number(ll.lng.toFixed(6)),
            accuracyM: null, // placed by hand
            altitudeM: cur?.altitudeM ?? null,
          });
        };
        pin.on('dragend', () => move(pin.getLatLng()));
        map.on('click', (e: any) => move(e.latlng));
        mapRef.current = map;
        pinRef.current = pin;
      } else {
        pinRef.current.setLatLng(here);
        mapRef.current.panTo(here);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [value?.lat, value?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tear the map down when the location is cleared or the form closes.
  useEffect(() => {
    if (value) return;
    mapRef.current?.remove();
    mapRef.current = null;
    pinRef.current = null;
  }, [value]);
  useEffect(() => () => mapRef.current?.remove(), []);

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
        {value && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="min-h-11 rounded-xl border border-line px-3 text-sm text-muted"
          >
            Clear
          </button>
        )}
      </div>
      {err && <p className="rounded-xl bg-cherry-soft px-3 py-2 text-xs text-cherry">{err}</p>}
      {value && (
        <>
          <div ref={boxRef} className="isolate h-48 w-full overflow-hidden rounded-xl border border-line" />
          <p className="tabular text-xs text-muted">
            {value.lat.toFixed(6)}, {value.lng.toFixed(6)}
            {value.accuracyM != null ? ` · ±${value.accuracyM} m` : ' · placed by hand'}
            {value.altitudeM != null ? ` · ${value.altitudeM} m altitude` : ''}
            <br />
            Drag the pin or tap the map if the spot is off.
          </p>
        </>
      )}
    </div>
  );
}
