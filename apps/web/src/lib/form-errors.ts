import { ApiError } from './api';

export type FieldErrors = Record<string, string>;

/** The API's validation messages by field name; empty when the error isn't about a field. */
export function fieldErrors(err: unknown): FieldErrors {
  if (!(err instanceof ApiError) || err.code !== 'validation_error') return {};
  const issues = (err.details ?? []) as Array<{ path: string; message: string }>;
  const out: FieldErrors = {};
  for (const i of issues) if (i.path) out[i.path] ??= i.message;
  return out;
}
