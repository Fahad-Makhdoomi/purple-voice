import rateLimit from 'express-rate-limit';
import { env } from '../config/env';

const common = {
  standardHeaders: 'draft-7' as const,
  legacyHeaders: false,
  skip: () => env.isTest,
  message: { error: { code: 'rate_limited', message: 'Too many requests, slow down' } },
};

/** Sign-in, sign-up and password reset: slows credential stuffing. */
export const authLimiter = rateLimit({ ...common, windowMs: 15 * 60 * 1000, limit: 30 });

/** Public forms (contact sales). */
export const formLimiter = rateLimit({ ...common, windowMs: 60 * 60 * 1000, limit: 10 });

/** Lead and WhatsApp webhooks, per token: generous for real traffic, a ceiling for floods. */
export const hookLimiter = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  limit: 300,
  keyGenerator: (req) => req.path.split('/')[2] ?? req.ip ?? 'anon',
});

/** Developer API, per key or IP. */
export const apiLimiter = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  limit: 120,
  keyGenerator: (req) => req.apiKeyId ?? req.ip ?? 'anon',
});

/** AI assistant: each message costs model tokens. */
export const assistantLimiter = rateLimit({
  ...common,
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => req.workspaceId ?? req.ip ?? 'anon',
});

/** KYC documents: enough for retries and replacements, not for filling the disk. */
export const kycUploadLimiter = rateLimit({
  ...common,
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => req.workspaceId ?? req.ip ?? 'anon',
});

/** Website analytics beacons: a busy reader still fits; a flood doesn't fill the table. */
export const collectLimiter = rateLimit({ ...common, windowMs: 60 * 1000, limit: 60 });

/** Voice samples in the agent builder: cached after the first play, so this only stops floods. */
export const voicePreviewLimiter = rateLimit({
  ...common,
  windowMs: 60 * 60 * 1000,
  limit: 300,
  keyGenerator: (req) => req.workspaceId ?? req.ip ?? 'anon',
});
