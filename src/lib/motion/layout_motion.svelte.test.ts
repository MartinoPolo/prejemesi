import { describe, expect, it, vi } from 'vitest';
import { createIdentityLayoutMotion, LAYOUT_GIFT_MOTION_LIMIT } from './layout_motion.js';

function gift(id: string, rect: Partial<DOMRect> = {}) {
	const element = document.createElement('div');
	element.dataset.giftItem = '';
	element.dataset.giftId = id;
	document.body.append(element);
	vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
		left: 10,
		top: 10,
		right: 110,
		bottom: 110,
		width: 100,
		height: 100,
		x: 10,
		y: 10,
		toJSON: () => ({}),
		...rect,
	});
	return element;
}

function animation() {
	return { cancel: vi.fn() } as unknown as Animation;
}

describe('identity layout motion', () => {
	it('does not FLIP zero-size, inserted, or removed gift identities', async () => {
		const animate = vi.fn(() => animation());
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });
		const stable = gift('stable');
		const removed = gift('removed');
		const hidden = gift('hidden', { width: 0, height: 0, right: 10, bottom: 10 });
		for (const element of [stable, removed, hidden]) {
			Object.defineProperty(element, 'animate', { value: animate });
		}
		const before = motion.capture(document.body);

		removed.remove();
		vi.mocked(hidden.getBoundingClientRect).mockReturnValue({
			...stable.getBoundingClientRect(),
			left: 200,
			top: 200,
			x: 200,
			y: 200,
			right: 300,
			bottom: 300,
		});
		const inserted = gift('inserted', { left: 200, top: 200, x: 200, y: 200 });
		Object.defineProperty(inserted, 'animate', { value: animate });
		await motion.play(before, document.body);

		expect(animate).not.toHaveBeenCalled();
		motion.destroy();
		document.body.replaceChildren();
	});

	it('FLIPs a positive-size stable identity from real top-left coordinates', async () => {
		const element = gift('origin', { left: 0, top: 0, x: 0, y: 0 });
		const animate = vi.fn(() => animation());
		Object.defineProperty(element, 'animate', { value: animate });
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });
		const before = motion.capture(document.body);
		vi.mocked(element.getBoundingClientRect).mockReturnValue({
			...element.getBoundingClientRect(),
			left: 30,
			top: 40,
			x: 30,
			y: 40,
			right: 130,
			bottom: 140,
		});

		await motion.play(before, document.body);

		expect(animate).toHaveBeenCalledWith(
			[{ transform: 'translate(-30px, -40px)' }, { transform: 'translate(0, 0)' }],
			{ duration: 280, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
		);
		motion.destroy();
		document.body.replaceChildren();
	});

	it('uses the visible in-flight position when a later display change interrupts a run', () => {
		const element = gift('stable');
		const activeAnimation = animation();
		const animate = vi.fn(() => activeAnimation);
		Object.defineProperty(element, 'animate', { value: animate });
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });
		const first = motion.capture(document.body);
		vi.mocked(element.getBoundingClientRect).mockReturnValue({
			...element.getBoundingClientRect(),
			left: 50,
			right: 150,
			x: 50,
		});
		void motion.play(first, document.body);
		const inFlight = { ...element.getBoundingClientRect(), left: 25, right: 125, x: 25 };
		vi.mocked(element.getBoundingClientRect).mockReturnValue(inFlight);
		vi.mocked(activeAnimation.cancel).mockImplementation(() => {
			vi.mocked(element.getBoundingClientRect).mockReturnValue({
				...inFlight,
				left: 50,
				right: 150,
				x: 50,
			});
		});
		const next = motion.capture(document.body);
		vi.mocked(element.getBoundingClientRect).mockReturnValue({
			...inFlight,
			left: 80,
			right: 180,
			x: 80,
		});
		void motion.play(next, document.body);
		expect(animate).toHaveBeenLastCalledWith(
			[{ transform: 'translate(-55px, 0px)' }, { transform: 'translate(0, 0)' }],
			{ duration: 280, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
		);
		motion.destroy();
		document.body.replaceChildren();
	});

	it('only moves an identity with viewport-visible endpoints, including between sections', () => {
		const firstSection = document.createElement('section');
		const secondSection = document.createElement('section');
		document.body.append(firstSection, secondSection);
		const moving = gift('moving');
		const offscreen = gift('offscreen', { top: -150, bottom: -50, y: -150 });
		firstSection.append(moving, offscreen);
		const movingAnimate = vi.fn(() => animation());
		const offscreenAnimate = vi.fn(() => animation());
		Object.defineProperty(moving, 'animate', { value: movingAnimate });
		Object.defineProperty(offscreen, 'animate', { value: offscreenAnimate });
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });
		const before = motion.capture(document.body);
		secondSection.append(moving, offscreen);
		vi.mocked(moving.getBoundingClientRect).mockReturnValue({
			...moving.getBoundingClientRect(),
			top: 110,
			bottom: 210,
			y: 110,
		});
		vi.mocked(offscreen.getBoundingClientRect).mockReturnValue({
			...offscreen.getBoundingClientRect(),
			top: 110,
			bottom: 210,
			y: 110,
		});
		void motion.play(before, document.body);
		expect(movingAnimate).toHaveBeenCalledWith(
			[{ transform: 'translate(0px, -100px)' }, { transform: 'translate(0, 0)' }],
			{ duration: 280, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
		);
		expect(offscreenAnimate).not.toHaveBeenCalled();
		motion.destroy();
		document.body.replaceChildren();
	});

	it('centers the bounded capture window on a gift found by viewport hit-testing', () => {
		const elements = Array.from({ length: LAYOUT_GIFT_MOTION_LIMIT + 100 }, (_, index) =>
			gift(`gift-${index}`),
		);
		const visibleIndex = 100;
		const content = document.createElement('span');
		elements[visibleIndex].append(content);
		const hitTest = vi.spyOn(document, 'elementsFromPoint').mockReturnValue([content]);
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });

		const before = motion.capture(document.body);

		expect(before.gifts.has(`gift-${visibleIndex}`)).toBe(true);
		expect(elements[0].getBoundingClientRect).not.toHaveBeenCalled();
		expect(elements.at(-1)?.getBoundingClientRect).not.toHaveBeenCalled();
		expect(
			elements.reduce(
				(total, element) =>
					total + vi.mocked(element.getBoundingClientRect).mock.calls.length,
				0,
			),
		).toBe(LAYOUT_GIFT_MOTION_LIMIT);
		hitTest.mockRestore();
		motion.destroy();
		document.body.replaceChildren();
	});

	it('caps long-list rectangle reads and animations while excluding changed identities', async () => {
		const animate = vi.fn(() => animation());
		const elements = Array.from({ length: LAYOUT_GIFT_MOTION_LIMIT + 100 }, (_, index) => {
			const element = gift(`gift-${index}`);
			Object.defineProperty(element, 'animate', { value: animate, configurable: true });
			return element;
		});
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });
		const before = motion.capture(document.body);
		const removed = elements[0];
		const removedAnimate = vi.fn(() => animation());
		Object.defineProperty(removed, 'animate', { value: removedAnimate });
		removed.remove();
		const inserted = gift('inserted');
		const insertedAnimate = vi.fn(() => animation());
		Object.defineProperty(inserted, 'animate', { value: insertedAnimate });
		for (const element of elements) {
			vi.mocked(element.getBoundingClientRect).mockClear();
		}
		for (const element of elements.slice(1)) {
			vi.mocked(element.getBoundingClientRect).mockReturnValue({
				left: 20,
				top: 10,
				right: 120,
				bottom: 110,
				width: 100,
				height: 100,
				x: 20,
				y: 10,
				toJSON: () => ({}),
			});
		}

		await motion.play(before, document.body);

		const rectangleReads = [...elements, inserted].reduce(
			(total, element) => total + vi.mocked(element.getBoundingClientRect).mock.calls.length,
			0,
		);
		expect(rectangleReads).toBeLessThanOrEqual(LAYOUT_GIFT_MOTION_LIMIT);
		expect(animate.mock.calls.length).toBeLessThanOrEqual(LAYOUT_GIFT_MOTION_LIMIT);
		expect(removedAnimate).not.toHaveBeenCalled();
		expect(insertedAnimate).not.toHaveBeenCalled();
		motion.destroy();
		document.body.replaceChildren();
	});

	it('FLIPs a stable visible identity whose coordinates changed over 280 ms', async () => {
		const element = gift('stable');
		const animate = vi.fn(() => animation());
		Object.defineProperty(element, 'animate', { value: animate });
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });
		const before = motion.capture(document.body);
		vi.mocked(element.getBoundingClientRect).mockReturnValue({
			...element.getBoundingClientRect(),
			left: 40,
			top: 70,
			x: 40,
			y: 70,
			right: 140,
			bottom: 170,
		});

		await motion.play(before, document.body);

		expect(animate).toHaveBeenCalledWith(
			[{ transform: 'translate(-30px, -60px)' }, { transform: 'translate(0, 0)' }],
			{ duration: 280, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
		);
		motion.destroy();
		document.body.replaceChildren();
	});

	it('cancels an active run before capturing a rapid replacement run', async () => {
		const element = gift('stable');
		const activeAnimation = animation();
		Object.defineProperty(element, 'animate', { value: vi.fn(() => activeAnimation) });
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });
		const before = motion.capture(document.body);
		vi.mocked(element.getBoundingClientRect).mockReturnValue({
			...element.getBoundingClientRect(),
			left: 30,
			x: 30,
			right: 130,
		});
		await motion.play(before, document.body);

		motion.capture(document.body);

		expect(activeAnimation.cancel).toHaveBeenCalledOnce();
		motion.destroy();
		document.body.replaceChildren();
	});

	it('invalidates a pending display run when a view change cancels it', () => {
		const element = gift('stable');
		const animate = vi.fn(() => animation());
		Object.defineProperty(element, 'animate', { value: animate });
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });
		const before = motion.capture(document.body);
		vi.mocked(element.getBoundingClientRect).mockReturnValue({
			...element.getBoundingClientRect(),
			left: 40,
			right: 140,
			x: 40,
		});
		motion.cancel();
		void motion.play(before, document.body);
		expect(animate).not.toHaveBeenCalled();
		motion.destroy();
		document.body.replaceChildren();
	});

	it('applies reduced-motion changes without starting layout or transform animations', async () => {
		const toolbar = document.createElement('div');
		toolbar.dataset.filterToolbar = '';
		document.body.append(toolbar);
		const element = gift('stable');
		const animate = vi.fn(() => animation());
		Object.defineProperty(element, 'animate', { value: animate });
		Object.defineProperty(toolbar, 'animate', { value: animate });
		vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({
			left: 10,
			top: 10,
			right: 210,
			bottom: 50,
			width: 200,
			height: 40,
			x: 10,
			y: 10,
			toJSON: () => ({}),
		});
		const motion = createIdentityLayoutMotion({ reducedMotion: () => true });
		const before = motion.capture(document.body, toolbar);
		vi.mocked(element.getBoundingClientRect).mockReturnValue({
			...element.getBoundingClientRect(),
			left: 50,
			x: 50,
			right: 150,
		});

		await motion.play(before, document.body, toolbar);

		expect(animate).not.toHaveBeenCalled();
		motion.destroy();
		document.body.replaceChildren();
	});

	it('interpolates the measured toolbar heights over 240 ms', async () => {
		const toolbar = document.createElement('div');
		document.body.append(toolbar);
		const animate = vi.fn(() => animation());
		Object.defineProperty(toolbar, 'animate', { value: animate });
		vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({
			left: 10,
			top: 10,
			right: 210,
			bottom: 50,
			width: 200,
			height: 40,
			x: 10,
			y: 10,
			toJSON: () => ({}),
		});
		const motion = createIdentityLayoutMotion({ reducedMotion: () => false });
		const before = motion.capture(document.body, toolbar);
		vi.mocked(toolbar.getBoundingClientRect).mockReturnValue({
			...toolbar.getBoundingClientRect(),
			bottom: 90,
			height: 80,
		});

		await motion.play(before, document.body, toolbar);

		expect(animate).toHaveBeenCalledWith(
			[
				{ height: '40px', overflow: 'clip' },
				{ height: '80px', overflow: 'clip' },
			],
			{ duration: 240, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
		);
		motion.destroy();
		document.body.replaceChildren();
	});
});
