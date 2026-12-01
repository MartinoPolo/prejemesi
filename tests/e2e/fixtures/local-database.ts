import { expect } from '@playwright/test';
import postgres from 'postgres';
import { loadEnv } from 'vite';
import { resolveDatabaseUrl } from '../../../src/lib/config/runtime_environment.js';

const LOCAL_DATABASE_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The dev server's database URL, refusing anything but a local database. */
export function localDatabaseUrl(purpose: string): string {
	const databaseUrl = resolveDatabaseUrl({
		...loadEnv('development', process.cwd(), ''),
		...process.env,
	});
	if (databaseUrl === undefined || !LOCAL_DATABASE_HOSTNAMES.has(new URL(databaseUrl).hostname)) {
		throw new Error(`${purpose} on a local database only`);
	}
	return databaseUrl;
}

/**
 * Moves the share and the gifts' creation into the past so the post-share grace has closed,
 * instead of waiting out the real grace window.
 */
export async function expireShareGrace(wishlistPath: string): Promise<void> {
	const shortId = wishlistPath.split('/').at(-1);
	const database = postgres(
		localDatabaseUrl('Expiring the share grace rewrites share timestamps'),
		{ max: 1, connect_timeout: 5 },
	);
	try {
		const sharedWishlists = await database<{ id: string }[]>`
			update wishlist set shared_at = now() - interval '10 minutes'
			where short_id = ${shortId ?? ''} and shared_at is not null
			returning id
		`;
		expect(sharedWishlists).toHaveLength(1);
		const backdatedGifts = await database`
			update gift set created_at = now() - interval '20 minutes'
			where wishlist_id = ${sharedWishlists[0]!.id}
		`;
		expect(backdatedGifts.count).toBeGreaterThan(0);
	} finally {
		await database.end({ timeout: 5 });
	}
}
