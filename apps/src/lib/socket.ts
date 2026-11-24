import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import type { GeofencePromptEvent, LiveDriverPosition } from '@aerotrack/shared';
import { useAuth } from '../auth/AuthContext.tsx';

const SOCKET_URL = import.meta.env.VITE_API_URL || '';

export type SocketConnectionState = 'connected' | 'reconnecting' | 'disconnected';

/**
 * Connects an authenticated Socket.IO session for the active user and refreshes
 * role-scoped React Query caches when order or availability events arrive.
 * All screens remain fully functional on manual refresh if the socket drops.
 */
export function useRealtimeSync(orderId?: string) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!user || user.mustChangePassword) return;

    const socket: Socket = io(SOCKET_URL, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });

    if (orderId) {
      socket.on('connect', () => {
        socket.emit('order:join', { orderId });
      });
    }

    const invalidateOrders = (payload?: { orderId?: string }) => {
      void queryClient.invalidateQueries({ queryKey: ['customer', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['driver', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'drivers'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'live-fleet'] });
      if (payload?.orderId) {
        void queryClient.invalidateQueries({ queryKey: ['order', payload.orderId] });
      }
      if (orderId) {
        void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      }
    };

    socket.on('order:created', invalidateOrders);
    socket.on('order:assigned', invalidateOrders);
    socket.on('order:updated', invalidateOrders);
    socket.on('driver:availability', () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'drivers'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'eligible-drivers'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'live-fleet'] });
    });

    return () => {
      if (orderId) {
        socket.emit('order:leave', { orderId });
      }
      socket.disconnect();
    };
  }, [user, orderId, queryClient]);
}

/**
 * Live order tracking hook for Customer & Driver detail pages.
 * - Joins `order:<id>` on connect & reconnect
 * - Applies `latestDriverPosition` immediately on join/reconnect from Redis
 * - Refetches order state on reconnect
 * - Surfaces `connectionState` ('connected' | 'reconnecting' | 'disconnected')
 */
export function useLiveOrderTracking(
  orderId: string | null | undefined,
  options: {
    enabled: boolean;
    onPosition: (pos: LiveDriverPosition) => void;
    onGeofence?: (ev: GeofencePromptEvent) => void;
  },
) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [connectionState, setConnectionState] = useState<SocketConnectionState>('connected');
  const socketRef = useRef<Socket | null>(null);

  const onPositionRef = useRef(options.onPosition);
  onPositionRef.current = options.onPosition;
  const onGeofenceRef = useRef(options.onGeofence);
  onGeofenceRef.current = options.onGeofence;

  useEffect(() => {
    if (!user || user.mustChangePassword || !orderId || !options.enabled) {
      setConnectionState('connected');
      return;
    }

    let everConnected = false;
    const socket: Socket = io(SOCKET_URL, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 12000,
    });
    socketRef.current = socket;

    const joinOrderRoom = () => {
      socket.emit(
        'order:join',
        { orderId },
        (ack?: { ok: boolean; latestDriverPosition?: LiveDriverPosition | null }) => {
          if (ack?.ok && ack.latestDriverPosition) {
            onPositionRef.current(ack.latestDriverPosition);
          }
        },
      );
    };

    socket.on('connect', () => {
      setConnectionState('connected');
      joinOrderRoom();
      if (everConnected) {
        // Refetch authoritative server state after a socket reconnect
        void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      }
      everConnected = true;
    });

    socket.on('disconnect', () => {
      setConnectionState('reconnecting');
    });

    socket.io.on('reconnect_attempt', () => {
      setConnectionState('reconnecting');
    });

    socket.on('driver:location:update', (pos: LiveDriverPosition) => {
      if (pos.orderId === orderId) {
        onPositionRef.current(pos);
      }
    });

    socket.on('order:geofence', (ev: GeofencePromptEvent) => {
      if (ev.orderId === orderId) {
        onGeofenceRef.current?.(ev);
      }
    });

    const handleOrderChange = (payload?: { orderId?: string }) => {
      if (!payload?.orderId || payload.orderId === orderId) {
        void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
        void queryClient.invalidateQueries({ queryKey: ['customer', 'orders'] });
        void queryClient.invalidateQueries({ queryKey: ['driver', 'orders'] });
      }
    };

    socket.on('order:updated', handleOrderChange);
    socket.on('order:assigned', handleOrderChange);

    return () => {
      socket.emit('order:leave', { orderId });
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user, orderId, options.enabled, queryClient]);

  return { connectionState, socketRef };
}

/**
 * Live fleet socket hook for Admin Live Map (`/admin/live-map`),
 * listening on the authenticated `admin:all` room.
 */
export function useAdminLiveFleetSocket(handlers: {
  onDriverLocation: (pos: LiveDriverPosition) => void;
  onFleetChange: () => void;
}) {
  const { user } = useAuth();
  const [connectionState, setConnectionState] = useState<SocketConnectionState>('connected');
  const onLocRef = useRef(handlers.onDriverLocation);
  onLocRef.current = handlers.onDriverLocation;
  const onChangeRef = useRef(handlers.onFleetChange);
  onChangeRef.current = handlers.onFleetChange;

  useEffect(() => {
    if (!user || user.role !== 'ADMIN' || user.mustChangePassword) return;
    let everConnected = false;

    const socket: Socket = io(SOCKET_URL, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 12000,
    });

    socket.on('connect', () => {
      setConnectionState('connected');
      socket.emit('admin:join');
      if (everConnected) {
        onChangeRef.current();
      }
      everConnected = true;
    });

    socket.on('disconnect', () => setConnectionState('reconnecting'));
    socket.io.on('reconnect_attempt', () => setConnectionState('reconnecting'));

    socket.on('driver:location:update', (pos: LiveDriverPosition) => {
      onLocRef.current(pos);
    });
    socket.on('driver:availability', () => onChangeRef.current());
    socket.on('order:created', () => onChangeRef.current());
    socket.on('order:assigned', () => onChangeRef.current());
    socket.on('order:updated', () => onChangeRef.current());

    return () => {
      socket.disconnect();
    };
  }, [user]);

  return { connectionState };
}
