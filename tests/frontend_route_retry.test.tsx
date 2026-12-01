// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Order } from '@aerotrack/shared';

const { polylineSpy, mockMapInstance, apiFetchMock } = vi.hoisted(() => ({
  polylineSpy: vi.fn(() => ({
    addTo: () => ({ remove: vi.fn() }),
    remove: vi.fn(),
  })),
  mockMapInstance: {
    on: vi.fn(),
    remove: vi.fn(),
    invalidateSize: vi.fn(),
    fitBounds: vi.fn(),
    setView: vi.fn(),
  },
  apiFetchMock: vi.fn(),
}));

vi.mock('leaflet', () => ({
  default: {
    latLngBounds: vi.fn(() => ({ pad: vi.fn(() => ({})) })),
    map: vi.fn(() => mockMapInstance),
    tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
    divIcon: vi.fn(() => ({})),
    marker: vi.fn(() => ({
      addTo: vi.fn().mockReturnThis(),
      on: vi.fn().mockReturnThis(),
      remove: vi.fn(),
      setLatLng: vi.fn(),
      setZIndexOffset: vi.fn(),
      setIcon: vi.fn(),
      bindTooltip: vi.fn(),
    })),
    polyline: polylineSpy,
  },
}));

vi.mock('../apps/src/lib/socket.ts', () => ({
  useLiveOrderTracking: vi.fn(() => ({
    connectionState: 'connected',
    socketRef: { current: null },
  })),
}));

vi.mock('../apps/src/lib/api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/src/lib/api.ts')>();
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetchMock(...args),
  };
});

import { CustomerOrderDetailPage } from '../apps/src/customer/CustomerOrderDetailPage.tsx';

function makeOrder(routeCoordinates: [number, number][] | null): Order {
  return {
    id: '20000000-0000-4000-8000-000000000001',
    orderNumber: 'AT-BLR-1001',
    customerId: 'cust-1',
    driverId: 'drv-1',
    hubId: 'hub-1',
    status: 'IN_TRANSIT',
    packageType: 'PARCEL',
    notes: null,
    pickupAddress: '100 Feet Road, Indiranagar, Bengaluru',
    pickupLat: 12.9784,
    pickupLng: 77.6408,
    dropAddress: 'Koramangala 4th Block, Bengaluru',
    dropLat: 12.9352,
    dropLng: 77.6245,
    distanceKm: 5.4,
    estimatedDurationMin: 18,
    priceInr: 140,
    driverPayoutInr: 105,
    driverName: 'Arjun Rao',
    driverPhone: '+91 98450 11111',
    driverVehicleType: 'TWO_WHEELER',
    driverVehicleNumber: 'KA-03-MJ-4821',
    assignedAt: new Date().toISOString(),
    pickedUpAt: new Date().toISOString(),
    deliveredAt: null,
    cancelledAt: null,
    cancellationReason: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    routeCoordinates,
    events: [],
    latestDriverPosition: {
      driverId: 'drv-1',
      orderId: '20000000-0000-4000-8000-000000000001',
      lat: 12.9718,
      lng: 77.638,
      speedKmh: 28,
      headingDeg: 180,
      timestamp: new Date().toISOString(),
      etaMin: 18,
      remainingKm: 4.1,
    },
  };
}

describe('CustomerOrderDetailPage — OSRM Route Unavailable & Retry', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows "Route unavailable, retrying", hides ETA, draws no straight line, and recovers when OSRM returns', async () => {
    let callCount = 0;
    apiFetchMock.mockImplementation(async () => {
      callCount += 1;
      if (callCount === 1) {
        return { order: makeOrder([]) };
      }
      return {
        order: makeOrder([
          [12.9784, 77.6408],
          [12.9612, 77.6382],
          [12.9352, 77.6245],
        ]),
      };
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/customer/orders/20000000-0000-4000-8000-000000000001']}>
          <Routes>
            <Route path="/customer/orders/:id" element={<CustomerOrderDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // 1. Initial state: route unavailable, ETA hidden, no polyline drawn
    await waitFor(() => {
      expect(screen.getByText('Route unavailable, retrying')).toBeTruthy();
    });
    expect(screen.queryByText(/Arriving in/i)).toBeNull();
    expect(polylineSpy).not.toHaveBeenCalled();

    // 2. Retry fires after 2s backoff and recovers when OSRM route returns
    await waitFor(
      () => {
        expect(callCount).toBeGreaterThanOrEqual(2);
        expect(screen.queryByText('Route unavailable, retrying')).toBeNull();
        expect(screen.getByText('Arriving in 18 min')).toBeTruthy();
        expect(polylineSpy).toHaveBeenCalled();
      },
      { timeout: 5000 },
    );
  });
});
