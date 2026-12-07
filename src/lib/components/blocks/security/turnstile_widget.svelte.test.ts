import { render } from 'vitest-browser-svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/public', () => ({ env: { PUBLIC_TURNSTILE_SITE_KEY: 'test-site-key' } }));

const { default: TurnstileWidget } = await import('./TurnstileWidget.svelte');

// A preloaded `window.turnstile` stands in for the Cloudflare script, so no test hits the network.
const renderChallenge = vi.fn(() => 'widget-1');

beforeEach(() => {
	renderChallenge.mockClear();
	vi.stubGlobal('turnstile', { render: renderChallenge, reset: vi.fn(), remove: vi.fn() });
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('TurnstileWidget with a configured site key', () => {
	it('renders the challenge while it is available', async () => {
		const screen = render(TurnstileWidget, { unavailable: false });

		await expect.poll(() => renderChallenge.mock.calls.length).toBe(1);
		expect(renderChallenge).toHaveBeenCalledWith(
			screen.container.firstElementChild,
			expect.objectContaining({ sitekey: 'test-site-key' }),
		);
	});

	it('stays unavailable when remounted after an earlier load failure', async () => {
		const screen = render(TurnstileWidget, { unavailable: true });
		await tick();

		expect(screen.container.firstElementChild).toBeNull();
		expect(renderChallenge).not.toHaveBeenCalled();
	});
});
