import '../../../../app.css';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPixelAssertions } from '../../../../../tests/helpers/pixel-assertions.mjs';
import { tick, type ComponentProps } from 'svelte';
import * as m from '$lib/paraglide/messages.js';
import {
	GIFT_CARD_COLUMN_OPTIONS,
	GIFT_GROUPING_OPTIONS,
	GIFT_SORT_OPTIONS,
	GIFT_VIEW_MODES,
} from '$lib/modules/gifts/types.js';
import { WISHLIST_ROLES } from '$lib/modules/wishlists/types.js';
import WishlistDetailToolbar from './WishlistDetailToolbar.svelte';

const { expectPixelsNear, expectPixelsAtLeast, expectPixelsAtMost } = createPixelAssertions(expect);

const defaultFilters = {
	availableOnly: false,
	withLinkOnly: false,
	likedOnly: false,
	showReceived: false,
	categoryValues: [],
	priorityValues: [],
	storeValues: [],
};

const defaultProps: ComponentProps<typeof WishlistDetailToolbar> = {
	canManage: false,
	role: WISHLIST_ROLES.visitor,
	isArchived: false,
	isAuthenticated: false,
	viewMode: GIFT_VIEW_MODES.card,
	sortOption: GIFT_SORT_OPTIONS.ownerOrder,
	filters: defaultFilters,
	grouping: GIFT_GROUPING_OPTIONS.none,
	groupingAvailability: { priority: false, category: false },
	categoryFilterOptions: [],
	priorityFilterOptions: [],
	storeFilterOptions: [],
	filteredGiftCount: 13,
	cardColumnOption: GIFT_CARD_COLUMN_OPTIONS.automatic,
	reorderMode: false,
	recipientViewPreview: false,
	onrecipientviewpreviewchange: () => {},
	onreordermodechange: () => {},
	onviewmodechange: () => {},
	oncardcolumnoptionchange: () => {},
	onsortchange: () => {},
	onfilterchange: () => {},
	ongroupingchange: () => {},
	onunfollow: () => {},
	onaddgift: () => {},
	onbatchadd: () => {},
	onselectionstart: () => {},
};

const hosts = new Set<HTMLDivElement>();

function hostFor(width: number) {
	const host = document.createElement('div');
	host.style.width = `${width - 24}px`;
	document.body.appendChild(host);
	hosts.add(host);
	return host;
}

async function renderToolbar(
	overrides: Partial<ComponentProps<typeof WishlistDetailToolbar>> = {},
	width = 390,
) {
	await page.viewport(width, 760);
	return render(
		WishlistDetailToolbar,
		{ ...defaultProps, ...overrides },
		{ baseElement: hostFor(width) },
	);
}

async function frames(count = 2) {
	for (let index = 0; index < count; index += 1) {
		await new Promise(requestAnimationFrame);
	}
}

describe('WishlistDetailToolbar consolidated desktop display (#359)', () => {
	afterEach(async () => {
		for (const host of hosts) {
			host.remove();
		}
		hosts.clear();
		await page.viewport(1280, 760);
	});

	it.each([390, 1280])(
		'adds the depth clearance only below and after toolbar controls at %ipx',
		async (width) => {
			const screen = await renderToolbar({}, width);
			await frames();
			const toolbar = screen.getByTestId('wishlist-toolbar').element();
			const trigger = screen
				.getByTestId(width < 640 ? 'mobile-display-trigger' : 'desktop-display-trigger')
				.element();
			const face = trigger.querySelector('.elevation-surface')!;
			const viewFace = screen
				.getByTestId('gift-view-card')
				.element()
				.querySelector('.elevation-surface')!;
			const shadowOffset = parseFloat(
				getComputedStyle(toolbar).getPropertyValue('--elevation-ordinary-offset'),
			);
			let softHeight = 0;
			try {
				for (const [depth, depthClearance] of [
					['soft', 0],
					['ink', shadowOffset],
					['black', shadowOffset],
				] as const) {
					document.documentElement.dataset.depth = depth;
					await frames();
					const box = toolbar.getBoundingClientRect();
					const faceBox = face.getBoundingClientRect();
					const style = getComputedStyle(toolbar);
					const top = faceBox.top - box.top - parseFloat(style.borderTopWidth);
					const bottom =
						box.bottom - parseFloat(style.borderBottomWidth) - faceBox.bottom;
					expectPixelsNear(bottom - top, depthClearance);
					expectPixelsAtLeast(top, 8);
					const viewFaceBox = viewFace.getBoundingClientRect();
					expectPixelsNear(
						viewFaceBox.top + viewFaceBox.height / 2,
						faceBox.top + faceBox.height / 2,
					);
					if (depth === 'soft') {
						softHeight = box.height;
					} else {
						expectPixelsNear(box.height, softHeight + depthClearance);
					}
				}
			} finally {
				delete document.documentElement.dataset.depth;
			}
		},
	);

	it('places one Display trigger after View; single choices close it, filter toggles keep it open', async () => {
		const onsortchange = vi.fn();
		const ongroupingchange = vi.fn();
		const onfilterchange = vi.fn();
		const screen = await renderToolbar(
			{
				onsortchange,
				ongroupingchange,
				onfilterchange,
				groupingAvailability: { priority: true, category: true },
				categoryFilterOptions: [{ value: 'books', label: 'Knihy' }],
				priorityFilterOptions: [{ value: 'high', label: 'Vysoká' }],
			},
			1280,
		);
		await frames(1);
		const controls = screen.getByTestId('wishlist-toolbar-controls').element();
		const view = controls.querySelector('[data-testid="gift-view-switcher"]')!;
		const viewWrapper = view.closest('.toolbar-responsive-view-switcher')!;
		const display = controls.querySelector('[data-testid="desktop-display-trigger"]')!;
		expect(viewWrapper.nextElementSibling).toBe(display);
		expect(controls.querySelectorAll('[data-testid="desktop-display-trigger"]')).toHaveLength(
			1,
		);
		await expect
			.element(
				screen.getByRole('button', {
					name: `${m.gift_sort_by()}: ${m.gift_sort_owner_order()}`,
				}),
			)
			.not.toBeInTheDocument();
		(display as HTMLButtonElement).click();
		await tick();
		const root = page.getByRole('menu', { name: m.gift_display_options() });
		await expect.element(root).toBeVisible();
		const sort = root.getByRole('menuitem', { name: new RegExp(m.gift_sort_by()) });
		const grouping = root.getByRole('menuitem', {
			name: new RegExp(m.gift_grouping_label()),
		});
		const filter = root.getByRole('menuitem', { name: new RegExp(m.gift_filter()) });
		await expect.element(sort).toBeVisible();
		await expect.element(grouping).toBeVisible();
		await expect.element(filter).toBeVisible();
		await sort.click();
		await expect.element(root).toBeVisible();
		await page.getByRole('menuitemradio', { name: m.gift_sort_name() }).click();
		expect(onsortchange).toHaveBeenCalledWith(GIFT_SORT_OPTIONS.name);
		await expect.element(root).not.toBeInTheDocument();

		(display as HTMLButtonElement).click();
		await tick();
		await root.getByRole('menuitem', { name: new RegExp(m.gift_grouping_label()) }).click();
		await page.getByRole('menuitemradio', { name: m.gift_grouping_priority() }).click();
		expect(ongroupingchange).toHaveBeenCalledWith(GIFT_GROUPING_OPTIONS.priority);
		await expect.element(root).not.toBeInTheDocument();

		(display as HTMLButtonElement).click();
		await tick();
		await root.getByRole('menuitem', { name: new RegExp(m.gift_filter()) }).click();
		await page.getByRole('menuitemcheckbox', { name: 'Knihy' }).click();
		expect(onfilterchange).toHaveBeenCalledWith({
			...defaultFilters,
			categoryValues: ['books'],
		});
		await expect.element(root).toBeVisible();
		await screen.unmount();
	});

	it('reuses shared filter option and group heading semantics in the nested desktop menu', async () => {
		const screen = await renderToolbar(
			{
				categoryFilterOptions: [{ value: 'books', label: 'Knihy' }],
				priorityFilterOptions: [{ value: 'high', label: 'Vysoká' }],
			},
			1280,
		);
		await frames(1);
		await screen.getByTestId('desktop-display-trigger').click();
		const root = page.getByRole('menu', { name: m.gift_display_options() });
		await root.getByRole('menuitem', { name: new RegExp(m.gift_filter()) }).click();
		const submenu = document.querySelector<HTMLElement>(
			'[data-slot="dropdown-menu-sub-content"]',
		)!;
		const options = submenu.querySelectorAll<HTMLElement>('[data-filter-option]');
		const headings = submenu.querySelectorAll<HTMLElement>('[data-filter-group-heading]');

		expect(options).toHaveLength(5);
		for (const option of options) {
			expect(option).toHaveAttribute('role', 'menuitemcheckbox');
		}
		expect(headings).toHaveLength(2);
		expect(Array.from(headings, (heading) => heading.textContent)).toEqual([
			m.gift_filter_category_heading(),
			m.gift_filter_priority_heading(),
		]);
		await screen.unmount();
	});

	it('offers the store facet after priority with a removable pill and active count (#650)', async () => {
		const onfilterchange = vi.fn();
		const screen = await renderToolbar(
			{
				onfilterchange,
				filters: { ...defaultFilters, storeValues: ['datart.cz'] },
				categoryFilterOptions: [{ value: 'books', label: 'Knihy' }],
				priorityFilterOptions: [{ value: 'high', label: 'Vysoká' }],
				storeFilterOptions: [
					{ value: 'alza.cz', label: 'alza.cz' },
					{ value: 'datart.cz', label: 'datart.cz' },
				],
			},
			1280,
		);
		await frames(1);
		const display = screen.getByTestId('desktop-display-trigger');
		expect(display.element().querySelector('[data-filter-count]')).toHaveTextContent('1');

		await screen
			.getByTestId('wishlist-toolbar-active-filters')
			.getByRole('button', { name: m.filter_remove({ label: 'datart.cz' }), exact: true })
			.click();
		expect(onfilterchange).toHaveBeenLastCalledWith(defaultFilters);

		await display.click();
		const root = page.getByRole('menu', { name: m.gift_display_options() });
		await root.getByRole('menuitem', { name: new RegExp(m.gift_filter()) }).click();
		const submenu = document.querySelector<HTMLElement>(
			'[data-slot="dropdown-menu-sub-content"]',
		)!;
		const headings = submenu.querySelectorAll<HTMLElement>('[data-filter-group-heading]');
		expect(Array.from(headings, (heading) => heading.textContent?.trim())).toEqual([
			m.gift_filter_category_heading(),
			m.gift_filter_priority_heading(),
			m.gift_filter_store_heading(),
		]);
		await expect
			.element(page.getByRole('menuitemcheckbox', { name: 'datart.cz' }))
			.toBeChecked();
		await page.getByRole('menuitemcheckbox', { name: 'alza.cz' }).click();
		expect(onfilterchange).toHaveBeenLastCalledWith({
			...defaultFilters,
			storeValues: ['datart.cz', 'alza.cz'],
		});
		await screen.unmount();
	});

	it.each([
		{ viewMode: GIFT_VIEW_MODES.card, offersColumns: true },
		{ viewMode: GIFT_VIEW_MODES.list, offersColumns: false },
	])(
		'offers the card column choice in $viewMode view: $offersColumns',
		async ({ viewMode, offersColumns }) => {
			const screen = await renderToolbar(
				{ viewMode, cardColumnOption: GIFT_CARD_COLUMN_OPTIONS.five },
				1280,
			);
			await frames(1);
			await screen.getByTestId('desktop-display-trigger').click();
			const root = page.getByRole('menu', { name: m.gift_display_options() });
			await expect
				.element(root.getByRole('menuitem', { name: new RegExp(m.gift_filter()) }))
				.toBeVisible();
			const columns = root.getByRole('menuitem', {
				name: new RegExp(m.gift_card_columns_label()),
			});
			if (offersColumns) {
				await expect.element(columns).toBeVisible();
				await expect.element(columns).toHaveTextContent(m.gift_card_columns_five());
			} else {
				await expect.element(columns).not.toBeInTheDocument();
			}
			await screen.unmount();
		},
	);

	it.each([
		{ cardColumnCapacity: 5, fourDisabled: false, fiveDisabled: false },
		{ cardColumnCapacity: 4, fourDisabled: false, fiveDisabled: true },
		{ cardColumnCapacity: 3, fourDisabled: true, fiveDisabled: true },
		{ cardColumnCapacity: null, fourDisabled: false, fiveDisabled: false },
	])(
		'disables column counts that do not fit a capacity of $cardColumnCapacity',
		async ({ cardColumnCapacity, fourDisabled, fiveDisabled }) => {
			const screen = await renderToolbar({ cardColumnCapacity }, 1280);
			await frames(1);
			await screen.getByTestId('desktop-display-trigger').click();
			const root = page.getByRole('menu', { name: m.gift_display_options() });
			await root
				.getByRole('menuitem', { name: new RegExp(m.gift_card_columns_label()) })
				.click();
			const option = (name: string) => page.getByRole('menuitemradio', { name });
			await expect.element(option(m.gift_card_columns_automatic())).toBeEnabled();
			await expect.element(option(m.gift_card_columns_automatic())).toBeChecked();
			for (const [name, disabled] of [
				[m.gift_card_columns_four(), fourDisabled],
				[m.gift_card_columns_five(), fiveDisabled],
			] as const) {
				if (disabled) {
					await expect.element(option(name)).toBeDisabled();
				} else {
					await expect.element(option(name)).toBeEnabled();
				}
			}
			await screen.unmount();
		},
	);

	it('offers only Card and List on desktop (#580 REQ-1)', async () => {
		const screen = await renderToolbar({}, 1280);
		await expect.element(screen.getByRole('radio', { name: m.gift_view_list() })).toBeVisible();
		await expect
			.element(screen.getByRole('radio', { name: m.gift_view_carousel() }))
			.not.toBeInTheDocument();
		await screen.unmount();
	});

	it('reports the chosen column count and closes the whole menu', async () => {
		const oncardcolumnoptionchange = vi.fn();
		const screen = await renderToolbar(
			{ oncardcolumnoptionchange, cardColumnCapacity: 5 },
			1280,
		);
		await frames(1);
		await screen.getByTestId('desktop-display-trigger').click();
		const root = page.getByRole('menu', { name: m.gift_display_options() });
		const columns = root.getByRole('menuitem', {
			name: new RegExp(m.gift_card_columns_label()),
		});
		await columns.click();
		await page.getByRole('menuitemradio', { name: m.gift_card_columns_five() }).click();
		expect(oncardcolumnoptionchange).toHaveBeenCalledWith(GIFT_CARD_COLUMN_OPTIONS.five);
		await expect.element(root).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('menuitemradio', { name: m.gift_card_columns_five() }))
			.not.toBeInTheDocument();
		await screen.unmount();
	});

	it.each([GIFT_GROUPING_OPTIONS.priority, GIFT_GROUPING_OPTIONS.category])(
		'keeps reorder discoverable while grouped by %s',
		async (grouping) => {
			const onreordermodechange = vi.fn();
			const screen = await renderToolbar(
				{
					canManage: true,
					role: WISHLIST_ROLES.moderator,
					grouping,
					groupingAvailability: { priority: true, category: true },
					onreordermodechange,
				},
				1280,
			);
			await screen.getByTestId('desktop-more-trigger').click();
			await page
				.getByRole('menuitem', { name: m.gift_reorder_action(), exact: true })
				.click();
			expect(onreordermodechange).toHaveBeenCalledWith(true);
		},
	);

	it.each([
		{ label: 'gift data is pending', overrides: { giftDataReady: false } },
		{ label: 'the wishlist is archived', overrides: { isArchived: true } },
		{
			label: 'the viewer is not a manager',
			overrides: { canManage: false, role: WISHLIST_ROLES.visitor },
		},
	])('hides reorder when $label', async ({ overrides }) => {
		const screen = await renderToolbar(
			{
				canManage: true,
				role: WISHLIST_ROLES.moderator,
				...overrides,
			},
			1280,
		);
		const moreTrigger = screen.getByTestId('desktop-more-trigger');
		if (moreTrigger.elements().length > 0) {
			await moreTrigger.click();
			await expect
				.element(page.getByRole('menuitem', { name: m.gift_reorder_action(), exact: true }))
				.not.toBeInTheDocument();
		}
		await screen.unmount();
	});

	it('enters and exits desktop reorder with a dedicated visible Done action', async () => {
		const onreordermodechange = vi.fn();
		const onviewmodechange = vi.fn();
		let screen = await renderToolbar(
			{
				canManage: true,
				role: WISHLIST_ROLES.moderator,
				onreordermodechange,
				onviewmodechange,
			},
			1280,
		);
		await screen.getByTestId('desktop-more-trigger').click();
		await page.getByRole('menuitem', { name: m.gift_reorder_action(), exact: true }).click();
		expect(onreordermodechange).toHaveBeenCalledWith(true);
		await screen.unmount();

		screen = await renderToolbar(
			{
				canManage: true,
				role: WISHLIST_ROLES.moderator,
				reorderMode: true,
				onreordermodechange,
				onviewmodechange,
			},
			1280,
		);
		const listMode = screen.getByRole('radio', { name: m.gift_view_list() });
		expect(listMode.element()).not.toBeDisabled();
		await listMode.click();
		expect(onviewmodechange).toHaveBeenCalledWith(GIFT_VIEW_MODES.list);
		await expect.element(screen.getByTestId('desktop-display-trigger')).toBeDisabled();
		await expect
			.element(screen.getByRole('button', { name: m.wishlist_detail_add_gift_label() }))
			.toBeDisabled();
		await expect.element(screen.getByTestId('desktop-more-trigger')).not.toBeInTheDocument();
		const done = screen.getByRole('button', { name: m.gift_reorder_done(), exact: true });
		await expect.element(done).toBeVisible();
		expect(done.element()).toHaveTextContent(m.gift_reorder_done());
		expectPixelsAtMost(
			(done.element() as HTMLElement).scrollWidth,
			(done.element() as HTMLElement).clientWidth,
		);
		await done.click();
		expect(onreordermodechange).toHaveBeenLastCalledWith(false);
		await screen.unmount();
	});

	it.each([
		{
			label: 'save',
			overrides: { reorderDonePending: true },
			accessibleName: m.gift_reorder_saving(),
		},
		{
			label: 'authoritative recovery',
			overrides: { reorderRecoveryPending: true },
			accessibleName: m.gift_reorder_recovering(),
		},
	])('disables Done and describes the pending $label', async ({ overrides, accessibleName }) => {
		const screen = await renderToolbar(
			{
				canManage: true,
				role: WISHLIST_ROLES.moderator,
				reorderMode: true,
				...overrides,
			},
			1280,
		);
		const done = screen.getByRole('button', { name: accessibleName, exact: true });
		await expect.element(done).toBeDisabled();
		await screen.unmount();
	});

	it('hands focus between desktop More and Done while preserving scroll', async () => {
		const props = {
			canManage: true,
			role: WISHLIST_ROLES.moderator,
		};
		const onreordermodechange = vi.fn((reorderMode: boolean) => {
			void screen.rerender({
				...defaultProps,
				...props,
				reorderMode,
				onreordermodechange,
			});
		});
		const screen = await renderToolbar({ ...props, onreordermodechange }, 1280);
		await frames(1);
		const initialScroll = { x: window.scrollX, y: window.scrollY };

		await screen.getByTestId('desktop-more-trigger').click();
		await page.getByRole('menuitem', { name: m.gift_reorder_action(), exact: true }).click();
		const done = screen.getByRole('button', { name: m.gift_reorder_done(), exact: true });
		await expect.element(done).toHaveFocus();
		expectPixelsNear(window.scrollX, initialScroll.x);
		expectPixelsNear(window.scrollY, initialScroll.y);

		await done.click();
		await expect.element(screen.getByTestId('desktop-more-trigger')).toHaveFocus();
		expectPixelsNear(window.scrollX, initialScroll.x);
		expectPixelsNear(window.scrollY, initialScroll.y);
		expect(onreordermodechange.mock.calls).toEqual([[true], [false]]);
		await screen.unmount();
	});

	it('keeps eligible actions in toolbar More without Settings or a separator before full reorder text', async () => {
		const screen = await renderToolbar(
			{ canManage: true, role: WISHLIST_ROLES.moderator },
			1280,
		);
		await expect
			.element(screen.getByRole('button', { name: m.wishlist_settings_title() }))
			.not.toBeInTheDocument();
		await screen.getByTestId('desktop-more-trigger').click();
		const menu = page.getByRole('menu', { name: m.wishlist_more_actions() });
		await expect
			.element(menu.getByRole('menuitem', { name: m.gift_reorder_action(), exact: true }))
			.toBeVisible();
		await expect
			.element(menu.getByRole('menuitem', { name: m.batch_add_toolbar_label(), exact: true }))
			.toBeVisible();
		expect(menu.element().querySelector('[data-slot="dropdown-menu-separator"]')).toBeNull();
		expect(
			menu.getByRole('menuitem', { name: m.gift_reorder_action(), exact: true }).element(),
		).toHaveTextContent(m.gift_reorder_action());
		await screen.unmount();
	});

	it('offers „Zobrazit vzkaz“ first in toolbar More only while the note is dismissed', async () => {
		let screen = await renderToolbar({}, 1280);
		await screen.getByTestId('desktop-more-trigger').click();
		let menu = page.getByRole('menu', { name: m.wishlist_more_actions() });
		await expect.element(menu).toBeVisible();
		await expect
			.element(menu.getByRole('menuitem', { name: m.wishlist_note_show() }))
			.not.toBeInTheDocument();
		await screen.unmount();

		const onshownote = vi.fn();
		screen = await renderToolbar({ onshownote }, 1280);
		await screen.getByTestId('desktop-more-trigger').click();
		menu = page.getByRole('menu', { name: m.wishlist_more_actions() });
		const showNote = menu.getByRole('menuitem', { name: m.wishlist_note_show() });
		await expect.element(showNote).toBeVisible();
		expect(menu.getByRole('menuitem').elements()[0]).toBe(showNote.element());
		await showNote.click();
		expect(onshownote).toHaveBeenCalledOnce();
		await screen.unmount();
	});
});
