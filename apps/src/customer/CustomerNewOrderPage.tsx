import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, Clock, MapPin, Package } from 'lucide-react';
import {
  PACKAGE_TYPES,
  formatIstTime,
  type GeocodeSuggestion,
  type Order,
  type PackageType,
  type RouteEstimate,
} from '@aerotrack/shared';
import { apiFetch, ApiClientError } from '../lib/api.ts';
import { formatInr, formatPackageType } from '../design-system/components.tsx';
import { BengaluruPinMap, type SelectedPoint } from './BengaluruPinMap.tsx';
import { AddressAutocompleteField } from './AddressAutocomplete.tsx';

export function CustomerNewOrderPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const initialState =
    (location.state as {
      pickupText?: string;
      dropText?: string;
      pickup?: SelectedPoint;
      drop?: SelectedPoint;
    } | null) ?? null;

  const [pickupText, setPickupText] = useState(
    initialState?.pickup?.address ?? initialState?.pickupText ?? '',
  );
  const [dropText, setDropText] = useState(
    initialState?.drop?.address ?? initialState?.dropText ?? '',
  );
  const [pickup, setPickup] = useState<SelectedPoint | null>(initialState?.pickup ?? null);
  const [drop, setDrop] = useState<SelectedPoint | null>(initialState?.drop ?? null);
  const [packageType, setPackageType] = useState<PackageType>('PARCEL');
  const [notes, setNotes] = useState('');

  const [estimate, setEstimate] = useState<RouteEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'New delivery — AeroTrack';
  }, []);

  // Fetch server-computed road distance, duration, INR fare, and ETA with backoff on OSRM failure
  useEffect(() => {
    if (!pickup || !drop) {
      setEstimate(null);
      setEstimateError(null);
      return;
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const runEstimate = () => {
      if (cancelled) return;
      setEstimating(true);
      apiFetch<{ estimate: RouteEstimate }>('/api/v1/orders/estimate', {
        method: 'POST',
        body: JSON.stringify({
          pickupLat: pickup.lat,
          pickupLng: pickup.lng,
          dropLat: drop.lat,
          dropLng: drop.lng,
          packageType,
        }),
      })
        .then((res) => {
          if (cancelled) return;
          setEstimate(res.estimate);
          setEstimateError(null);
          setEstimating(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setEstimate(null);
          setEstimating(false);
          if (err instanceof ApiClientError && err.code === 'ROUTE_UNAVAILABLE') {
            setEstimateError('Route unavailable, retrying');
            if (attempt < 3) {
              const backoffMs = Math.min(8000, 1500 * Math.pow(2, attempt));
              attempt += 1;
              retryTimer = setTimeout(runEstimate, backoffMs);
            }
          } else {
            setEstimateError(
              err instanceof ApiClientError
                ? err.message
                : 'Could not calculate route estimate right now.',
            );
          }
        });
    };

    runEstimate();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [pickup, drop, packageType]);

  async function handlePinDrag(which: 'pickup' | 'drop', lat: number, lng: number) {
    setMapNotice(null);
    try {
      const res = await apiFetch<{ suggestion: GeocodeSuggestion }>(
        `/api/v1/geocode/reverse?lat=${lat}&lng=${lng}`,
      );
      const updated: SelectedPoint = {
        address: res.suggestion.address,
        locality: res.suggestion.locality,
        lat: res.suggestion.lat,
        lng: res.suggestion.lng,
      };
      if (which === 'pickup') {
        setPickup(updated);
        setPickupText(updated.address);
      } else {
        setDrop(updated);
        setDropText(updated.address);
      }
    } catch (err) {
      setMapNotice(
        err instanceof ApiClientError
          ? err.message
          : 'Point must remain inside Bengaluru.',
      );
    }
  }

  const createOrderMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ order: Order }>('/api/v1/orders', {
        method: 'POST',
        body: JSON.stringify({
          pickupAddress: pickup!.address,
          pickupLat: pickup!.lat,
          pickupLng: pickup!.lng,
          dropAddress: drop!.address,
          dropLat: drop!.lat,
          dropLng: drop!.lng,
          packageType,
          notes: notes.trim() || undefined,
        }),
      }),
    onSuccess: ({ order }) => {
      if (order.deliveryOtp) {
        try {
          sessionStorage.setItem(`aerotrack_otp_${order.id}`, order.deliveryOtp);
        } catch {
          // Ignore storage quota errors
        }
      }
      void queryClient.invalidateQueries({ queryKey: ['customer', 'orders'] });
      navigate(`/customer/orders/${order.id}`, { replace: true });
    },
    onError: (err) => {
      setSubmitError(
        err instanceof ApiClientError
          ? err.message
          : 'Could not place your order. Please try again.',
      );
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    if (!pickup || !drop) {
      setSubmitError('Please select both pickup and drop-off addresses from Bengaluru suggestions.');
      return;
    }
    if (!estimate) {
      setSubmitError('Waiting for your Bengaluru route estimate before confirming.');
      return;
    }
    createOrderMutation.mutate();
  }

  return (
    <div className="stack-lg">
      <div>
        <Link
          to="/customer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: '0.88rem',
            fontWeight: 500,
            color: 'var(--color-ink-secondary)',
          }}
        >
          <ArrowLeft size={16} strokeWidth={2} />
          <span>Back to home</span>
        </Link>
      </div>

      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Create delivery</h1>
          <p className="page-subtitle">
            Enter Bengaluru pickup and drop-off addresses to see your exact distance, time, and fare.
          </p>
        </div>
      </div>

      <form className="stack-lg" onSubmit={handleSubmit} noValidate>
        <section className="card stack-md">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <MapPin size={18} strokeWidth={2} color="var(--color-primary)" />
            <h2 className="section-heading" style={{ margin: 0 }}>
              Addresses
            </h2>
          </div>

          <AddressAutocompleteField
            id="pickup-address"
            label="Pickup address"
            placeholder="Search a Bengaluru road or locality (min 3 characters)"
            value={pickupText}
            selected={pickup}
            allowCurrentLocation
            onLocationError={setMapNotice}
            onTextChange={(text) => {
              setPickupText(text);
              if (pickup && text !== pickup.address) setPickup(null);
            }}
            onSelect={(item) => {
              setPickup({
                address: item.address,
                locality: item.locality,
                lat: item.lat,
                lng: item.lng,
              });
              setPickupText(item.address);
              setMapNotice(null);
            }}
          />

          <AddressAutocompleteField
            id="drop-address"
            label="Drop-off address"
            placeholder="Search destination in Bengaluru (min 3 characters)"
            value={dropText}
            selected={drop}
            onTextChange={(text) => {
              setDropText(text);
              if (drop && text !== drop.address) setDrop(null);
            }}
            onSelect={(item) => {
              setDrop({
                address: item.address,
                locality: item.locality,
                lat: item.lat,
                lng: item.lng,
              });
              setDropText(item.address);
              setMapNotice(null);
            }}
          />

          {mapNotice && (
            <div className="alert-error" role="alert">
              <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{mapNotice}</span>
            </div>
          )}

          {(pickup || drop) && (
            <BengaluruPinMap
              pickup={pickup}
              drop={drop}
              onPinDrag={(which, lat, lng) => void handlePinDrag(which, lat, lng)}
              onOutOfBounds={(msg) => setMapNotice(msg)}
            />
          )}
        </section>

        <section className="card stack-md">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Package size={18} strokeWidth={2} color="var(--color-primary)" />
            <h2 className="section-heading" style={{ margin: 0 }}>
              Package details
            </h2>
          </div>

          <div className="field-group">
            <span className="field-label">Package type</span>
            <div className="package-grid" role="radiogroup" aria-label="Package type">
              {PACKAGE_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  role="radio"
                  aria-checked={packageType === type}
                  className={`package-option ${packageType === type ? 'selected' : ''}`}
                  onClick={() => setPackageType(type)}
                >
                  {formatPackageType(type)}
                </button>
              ))}
            </div>
          </div>

          <div className="field-group">
            <label htmlFor="delivery-notes" className="field-label">
              Delivery instructions (optional)
            </label>
            <textarea
              id="delivery-notes"
              className="field-textarea"
              placeholder="Gate number, floor, or recipient instructions"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={300}
            />
          </div>
        </section>

        {estimating && (
          <div className="card" aria-busy="true">
            <div className="skeleton" style={{ width: '65%', height: 22 }} />
          </div>
        )}

        {estimateError && (
          <div className="alert-error" role="alert">
            <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{estimateError}</span>
          </div>
        )}

        {estimate && !estimating && (
          <section className="estimate-banner" aria-label="Delivery estimate">
            <div>
              <div style={{ fontSize: '0.82rem', color: 'var(--color-primary)', fontWeight: 500 }}>
                Estimated delivery fare
              </div>
              <div
                style={{
                  fontSize: '1.15rem',
                  fontWeight: 700,
                  color: 'var(--color-ink)',
                  marginTop: 2,
                }}
              >
                {estimate.distanceKm} km · about {estimate.durationMin} min · {formatInr(estimate.priceInr)}
              </div>
              {estimate.estimatedArrivalIso && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: '0.82rem',
                    color: 'var(--color-ink-secondary)',
                    marginTop: 4,
                  }}
                >
                  <Clock size={14} strokeWidth={2} />
                  <span>Estimated arrival around {formatIstTime(estimate.estimatedArrivalIso)}</span>
                </div>
              )}
            </div>
          </section>
        )}

        {submitError && (
          <div className="alert-error" role="alert">
            <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{submitError}</span>
          </div>
        )}

        <button
          type="submit"
          className="btn btn-primary btn-lg btn-full"
          disabled={!pickup || !drop || !estimate || estimating || createOrderMutation.isPending}
        >
          {createOrderMutation.isPending
            ? 'Placing order…'
            : estimate
              ? `Confirm delivery · ${formatInr(estimate.priceInr)}`
              : 'Confirm delivery'}
        </button>
      </form>
    </div>
  );
}
