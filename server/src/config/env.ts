import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z
    .string()
    .default('postgres://postgres:postgrespassword@localhost:5432/aerotrack'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_REFRESH_SECRET: z.string().optional(),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  OSRM_BASE_URL: z.string().url().default('https://router.project-osrm.org'),
  NOMINATIM_BASE_URL: z.string().url().default('https://nominatim.openstreetmap.org'),
  VITE_MAP_TILE_URL: z.string().optional(),
  API_ORIGIN: z.string().optional(),
  TRUST_PROXY: z.string().optional(),
  SERVE_STATIC: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
});

export class AuthConfigurationError extends Error {
  readonly code = 'AUTH_CONFIGURATION_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'AuthConfigurationError';
  }
}

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  clientOrigin: string;
  databaseUrl: string;
  redisUrl: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  jwtAccessTtl: string;
  jwtRefreshTtl: string;
  cookieSecure: boolean;
  osrmBaseUrl: string;
  nominatimBaseUrl: string;
  mapTileOrigin: string;
  apiOrigin: string | null;
  trustProxy: boolean | number;
  serveStatic: boolean;
}

const DEV_ACCESS_FALLBACK = 'aerotrack-dev-access-secret-do-not-use-in-prod-32chars';
const DEV_REFRESH_FALLBACK = 'aerotrack-dev-refresh-secret-do-not-use-in-prod-32chars';

function extractOriginSafe(rawUrl: string | undefined, fallback: string): string {
  if (!rawUrl) return fallback;
  try {
    const sanitized = rawUrl.replace(/\{s\}/g, 'a').replace(/\{[zxyr]\}/g, '0');
    const origin = new URL(sanitized).origin;
    if (rawUrl.includes('{s}.')) {
      return origin.replace('://a.', '://*.');
    }
    return origin;
  } catch {
    return fallback;
  }
}

export function loadConfig(rawEnv: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(rawEnv);

  const accessSecret = parsed.JWT_ACCESS_SECRET?.trim() ?? '';
  const refreshSecret = parsed.JWT_REFRESH_SECRET?.trim() ?? '';

  if (parsed.NODE_ENV === 'production') {
    if (accessSecret.length < 32) {
      throw new AuthConfigurationError(
        'FATAL_SECURITY_ERROR: JWT_ACCESS_SECRET must be at least 32 non-whitespace characters in production.',
      );
    }
    if (refreshSecret.length < 32) {
      throw new AuthConfigurationError(
        'FATAL_SECURITY_ERROR: JWT_REFRESH_SECRET must be at least 32 non-whitespace characters in production.',
      );
    }
    if (accessSecret === refreshSecret) {
      throw new AuthConfigurationError(
        'FATAL_SECURITY_ERROR: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production.',
      );
    }
  }

  const trustProxy =
    parsed.TRUST_PROXY !== undefined
      ? parsed.TRUST_PROXY === 'true' || parsed.TRUST_PROXY === '1'
        ? 1
        : false
      : parsed.NODE_ENV === 'production'
        ? 1
        : false;

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    clientOrigin: parsed.CLIENT_ORIGIN,
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    jwtAccessSecret: accessSecret || DEV_ACCESS_FALLBACK,
    jwtRefreshSecret: refreshSecret || DEV_REFRESH_FALLBACK,
    jwtAccessTtl: parsed.JWT_ACCESS_TTL,
    jwtRefreshTtl: parsed.JWT_REFRESH_TTL,
    cookieSecure: parsed.NODE_ENV === 'production' ? true : parsed.COOKIE_SECURE,
    osrmBaseUrl: parsed.OSRM_BASE_URL,
    nominatimBaseUrl: parsed.NOMINATIM_BASE_URL,
    mapTileOrigin: extractOriginSafe(parsed.VITE_MAP_TILE_URL, 'https://tile.openstreetmap.org'),
    apiOrigin: parsed.API_ORIGIN?.trim() || null,
    trustProxy,
    serveStatic: parsed.NODE_ENV === 'production' || parsed.SERVE_STATIC,
  };
}

export const config = loadConfig();
