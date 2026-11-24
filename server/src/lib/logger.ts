import pino from 'pino';
import { config } from '../config/env.ts';

export const logger = pino({
  level: config.nodeEnv === 'test' ? 'silent' : config.nodeEnv === 'production' ? 'info' : 'debug',
  redact: ['req.headers.cookie', 'req.headers.authorization', 'password', 'passwordHash'],
});
