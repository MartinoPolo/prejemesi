import { dev } from '$app/environment';
import { env } from '$env/dynamic/private';
import { reportOperationalFailure } from '$lib/observability/operational_failures.js';

const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_DEVELOPMENT_SECRET_KEY = '1x0000000000000000000000000000000AA';
const TURNSTILE_TOKEN_MAX_LENGTH = 2_048;

type TurnstileFailureReason =
	| 'missing'
	| 'invalid'
	| 'expired_or_replayed'
	| 'unavailable'
	| 'configuration';

export type TurnstileVerificationResult =
	| { success: true }
	| { success: false; reason: TurnstileFailureReason };

interface VerifyTurnstileTokenOptions {
	token: string | null | undefined;
	secretKey?: string;
	fetcher?: typeof fetch;
	isDevelopment?: boolean;
	timeoutMs?: number;
}

interface TurnstileSiteverifyResponse {
	success: boolean;
	errorCodes: string[];
}

function parseSiteverifyResponse(body: unknown): TurnstileSiteverifyResponse | null {
	if (body === null || typeof body !== 'object' || Array.isArray(body)) {
		return null;
	}
	const reportedErrorCodes: unknown = 'error-codes' in body ? body['error-codes'] : undefined;
	return {
		success: 'success' in body && body.success === true,
		errorCodes: Array.isArray(reportedErrorCodes)
			? reportedErrorCodes.filter((code): code is string => typeof code === 'string')
			: [],
	};
}

export function getTurnstileSecretKey(
	isDevelopment = dev,
	configuredSecretKey = env.TURNSTILE_SECRET_KEY,
) {
	if (configuredSecretKey !== undefined && configuredSecretKey !== '') {
		return configuredSecretKey;
	}
	return isDevelopment ? TURNSTILE_DEVELOPMENT_SECRET_KEY : '';
}

export async function verifyTurnstileToken({
	token,
	isDevelopment = dev,
	secretKey = getTurnstileSecretKey(isDevelopment),
	fetcher = fetch,
	timeoutMs = 5_000,
}: VerifyTurnstileTokenOptions): Promise<TurnstileVerificationResult> {
	if (!secretKey) {
		reportOperationalFailure('turnstile', 'missing_configuration');
		return { success: false, reason: 'configuration' };
	}
	if (token == null || token.trim() === '') {
		return { success: false, reason: 'missing' };
	}
	if (token.length > TURNSTILE_TOKEN_MAX_LENGTH) {
		return { success: false, reason: 'invalid' };
	}

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetcher(TURNSTILE_SITEVERIFY_URL, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ secret: secretKey, response: token }),
			signal: controller.signal,
		});
		if (!response.ok) {
			reportOperationalFailure('turnstile', 'provider_unavailable');
			return { success: false, reason: 'unavailable' };
		}

		const result = parseSiteverifyResponse(await response.json());
		if (result === null) {
			reportOperationalFailure('turnstile', 'invalid_provider_response');
			return { success: false, reason: 'unavailable' };
		}
		if (result.success) {
			return { success: true };
		}

		const { errorCodes } = result;
		if (
			errorCodes.includes('missing-input-secret') ||
			errorCodes.includes('invalid-input-secret') ||
			errorCodes.includes('bad-request')
		) {
			reportOperationalFailure('turnstile', 'invalid_configuration');
			return { success: false, reason: 'configuration' };
		}
		if (errorCodes.includes('internal-error')) {
			reportOperationalFailure('turnstile', 'provider_unavailable');
			return { success: false, reason: 'unavailable' };
		}
		if (errorCodes.includes('timeout-or-duplicate')) {
			return { success: false, reason: 'expired_or_replayed' };
		}
		return { success: false, reason: 'invalid' };
	} catch {
		reportOperationalFailure('turnstile', 'provider_unavailable');
		return { success: false, reason: 'unavailable' };
	} finally {
		clearTimeout(timeout);
	}
}
