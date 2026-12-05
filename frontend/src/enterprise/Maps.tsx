import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Field } from "../components/Field";
import { post } from "../features/client";
import { dateTime, Empty, Dialog } from "./shared";
import { freshPosition } from "../native/runtime";
export type Fence = { lat: number; lng: number; radius_m: number };
const icon = L.divIcon({
  className: "map-pin",
  html: '<span aria-hidden="true"></span>',
  iconSize: [24, 32],
  iconAnchor: [12, 32],
});
function tiles(map: L.Map, onError: () => void) {
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  })
    .on("tileerror", onError)
    .addTo(map);
}
export function GeofenceMap({
  value,
  onChange,
}: {
  value: Fence;
  onChange: (v: Fence) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    marker = useRef<L.Marker | null>(null),
    circle = useRef<L.Circle | null>(null),
    current = useRef(value),
    change = useRef(onChange);
  const [locationDisclosure, setLocationDisclosure] = useState(false);
  const [query, setQuery] = useState(""),
    [results, setResults] = useState<
      { label: string; lat: number; lng: number }[]
    >([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [tileError, setTileError] = useState(false);
  current.current = value;
  change.current = onChange;
  useEffect(() => {
    const m = L.map(root.current!, { scrollWheelZoom: false }).setView(
      [value.lat, value.lng],
      15,
    );
    map.current = m;
    tiles(m, () => setTileError(true));
    marker.current = L.marker([value.lat, value.lng], {
      icon,
      draggable: true,
      title: "Branch location pin",
    }).addTo(m);
    circle.current = L.circle([value.lat, value.lng], {
      radius: value.radius_m,
      color: "#117a69",
      fillOpacity: 0.15,
    }).addTo(m);
    const update = (lat: number, lng: number) =>
      change.current({
        ...current.current,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
      });
    m.on("click", (event: L.LeafletMouseEvent) =>
      update(event.latlng.lat, event.latlng.lng),
    );
    marker.current.on("dragend", () => {
      const p = marker.current!.getLatLng();
      update(p.lat, p.lng);
    });
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(root.current!);
    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    marker.current?.setLatLng([value.lat, value.lng]);
    circle.current?.setLatLng([value.lat, value.lng]).setRadius(value.radius_m);
    if (
      map.current &&
      !map.current.getBounds().contains([value.lat, value.lng])
    )
      map.current.panTo([value.lat, value.lng]);
  }, [value.lat, value.lng, value.radius_m]);
  async function search() {
    setBusy(true);
    setError("");
    try {
      const response = await post("/maps/search", { query });
      setResults(response.data);
      if (!response.data.length)
        setError(
          "No address found. Try a nearby public landmark or place the pin.",
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="geofence-editor">
      <label className="field">
        <span>Search public address or landmark</span>
        <input
          value={query}
          maxLength={200}
          minLength={3}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (query.trim().length >= 3 && !busy) void search();
            }
          }}
        />
      </label>
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={busy || query.trim().length < 3}
          onClick={() => void search()}
        >
          {busy ? "Searching…" : "Search address"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => setLocationDisclosure(true)}
        >
          Use current location
        </button>
      </div>
      {locationDisclosure && (
        <Dialog
          title="Location for branch setup"
          onClose={() => setLocationDisclosure(false)}
        >
          <p>
            Telite CRM uses your current foreground location to place the branch
            pin. The coordinates and geofence radius become company
            configuration only when you save the branch. No background location
            is collected. You can decline and enter coordinates or place the pin
            manually.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void (async () => {
                setBusy(true);
                setError("");
                try {
                  const position = await freshPosition();
                  onChange({
                    ...value,
                    lat: position.coords.latitude,
                    lng: position.coords.longitude,
                  });
                  setLocationDisclosure(false);
                } catch (e) {
                  setError((e as Error).message);
                  setLocationDisclosure(false);
                } finally {
                  setBusy(false);
                }
              })()
            }
          >
            Agree and locate branch
          </button>
          <button type="button" onClick={() => setLocationDisclosure(false)}>
            Not now
          </button>
        </Dialog>
      )}
      <small className="hint">
        Search sends the entered address to the configured geocoder. Use public
        addresses, without personal or confidential information.{" "}
        <a
          href="https://operations.osmfoundation.org/policies/nominatim/"
          target="_blank"
          rel="noreferrer"
        >
          Search usage policy
        </a>
      </small>
      {results.length > 0 && (
        <ul className="address-results">
          {results.map((r, i) => (
            <li key={i}>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  onChange({ ...value, lat: r.lat, lng: r.lng });
                  setResults([]);
                }}
              >
                {r.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div
        ref={root}
        className="leaflet-map"
        role="region"
        aria-label="Branch geofence map"
      />
      {tileError && (
        <small role="status">
          Map tiles are unavailable. Coordinate fields and pin placement remain
          available.
        </small>
      )}
      <p className="hint">
        Click the map or drag the pin. The circle updates with the saved radius.
      </p>
      <div className="form-grid">
        <NumericLocation
          label="Office latitude"
          name="lat"
          min={-90}
          max={90}
          value={value.lat}
          onChange={(lat) => onChange({ ...value, lat })}
        />
        <NumericLocation
          label="Office longitude"
          name="lng"
          min={-180}
          max={180}
          value={value.lng}
          onChange={(lng) => onChange({ ...value, lng })}
        />
      </div>
      <label className="field">
        <span>Geofence radius (metres): {value.radius_m} m</span>
        <input
          type="range"
          min={50}
          max={2000}
          step={10}
          value={value.radius_m}
          onChange={(e) =>
            onChange({ ...value, radius_m: Number(e.target.value) })
          }
        />
      </label>
      <NumericLocation
        label="Exact geofence radius (metres)"
        name="radius_m"
        min={50}
        max={2000}
        step={1}
        value={value.radius_m}
        onChange={(radius_m) => onChange({ ...value, radius_m })}
      />
    </div>
  );
}
export function FieldTeamMap({ rows, zone }: { rows: any[]; zone?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!rows.length) return;
    const m = L.map(root.current!, { scrollWheelZoom: false });
    tiles(m, () => setError(true));
    const points: L.LatLngExpression[] = [];
    for (const row of rows) {
      const point: L.LatLngExpression = [Number(row.lat), Number(row.lng)];
      points.push(point);
      const content = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = row.display_name;
      const time = document.createElement("p");
      time.textContent = dateTime(row.captured_at, zone);
      content.append(title, time);
      L.marker(point, { icon, title: row.display_name })
        .addTo(m)
        .bindPopup(content);
    }
    m.fitBounds(L.latLngBounds(points).pad(0.3), { maxZoom: 15 });
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(root.current!);
    return () => {
      observer.disconnect();
      m.remove();
    };
  }, [rows, zone]);
  return rows.length ? (
    <>
      <div
        ref={root}
        className="leaflet-map"
        role="region"
        aria-label="Latest field team check-ins"
      />
      {error && <p>Base map unavailable; last check-ins are listed below.</p>}
      <ul className="field-checkins">
        {rows.map((row) => (
          <li key={row.user_id}>
            <b>{row.display_name}</b>
            <span>
              {dateTime(row.captured_at, zone)} · {Number(row.lat).toFixed(5)},{" "}
              {Number(row.lng).toFixed(5)}
            </span>
          </li>
        ))}
      </ul>
    </>
  ) : (
    <Empty>No accepted field check-ins in the last 24 hours.</Empty>
  );
}

function NumericLocation({
  value,
  onChange,
  label,
  name,
  min,
  max,
  step = "any",
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
  name: string;
  min: number;
  max: number;
  step?: number | string;
}) {
  const [raw, setRaw] = useState(String(value));
  useEffect(() => {
    if (Number(raw) !== value) setRaw(String(value));
  }, [value]);
  return (
    <Field
      label={label}
      name={name}
      type="number"
      required
      min={min}
      max={max}
      step={step}
      value={raw}
      onChange={(e) => {
        setRaw(e.target.value);
        const n = e.target.valueAsNumber;
        if (Number.isFinite(n) && n >= min && n <= max) onChange(n);
      }}
    />
  );
}
