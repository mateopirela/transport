"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

export type ActiveTripMapItem = {
  id: string;
  reference: string;
  status: string;
  statusLabel: string;
  carrierName: string | null;
  routeLabel: string;
  lat: number | null;
  lng: number | null;
  /** ISO timestamp of the last GPS position, if any. */
  lastUpdateAt: string | null;
  /** Minutes behind schedule. Null when unknown, <= 0 when on time. */
  delayMinutes: number | null;
  href: string;
};

export type ActiveTripsMapLabels = {
  title: string;
  empty: string;
  noLocation: string;
  lastUpdate: string;
  delay: string;
  onTime: string;
  delayed: string;
  staleSignal: string;
  noSignal: string;
  selectTrip: string;
  viewTrip: string;
  carrier: string;
  legendOnTime: string;
  legendDelayed: string;
  legendNoSignal: string;
};

type Props = {
  trips: ActiveTripMapItem[];
  labels: ActiveTripsMapLabels;
  /** Server-provided "now" so rendering stays deterministic across hydration. */
  nowIso: string;
  /** Minutes without a position after which the signal is considered stale. */
  staleAfterMinutes?: number;
  /** Minutes of delay after which a trip is highlighted as delayed. */
  delayThresholdMinutes?: number;
};

type Point = { x: number; y: number };

const PADDING = 12;

function formatDuration(totalMinutes: number): string {
  const minutes = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${rest} min`;
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Monterrey",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function minutesSince(iso: string | null, nowIso: string): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  const now = new Date(nowIso).getTime();
  if (Number.isNaN(then) || Number.isNaN(now)) return null;
  return Math.max(0, (now - then) / 60000);
}

function hasLocation(
  trip: ActiveTripMapItem,
): trip is ActiveTripMapItem & { lat: number; lng: number } {
  return (
    typeof trip.lat === "number" &&
    typeof trip.lng === "number" &&
    Number.isFinite(trip.lat) &&
    Number.isFinite(trip.lng)
  );
}

function project(
  located: Array<{ id: string; lat: number; lng: number }>,
): Map<string, Point> {
  const result = new Map<string, Point>();
  if (located.length === 0) return result;

  const lats = located.map((t) => t.lat);
  const lngs = located.map((t) => t.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const spanLat = maxLat - minLat;
  const spanLng = maxLng - minLng;
  const size = 100 - PADDING * 2;

  for (const t of located) {
    const x = spanLng === 0 ? 50 : PADDING + ((t.lng - minLng) / spanLng) * size;
    // Latitude grows northwards, screen y grows downwards.
    const y = spanLat === 0 ? 50 : PADDING + (1 - (t.lat - minLat) / spanLat) * size;
    result.set(t.id, { x, y });
  }
  return result;
}

export function ActiveTripsMap({
  trips,
  labels,
  nowIso,
  staleAfterMinutes = 30,
  delayThresholdMinutes = 15,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const located = useMemo(() => trips.filter(hasLocation), [trips]);
  const points = useMemo(
    () => project(located.map((t) => ({ id: t.id, lat: t.lat, lng: t.lng }))),
    [located],
  );

  const selected = trips.find((t) => t.id === selectedId) ?? null;

  function tone(trip: ActiveTripMapItem): "ok" | "late" | "none" {
    if (!hasLocation(trip)) return "none";
    const age = minutesSince(trip.lastUpdateAt, nowIso);
    if (age === null || age > staleAfterMinutes) return "none";
    if ((trip.delayMinutes ?? 0) >= delayThresholdMinutes) return "late";
    return "ok";
  }

  const toneClass: Record<"ok" | "late" | "none", string> = {
    ok: "bg-emerald-500 ring-emerald-200",
    late: "bg-red-500 ring-red-200",
    none: "bg-gray-400 ring-gray-200",
  };

  if (trips.length === 0) {
    return (
      <section aria-label={labels.title} className="rounded-lg border p-6">
        <h2 className="text-lg font-semibold">{labels.title}</h2>
        <p className="mt-2 text-sm text-gray-600">{labels.empty}</p>
      </section>
    );
  }

  return (
    <section aria-label={labels.title} className="rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{labels.title}</h2>
        <ul className="flex flex-wrap gap-3 text-xs text-gray-600">
          <li className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />
            {labels.legendOnTime}
          </li>
          <li className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-500" />
            {labels.legendDelayed}
          </li>
          <li className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-gray-400" />
            {labels.legendNoSignal}
          </li>
        </ul>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[2fr_1fr]">
        <div
          className="relative aspect-[4/3] w-full overflow-hidden rounded-md border bg-slate-50"
          role="group"
          aria-label={labels.selectTrip}
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full text-slate-200"
            aria-hidden="true"
          >
            {[20, 40, 60, 80].map((n) => (
              <g key={n}>
                <line x1={n} y1={0} x2={n} y2={100} stroke="currentColor" strokeWidth={0.3} />
                <line x1={0} y1={n} x2={100} y2={n} stroke="currentColor" strokeWidth={0.3} />
              </g>
            ))}
          </svg>

          {located.length === 0 ? (
            <p className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-gray-600">
              {labels.noLocation}
            </p>
          ) : null}

          {located.map((trip) => {
            const point = points.get(trip.id);
            if (!point) return null;
            const isSelected = trip.id === selectedId;
            return (
              <button
                key={trip.id}
                type="button"
                onClick={() => setSelectedId(isSelected ? null : trip.id)}
                aria-pressed={isSelected}
                aria-label={`${trip.reference} · ${trip.statusLabel}`}
                title={`${trip.reference} · ${trip.statusLabel}`}
                style={{ left: `${point.x}%`, top: `${point.y}%` }}
                className={`absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full ring-4 ${
                  toneClass[tone(trip)]
                } ${isSelected ? "scale-125 outline outline-2 outline-offset-2 outline-black" : ""}`}
              />
            );
          })}
        </div>

        <div className="space-y-3">
          {selected ? (
            <div className="rounded-md border bg-white p-3 text-sm">
              <p className="font-semibold">{selected.reference}</p>
              <p className="text-gray-600">{selected.routeLabel}</p>
              <p className="mt-1 text-xs text-gray-500">{selected.statusLabel}</p>
              <Link
                href={selected.href}
                className="mt-2 inline-block text-sm font-medium underline"
              >
                {labels.viewTrip}
              </Link>
            </div>
          ) : (
            <p className="text-sm text-gray-600">{labels.selectTrip}</p>
          )}

          <ul className="max-h-80 space-y-2 overflow-y-auto">
            {trips.map((trip) => {
              const age = minutesSince(trip.lastUpdateAt, nowIso);
              const stale = hasLocation(trip) && (age === null || age > staleAfterMinutes);
              const delay = trip.delayMinutes;
              const delayed = delay !== null && delay >= delayThresholdMinutes;
              return (
                <li key={trip.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(trip.id === selectedId ? null : trip.id)}
                    className={`w-full rounded-md border p-2 text-left text-sm ${
                      trip.id === selectedId ? "border-black" : ""
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium">{trip.reference}</span>
                      <span className="text-xs text-gray-500">{trip.statusLabel}</span>
                    </span>
                    <span className="block text-xs text-gray-600">{trip.routeLabel}</span>
                    {trip.carrierName ? (
                      <span className="block text-xs text-gray-500">
                        {labels.carrier}: {trip.carrierName}
                      </span>
                    ) : null}
                    <span className="mt-1 block text-xs text-gray-500">
                      {labels.lastUpdate}: {formatTimestamp(trip.lastUpdateAt)}
                      {hasLocation(trip) ? null : ` · ${labels.noSignal}`}
                      {stale ? ` · ${labels.staleSignal}` : null}
                    </span>
                    <span
                      className={`block text-xs ${delayed ? "font-medium text-red-600" : "text-gray-500"}`}
                    >
                      {labels.delay}:{" "}
                      {delay === null
                        ? "—"
                        : delayed
                          ? `${labels.delayed} ${formatDuration(delay)}`
                          : labels.onTime}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
