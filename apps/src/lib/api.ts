import type { ApiErrorResponse } from '@aerotrack/shared';

const API_BASE = import.meta.env.VITE_API_URL || '';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, body: ApiErrorResponse) {
    super(body.message || 'Request failed');
    this.name = 'ApiClientError';
    this.status = status;
    this.code = body.code || 'REQUEST_FAILED';
    this.details = body.details;
  }
}

let refreshInFlight: Promise<boolean> | null = null;

async function attemptTokenRefresh(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
      },
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipRefresh?: boolean } = {},
): Promise<T> {
  const { skipRefresh, headers, ...rest } = options;
  const doRequest = () =>
    fetch(`${API_BASE}${path}`, {
      ...rest,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(headers || {}),
      },
    });

  let res = await doRequest();

  if (
    res.status === 401 &&
    !skipRefresh &&
    !path.startsWith('/api/v1/auth/login') &&
    !path.startsWith('/api/v1/auth/signup') &&
    !path.startsWith('/api/v1/auth/refresh')
  ) {
    const refreshed = await attemptTokenRefresh();
    if (refreshed) {
      res = await doRequest();
    }
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    throw new ApiClientError(
      res.status,
      (data as ApiErrorResponse) ?? {
        code: 'HTTP_ERROR',
        message: 'Something went wrong. Please try again.',
      },
    );
  }

  return data as T;
}
