import { describe, expect, it } from 'vitest';
import { guardPageUnload } from './page_unload_guard.js';

function dispatchBeforeUnload(): Event {
	const event = new Event('beforeunload', { cancelable: true });
	window.dispatchEvent(event);
	return event;
}

describe('guardPageUnload', () => {
	it('asks to confirm leaving while the guard holds', () => {
		const stopGuarding = guardPageUnload(() => true);
		try {
			expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
		} finally {
			stopGuarding();
		}
	});

	it('lets the page unload while the guard does not hold', () => {
		const stopGuarding = guardPageUnload(() => false);
		try {
			expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
		} finally {
			stopGuarding();
		}
	});

	it('stops guarding once cleaned up', () => {
		const stopGuarding = guardPageUnload(() => true);
		stopGuarding();

		expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
	});
});
