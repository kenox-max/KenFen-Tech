import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LocateFixed, MapPin, MapPinOff, RefreshCw } from 'lucide-react';
import { LocationStatus } from '../types/platform.ts';

export interface CapturedLocationPayload {
  lat: number;
  lng: number;
  accuracyMeters: number;
  capturedAt: string;
  status: LocationStatus;
}

interface LocationTrackerCardProps {
  initialLocation?: {
    lat: number;
    lng: number;
    accuracyMeters: number;
    capturedAt: string;
    status: LocationStatus;
  } | null;
  autoCapture?: boolean;
  onLocationCaptured: (loc: CapturedLocationPayload) => void | Promise<void>;
  onLocationClosed?: (status: 'disabled' | 'unavailable') => void | Promise<void>;
  title?: string;
}

export function LocationTrackerCard({
  initialLocation,
  autoCapture = true,
  onLocationCaptured,
  onLocationClosed,
  title = 'Device Location Tracking',
}: LocationTrackerCardProps) {
  const hasSavedCoords = Boolean(initialLocation?.capturedAt && initialLocation.status === 'captured');
  const [state, setState] = useState<'idle' | 'checking' | 'captured' | 'closed' | 'unsupported'>(
    hasSavedCoords ? 'captured' : 'idle',
  );
  const [coords, setCoords] = useState<{
    lat: number;
    lng: number;
    accuracyMeters: number;
    capturedAt: string;
  } | null>(
    hasSavedCoords && initialLocation
      ? {
          lat: initialLocation.lat,
          lng: initialLocation.lng,
          accuracyMeters: initialLocation.accuracyMeters,
          capturedAt: initialLocation.capturedAt,
        }
      : null,
  );
  const [promptMessage, setPromptMessage] = useState<string>('');

  const onCapturedRef = useRef(onLocationCaptured);
  const onClosedRef = useRef(onLocationClosed);
  const hasAutoRunRef = useRef(false);
  const initialLocationRef = useRef(initialLocation);

  useEffect(() => {
    onCapturedRef.current = onLocationCaptured;
  }, [onLocationCaptured]);

  useEffect(() => {
    onClosedRef.current = onLocationClosed;
  }, [onLocationClosed]);

  useEffect(() => {
    initialLocationRef.current = initialLocation;
    if (initialLocation?.capturedAt && initialLocation.status === 'captured') {
      setCoords({
        lat: initialLocation.lat,
        lng: initialLocation.lng,
        accuracyMeters: initialLocation.accuracyMeters,
        capturedAt: initialLocation.capturedAt,
      });
      setState('captured');
    }
  }, [
    initialLocation?.accuracyMeters,
    initialLocation?.capturedAt,
    initialLocation?.lat,
    initialLocation?.lng,
    initialLocation?.status,
  ]);

  const capturePosition = useCallback(async () => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setState('unsupported');
      setPromptMessage('Location services are not available on this browser or device.');
      await onClosedRef.current?.('unavailable');
      return;
    }

    setState('checking');
    setPromptMessage('');

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const capturedAt = new Date().toISOString();
        const payload: CapturedLocationPayload = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyMeters: Math.round(pos.coords.accuracy || 0),
          capturedAt,
          status: 'captured',
        };
        setCoords({
          lat: payload.lat,
          lng: payload.lng,
          accuracyMeters: payload.accuracyMeters,
          capturedAt: payload.capturedAt,
        });
        setState('captured');
        await onCapturedRef.current(payload);
      },
      async (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setState('closed');
          setPromptMessage(
            'Your location access is closed or blocked. Please open your phone Location (GPS) settings, allow location access for this browser, and tap Retry Location.',
          );
          await onClosedRef.current?.('disabled');
        } else {
          setState('closed');
          setPromptMessage(
            'Your phone location appears turned off or unavailable. Please turn on Location (GPS) on your device and tap Retry Location.',
          );
          await onClosedRef.current?.('disabled');
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000,
      },
    );
  }, []);

  useEffect(() => {
    if (!autoCapture || hasAutoRunRef.current) return;
    hasAutoRunRef.current = true;

    const existing = initialLocationRef.current;
    if (existing?.status === 'captured' && existing.capturedAt) {
      const ageMs = Date.now() - Date.parse(existing.capturedAt);
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 10 * 60 * 1000) {
        return;
      }
    }

    let cancelled = false;

    async function checkAndTrack() {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        if (!cancelled) {
          setState('unsupported');
          setPromptMessage('Location services are not supported in this browser.');
        }
        return;
      }

      if ('permissions' in navigator && typeof navigator.permissions?.query === 'function') {
        try {
          const perm = await navigator.permissions.query({ name: 'geolocation' });
          if (cancelled) return;
          if (perm.state === 'denied') {
            setState('closed');
            setPromptMessage(
              'Location is currently turned off or blocked in your browser. Please open your device Location settings, allow permission, and tap Retry Location.',
            );
            await onClosedRef.current?.('disabled');
            return;
          }
        } catch {
          // Permissions API may not support geolocation query in all browsers; proceed directly
        }
      }

      if (!cancelled) {
        await capturePosition();
      }
    }

    void checkAndTrack();
    return () => {
      cancelled = true;
    };
  }, [autoCapture, capturePosition]);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {state === 'captured' ? (
            <MapPin className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : state === 'closed' || state === 'unsupported' ? (
            <MapPinOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          ) : (
            <LocateFixed className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
          )}
          <div>
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {state === 'captured'
                ? 'Device location is open and coordinates have been captured.'
                : state === 'checking'
                  ? 'Checking if your phone or browser location is open...'
                  : 'Open your phone Location (GPS) to verify regional campaign eligibility.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={state === 'checking'}
          onClick={() => void capturePosition()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${state === 'checking' ? 'animate-spin' : ''}`} />
          <span>{state === 'captured' ? 'Refresh Location' : 'Enable / Retry Location'}</span>
        </button>
      </div>

      {state === 'captured' && coords && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 px-3 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono tabular-nums text-emerald-900 dark:text-emerald-200">
            {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)} · Accuracy ±{coords.accuracyMeters}m
          </span>
          <span className="font-mono text-slate-500 dark:text-slate-400">
            Captured {new Date(coords.capturedAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
          </span>
        </div>
      )}

      {(state === 'closed' || state === 'unsupported') && promptMessage && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-3 space-y-1.5 text-xs text-amber-900 dark:text-amber-200">
          <p className="font-semibold">Please open your device Location</p>
          <p>{promptMessage}</p>
        </div>
      )}
    </div>
  );
}
