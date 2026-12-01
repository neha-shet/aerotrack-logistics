import { useEffect, useState } from 'react';
import { Crosshair } from 'lucide-react';
import { isWithinBengaluru, type GeocodeSuggestion } from '@aerotrack/shared';
import { apiFetch, ApiClientError } from '../lib/api.ts';
import type { SelectedPoint } from './BengaluruPinMap.tsx';

function useDebouncedValue(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

export function AddressAutocompleteField({
  id,
  label,
  placeholder,
  value,
  selected,
  onTextChange,
  onSelect,
  allowCurrentLocation = false,
  onLocationError,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  selected: SelectedPoint | null;
  onTextChange: (text: string) => void;
  onSelect: (suggestion: GeocodeSuggestion) => void;
  allowCurrentLocation?: boolean;
  onLocationError?: (message: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<GeocodeSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const debounced = useDebouncedValue(value, 400);

  useEffect(() => {
    const q = debounced.trim();
    if (!open || q.length < 3 || (selected && selected.address === q)) {
      setSuggestions([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    apiFetch<{ suggestions: GeocodeSuggestion[] }>(
      `/api/v1/geocode/search?q=${encodeURIComponent(q)}`,
    )
      .then((res) => {
        if (!cancelled) setSuggestions(res.suggestions);
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [debounced, open, selected]);

  function handleUseCurrentLocation() {
    onLocationError?.(null);
    if (!('geolocation' in navigator)) {
      onLocationError?.('Location access is not supported by your browser.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          if (!isWithinBengaluru(latitude, longitude)) {
            onLocationError?.('Your current location appears to be outside Bengaluru.');
            return;
          }
          const res = await apiFetch<{ suggestion: GeocodeSuggestion }>(
            `/api/v1/geocode/reverse?lat=${latitude}&lng=${longitude}`,
          );
          onSelect(res.suggestion);
          setOpen(false);
        } catch (err) {
          onLocationError?.(
            err instanceof ApiClientError
              ? err.message
              : 'Could not look up your current Bengaluru address.',
          );
        } finally {
          setLocating(false);
        }
      },
      (geoErr) => {
        setLocating(false);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          onLocationError?.(
            'Location permission was denied. Please allow location access in your browser or enter a Bengaluru address manually.',
          );
        } else {
          onLocationError?.(
            'Could not determine your current location. Please enter a Bengaluru address manually.',
          );
        }
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  return (
    <div className="field-group autocomplete-wrap">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <label htmlFor={id} className="field-label">
          {label}
        </label>
        {allowCurrentLocation && (
          <button
            type="button"
            className="btn-link-action"
            onClick={handleUseCurrentLocation}
            disabled={locating}
            aria-label="Use my current location for pickup"
          >
            <Crosshair size={13} strokeWidth={2} />
            <span>{locating ? 'Locating…' : 'Use my current location'}</span>
          </button>
        )}
      </div>
      <input
        id={id}
        type="text"
        value={value}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
        onChange={(e) => {
          onTextChange(e.target.value);
          setOpen(true);
        }}
        placeholder={placeholder}
        className="field-input"
        autoComplete="off"
      />
      {open && value.trim().length >= 3 && (searching || suggestions.length > 0) && (
        <ul className="autocomplete-list" role="listbox" aria-label={`${label} suggestions`}>
          {searching && suggestions.length === 0 && (
            <li style={{ padding: '8px 12px', fontSize: '0.84rem', color: 'var(--color-ink-muted)' }}>
              Searching Bengaluru addresses…
            </li>
          )}
          {suggestions.map((item) => (
            <li key={`${item.address}-${item.lat}-${item.lng}`}>
              <button
                type="button"
                className="autocomplete-item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(item);
                  setOpen(false);
                }}
              >
                <span style={{ fontWeight: 500, fontSize: '0.88rem', color: 'var(--color-ink)' }}>
                  {item.label}
                </span>
                <span style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                  {item.address}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
