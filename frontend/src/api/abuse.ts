import type { ApiClient } from './client';
import { isApiError } from './errors';

/** AbuseVerificationRequest; a script load failure sends an empty token for the server to judge. */
export interface AbuseVerificationRequest {
  turnstileToken: string;
}

/** Authenticated, 204 with no body. A Turnstile token is single-use: never automatically retry this call. */
export function verifyClickAbuse(client: ApiClient, turnstileToken: string, signal?: AbortSignal): Promise<void> {
  return client.request<void>('/abuse/verification', { method: 'POST', body: { turnstileToken }, signal });
}

export function requiresClickVerification(error: unknown): boolean {
  return isApiError(error) && error.status === 403 && error.code === 'ABUSE_VERIFICATION_REQUIRED';
}

export function isScoreRestoring(error: unknown): boolean {
  return isApiError(error) && error.kind === 'http' && error.status === 503 && error.code === 'RESTORE_SCORE_RESTORING';
}

const CLICK_LIMIT_CODES: ReadonlySet<string | null | undefined> = new Set([
  'CLICK_TOO_FREQUENT', 'CLICK_COUNT_EXCEEDED', 'CLICK_SUSTAINED_HIGH_RATE', 'CLICK_SHORT_INTERVAL',
]);

/**
 * The server refused this batch as too fast (ClickActionGuard): 429, or 400 for CLICK_SHORT_INTERVAL. It applied no
 * score and flagged the member, so the batch is dropped and clicking resumes after a bot check.
 */
export function isClickLimitError(error: unknown): boolean {
  return isApiError(error) && CLICK_LIMIT_CODES.has(error.code);
}
