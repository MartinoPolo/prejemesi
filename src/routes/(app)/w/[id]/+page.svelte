<script lang="ts">
	import { browser } from '$app/environment';
	import { page } from '$app/state';
	import { replaceState, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { runExclusively } from '$lib/utils/run_exclusively.js';
	import { runSerially } from '$lib/utils/run_serially.js';
	import { sendWithOverrides } from '$lib/utils/send_with_overrides.js';
	import {
		withGiftCategories,
		withGiftPriority,
		withoutLedgerReservation,
		withoutViewerReservation,
	} from '$lib/modules/gifts/gift_optimistic_updates.js';
	import * as m from '$lib/paraglide/messages.js';
	import { localizeInternalHref } from '$lib/i18n/locale.js';
	import WishlistHeader from '$lib/components/blocks/gift/WishlistHeader.svelte';
	import GiftUnlinkConfirmDialog from '$lib/components/blocks/gift/GiftUnlinkConfirmDialog.svelte';
	import WishlistDetailToolbar from '$lib/components/blocks/wishlist/WishlistDetailToolbar.svelte';
	import WishlistGiftDisplay from '$lib/components/blocks/wishlist/WishlistGiftDisplay.svelte';
	import { setWishlistStickyChrome } from '$lib/components/blocks/wishlist/wishlist_sticky_chrome.svelte.js';
	import WishlistSelectionToolbar from '$lib/components/blocks/wishlist/WishlistSelectionToolbar.svelte';
	import {
		NEW_WISHLIST_DESTINATION,
		type BulkCopyDestination,
	} from '$lib/components/blocks/wishlist/gift_bulk_copy_destination.js';
	import type { CreatedWishlist } from '$lib/components/blocks/wishlist/CreateWishlistModal.svelte';
	import GiftContextActions from '$lib/components/blocks/wishlist/GiftContextActions.svelte';
	import { LazyDialog } from '$lib/components/derived/lazy-dialog/index.js';
	import {
		createWishlistModalLoader,
		editRecipientDialogLoader,
		giftBulkCopyDialogLoader,
		giftBulkShareDialogLoader,
		wishlistAssistantLoader,
		wishlistSettingsModalLoader,
	} from '$lib/components/blocks/wishlist/lazy_dialog_loaders.js';
	import ReleaseReservationFlow from '$lib/components/blocks/reservation/ReleaseReservationFlow.svelte';
	import { setAssistantContext } from '$lib/modules/chat/assistant.context.svelte.js';
	import {
		NO_GIFT_LIVE_PREVIEWS,
		giftLivePreviews,
		type DecidingProposalRegistry,
	} from '$lib/components/blocks/change-proposals/gift_live_preview.js';
	import { getChatAvailability } from '$lib/modules/chat/chat.remote.js';
	import { CHAT_AVAILABILITY } from '$lib/modules/chat/types.js';
	import { cn } from '$lib/utils.js';
	import type {
		GiftActionPlacementSnapshot,
		GiftContextFinishPolicy,
		GiftContextInvocation,
		GiftContextSession,
	} from '$lib/components/blocks/wishlist/gift_context_invocation.js';
	import {
		resolveGiftCardFocusTarget,
		resolveGiftContextFocusTarget,
		resolveGiftReorderGripFocusTarget,
	} from '$lib/components/blocks/wishlist/gift_context_focus.js';
	import { useNarrowViewportState } from '$lib/components/derived/narrow_viewport_state.svelte.js';
	import WishlistPreparingNotice from '$lib/components/blocks/wishlist/WishlistPreparingNotice.svelte';
	import WishlistModals from '$lib/components/blocks/wishlist/WishlistModals.svelte';
	import GiftCategoryQuickAddDialog, {
		type GiftCategoryQuickAddTarget,
	} from '$lib/components/blocks/gift/GiftCategoryQuickAddDialog.svelte';
	import { ConfirmDialog } from '$lib/components/derived/confirm-dialog/index.js';
	import * as Alert from '$lib/components/base/alert/index.js';
	import { Button } from '$lib/components/base/button/index.js';
	import InfoIcon from '@lucide/svelte/icons/info';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import {
		WISHLIST_SETTINGS_TABS,
		isWishlistSettingsTab,
		type WishlistSettingsTab,
	} from '$lib/components/blocks/wishlist/wishlist_settings_modal_types.js';
	import {
		WISHLIST_GIFT_QUERY_PARAM,
		WISHLIST_SETTINGS_QUERY_PARAM,
	} from '$lib/modules/wishlists/wishlist_query_params.js';
	import { consumeGiftDeepLink } from '$lib/modules/wishlists/gift_deep_link.js';
	import { LazyImportWizard } from '$lib/components/blocks/import/index.js';
	import { WIZARD_MODE } from '$lib/components/blocks/import/import_wizard_types.js';
	import { emptyGiftFilters, setGiftsContext } from '$lib/modules/gifts/gifts.context.svelte.js';
	import { provideSharedGiftListRecipient } from '$lib/modules/gifts/shared_gift_list_recipient.js';
	import { presentedGiftViewMode } from '$lib/modules/gifts/gift_view_mode.js';
	import { createLatestAsyncQueue } from '$lib/modules/gifts/latest_async_queue.js';
	import { setLikesContext } from '$lib/modules/likes/likes.context.svelte.js';
	import { provideGiftGalleryPositions } from '$lib/modules/gifts/gift_gallery_positions.js';
	import { setSharingContext } from '$lib/modules/sharing/sharing.context.svelte.js';
	import {
		buildWishlistSocialMetaTags,
		wishlistPageUrl,
	} from '$lib/modules/sharing/social_meta.js';
	import {
		getWishlistByShortId,
		archiveWishlist,
		deleteWishlistIfEmpty,
		unfollowWishlist,
		recordWishlistVisit,
	} from '$lib/modules/wishlists/wishlists.remote.js';
	import { getGiftsByWishlistShortId } from '$lib/modules/gifts/gifts.remote.js';
	import PendingChangesBanner from '$lib/components/blocks/change-proposals/PendingChangesBanner.svelte';
	import {
		getPendingChangeProposals,
		type PendingChangeProposalSummary,
	} from '$lib/modules/change_proposals/index.js';
	import { getGiftCategories } from '$lib/modules/gift-categories/gift_category_queries.remote.js';
	import { getUserLikesForWishlistScoped } from '$lib/modules/likes/likes.remote.js';
	import {
		reserveGift,
		unreserveGift,
		getReservationLedgerForWishlist,
	} from '$lib/modules/reservations/reservations.remote.js';
	import { setReservationsContext } from '$lib/modules/reservations/reservations.context.svelte.js';
	import type {
		ReserveGiftInput,
		ReservationForModerator,
	} from '$lib/modules/reservations/types.js';
	import {
		WISHLIST_KIND,
		WISHLIST_ROLES,
		type WishlistRole,
	} from '$lib/modules/wishlists/types.js';
	import {
		canManageWishlist,
		recipientMayMoveGifts,
		REVERT_CAPABILITY,
		RESERVATION_RELEASE_CAPABILITY,
	} from '$lib/modules/wishlists/wishlist_capabilities.js';
	import type { Palette } from '$lib/theme/palettes.js';
	import type { WishlistThemeId } from '$lib/theme/wishlist_themes.js';
	import { setLayerPalette } from '$lib/theme/layer_palette.js';
	import {
		loadWishlistThemeArt,
		type WishlistThemeArt,
	} from '$lib/theme/wishlist_theme_art/index.js';
	import WishlistThemeBackdrop from '$lib/components/blocks/wishlist/WishlistThemeBackdrop.svelte';
	import {
		resolveWishlistThemeScope,
		wishlistThemeScopeAttributes,
		type WishlistAppearancePreview,
		type WishlistThemeMotif,
	} from '$lib/components/blocks/wishlist/wishlist_theme_scope.js';
	import { getWishlistEmoji } from '$lib/modules/wishlists/wishlist_theme.js';
	import {
		WISHLIST_NOTE_STATES,
		wishlistNoteText,
		wishlistNoteVisibility,
	} from '$lib/modules/wishlists/wishlist_note.js';
	import {
		giftEditorModeFromMeta,
		IMAGE_EDITOR_MODES,
	} from '$lib/modules/images/editor_modes.js';
	import { untrack } from 'svelte';
	import {
		dismissToast,
		showToast,
		toastSuccess,
		toastError,
	} from '$lib/components/base/toast/index.js';
	import {
		translateServerError,
		getServerErrorCode,
	} from '$lib/modules/errors/translate_server_error.js';
	import { SERVER_ERROR } from '$lib/modules/errors/server_error_codes.js';
	import {
		createGift,
		updateGift as updateGiftRemote,
		deleteGift,
		reorderGifts,
		markGiftReceived,
		bulkUpdateGifts,
		bulkCopyGifts,
		getBulkCopyDestinations,
		getPriorityLevels,
	} from '$lib/modules/gifts/gifts.remote.js';
	import { importGifts } from '$lib/modules/import/import.remote.js';
	import {
		createDuplicateAwareImportState,
		resetDuplicateAwareImportState,
		submitDuplicateAwareImport,
	} from '$lib/modules/import/duplicate_aware_submission.js';
	import { labelForGiftCategory } from '$lib/modules/gift-categories/types.js';
	import {
		giftCategoryChoices,
		withGiftCategoryToggled,
	} from '$lib/modules/gift-categories/gift_category_assignment.js';
	import { getLocale } from '$lib/paraglide/runtime.js';
	import {
		GIFT_SECTION_KINDS,
		activeGiftsInOwnerOrder,
		effectiveGiftPresentationRole,
		projectGiftForRecipient,
		projectGiftsForRecipient,
		resolveActiveGiftOrder,
		type GiftSection,
	} from '$lib/modules/gifts/gift_ordering.js';
	import {
		ownerSharedGiftDeleteGraceExpiresAt,
		preShareOwnerFullEditGraceExpiresAt,
	} from '$lib/modules/gifts/gift_deletion_rules.js';
	import { giftFollowsStrictPostShareRules } from '$lib/modules/gifts/gift_strict_post_share_rules.js';
	import {
		readRecipientGiftChangeWarningAcknowledged,
		shouldWarnRecipientBeforeGiftChange,
		storeRecipientGiftChangeWarningAcknowledged,
	} from '$lib/modules/gifts/recipient_gift_change_warning.js';
	import {
		createGiftSelection,
		shouldExitGiftSelectionOnEscape,
	} from '$lib/modules/gifts/gift_selection.svelte.js';
	import {
		giftContextActions,
		hasAdditionalGiftContextActions,
		type GiftContextAction,
	} from '$lib/modules/gifts/gift_context_actions.js';
	import type { GiftContextOrigin } from '$lib/modules/wishlists/wishlist_capabilities.js';
	import { canTrackPurchase } from '$lib/modules/gifts/gift_display_state.js';
	import { normalizeGiftUrl } from '$lib/modules/gifts/gift_url.js';
	import { getPriorityActionOptions } from '$lib/modules/gifts/gift_display.js';
	import type {
		GiftBulkAction,
		PendingGiftBulkActionDescriptor,
	} from '$lib/modules/gifts/gift_bulk_update.js';
	import {
		resetPriorityLevelLoaderForWishlistChange,
		settlePriorityLevelLoad,
	} from './priority_level_loader.js';
	import type { PageProps } from './$types';
	import {
		GIFT_GROUPING_OPTIONS,
		type GiftReorderGroupField,
		type ReorderGiftGroupChange,
		type ReorderGiftsInput,
	} from '$lib/modules/gifts/types.js';
	import {
		applyReorderPlacement,
		buildReorderSections,
		categoryReorderGroups,
		mergeReorderGiftsInputs,
		priorityReorderGroups,
		reorderGroupKey,
		reorderGroupKeyLookup,
		resolveGroupedReorderMove,
		withReorderGroup,
		withGiftCategoryIds,
		categoryGroupChange,
		type GiftReorderGroup,
		type GiftReorderPlacement,
	} from '$lib/modules/gifts/gift_grouped_reorder.js';
	import { giftSectionLabel } from '$lib/components/blocks/wishlist/gift_section_label.js';
	import type {
		GiftFilters,
		GiftSortOption,
		GiftForVisitor,
		GiftByRole,
		GiftDraftInput,
		CreateGiftInput,
		UpdateGiftInput,
		GiftViewMode,
		GiftGroupingOption,
	} from '$lib/modules/gifts/types.js';

	const REORDER_BASELINE_STATUS = {
		verified: 'verified',
		recovered: 'recovered',
		refreshing: 'refreshing',
		unresolved: 'unresolved',
	} as const;
	type ReorderBaselineStatus =
		(typeof REORDER_BASELINE_STATUS)[keyof typeof REORDER_BASELINE_STATUS];

	let { data }: PageProps = $props();

	const shortId = $derived(page.params.id!);
	const isAuthenticated = $derived(data.user !== null);

	// ── Reactive queries (issue #108) ────────────────────────────────────────
	//
	// The page consumes its remote queries reactively (tracked), so single-flight
	// refreshes that mutations trigger server-side ride back on the command
	// response and update the UI without any follow-up fetches.

	// Gift rows load client-side only, keeping the Cloudflare Worker SSR render
	// path below the free CPU budget (the `browser` gate skips the query on SSR).
	const giftsQuery = $derived(browser ? getGiftsByWishlistShortId(shortId) : null);
	const giftsResult = $derived(giftsQuery?.current);
	const gifts = $derived<GiftByRole[]>(giftsResult?.gifts ?? []);
	const isGiftDataLoading = $derived(giftsResult === undefined);

	// Optimistic palette: the override paints instantly on selection; the persisted
	// value rides back via setWishlistPalette's single-flight refresh.
	let paletteOverride = $state<Palette | null>(null);
	// Optimistic appearance preview from the settings editor, keyed by the wishlist it belongs
	// to so in-place navigation to another wishlist never shows the previous one's draft.
	let appearanceOverride = $state.raw<{
		wishlistId: string;
		appearance: WishlistAppearancePreview;
	} | null>(null);

	// Opens the "log in to like" prompt when an anonymous visitor taps the heart.
	let authPromptOpen = $state(false);

	// ── Context setup (must be synchronous – before any await) ───────────────

	// False until mount, so a saved mobile-only Carousel hydrates as the server-rendered Card.
	const narrowViewport = useNarrowViewportState();
	const giftsContext = untrack(() =>
		setGiftsContext(
			() => wishlist.id,
			() => (recipientViewPreview ? projectGiftsForRecipient(gifts) : gifts),
			() => effectiveGiftPresentationRole(role, recipientViewPreview),
			() => wishlist?.status === 'archived',
			() => isAuthenticated,
			() => likedGiftIds,
			() => isGiftDataLoading || wishlist.shortId !== shortId,
			() => narrowViewport.current,
		),
	);

	const assistant = setAssistantContext();
	const decidingProposals: DecidingProposalRegistry = new SvelteSet();
	provideGiftGalleryPositions();
	provideSharedGiftListRecipient(() => ({
		name: wishlist.recipientDisplayName,
		image: wishlist.recipientImage,
	}));
	setWishlistStickyChrome();
	// Menus and dialogs opened here take the wishlist palette in dark mode.
	setLayerPalette(() => activePalette);

	untrack(() =>
		setLikesContext(
			() => likedGiftIds,
			() => isAuthenticated,
			() => {
				authPromptOpen = true;
			},
		),
	);

	const sharingContext = untrack(() =>
		setSharingContext(
			() => wishlist?.shortId ?? '',
			() => wishlist?.sharedAt != null,
		),
	);

	// Release wiring for gift detail/editor dialogs. The capability is server-computed,
	// so the administrator identity never reaches the client.
	untrack(() =>
		setReservationsContext(
			() => wishlist.reservationReleaseCapability,
			(giftId) => releaseLedgers[giftId] ?? [],
			handleRelease,
		),
	);

	// ── Remote data fetch ────────────────────────────────────────────────────

	// The submitter's own pending agent proposals load in parallel with the wishlist during
	// SSR, so the banner adds no client request; nobody else gets any back.
	// svelte-ignore state_referenced_locally
	const pendingProposalsLoad = loadInitialPendingProposals(isAuthenticated, shortId);

	// SSR fetches wishlist metadata for title/OG/header. The plain awaited value
	// is required for <svelte:head> — reading post-await state through a memoized
	// $derived there collapses to undefined during async SSR and 500s (see
	// getSocialMetaTags). The reactive query shares the same client cache entry,
	// so hydration costs no second fetch and single-flight refreshes flow into
	// `wishlist` below; the awaited value doubles as the fallback while a new
	// shortId is loading after in-place navigation.
	// svelte-ignore state_referenced_locally
	const initialWishlist = await getWishlistByShortId(shortId);
	const wishlistQuery = $derived(getWishlistByShortId(shortId));
	const wishlist = $derived(wishlistQuery.current ?? initialWishlist);
	// The art is decorative, so a failed load leaves the theme without motifs.
	async function loadThemeArtOrNone(themeId: WishlistThemeId): Promise<WishlistThemeArt | null> {
		try {
			return await loadWishlistThemeArt(themeId);
		} catch (thrown) {
			console.error('Failed to load wishlist theme art:', thrown);
			return null;
		}
	}
	// The first theme's art loads during SSR so the motifs paint before hydration; a theme
	// picked later (another wishlist, a settings preview) loads lazily below.
	// svelte-ignore state_referenced_locally
	const initialThemeId = initialWishlist.themeId;
	const initialThemeArt =
		initialThemeId === null ? null : await loadThemeArtOrNone(initialThemeId);
	let loadedThemeArt = $state.raw<{ themeId: WishlistThemeId; art: WishlistThemeArt } | null>(
		initialThemeId === null || initialThemeArt === null
			? null
			: { themeId: initialThemeId, art: initialThemeArt },
	);
	// svelte-ignore state_referenced_locally
	const initialPendingProposalsShortId = shortId;
	const initialPendingProposals = await pendingProposalsLoad;
	const pendingProposalsQuery = $derived(
		isAuthenticated ? getPendingChangeProposals({ wishlistShortId: shortId }) : null,
	);
	const pendingProposals = $derived(
		pendingProposalsQuery?.current ??
			(shortId === initialPendingProposalsShortId ? initialPendingProposals : []),
	);
	const likesQuery = $derived(
		browser && isAuthenticated
			? getUserLikesForWishlistScoped({ wishlistId: wishlist.id })
			: null,
	);
	const likedGiftIds = $derived(likesQuery?.current ?? []);
	const role = $derived<WishlistRole>(giftsResult?.role ?? wishlist.role);
	const giftSelection = untrack(() => createGiftSelection());
	// The page component is reused across /w/A -> /w/B navigation, so per-wishlist view state
	// (filters, gift selection) must reset when the wishlist changes.
	let viewStateWishlistId = $state<string | null>(null);

	$effect(() => {
		if (viewStateWishlistId !== wishlist.id) {
			viewStateWishlistId = wishlist.id;
			giftsContext.filters.current = emptyGiftFilters();
			giftSelection.exit();
		}
	});

	// Client-only presentation state. It never enters a remote command or persisted preference,
	// and resets when another list opens or the viewer's role changes. Recipients can never turn it
	// on (handleRecipientViewPreviewChange), so a role change is the only recipient reset needed.
	let recipientViewPreview = $derived.by(() => {
		void shortId;
		void role;
		return false;
	});

	// One wishlist-level ledger replaces the former request per reserved gift. Unauthorized
	// viewers never start the query; the server independently enforces the same privacy gate.
	const releaseLedgerQuery = $derived(
		browser &&
			!recipientViewPreview &&
			wishlist.reservationReleaseCapability !== RESERVATION_RELEASE_CAPABILITY.none
			? getReservationLedgerForWishlist(shortId)
			: null,
	);
	const releaseLedgers = $derived<Record<string, ReservationForModerator[]>>(
		releaseLedgerQuery?.current?.reservationsByGiftId ?? {},
	);

	// Fresh server gift data is authoritative — drop any optimistic reorder layer so
	// a stale pre-refresh order can never mask newly fetched gifts. Successful
	// reorders don't refetch (see handleReorder), so their optimistic order survives.
	$effect(() => {
		if (giftsResult !== undefined) {
			giftsContext.clearReorderOverride();
		}
	});

	// ── Derived values ───────────────────────────────────────────────────────

	const activePalette = $derived(paletteOverride ?? wishlist.palette);
	const themeScope = $derived(
		resolveWishlistThemeScope(
			appearanceOverride !== null && appearanceOverride.wishlistId === wishlist.id
				? appearanceOverride.appearance
				: {
						themeId: wishlist.themeId,
						styleTokens: wishlist.styleTokens,
						background: wishlist.background,
					},
		),
	);
	const themeScopeAttributes = $derived(wishlistThemeScopeAttributes(themeScope));
	const themeArt = $derived(
		loadedThemeArt !== null && loadedThemeArt.themeId === themeScope.placeholderThemeId
			? loadedThemeArt.art
			: null,
	);
	const themeMotif = $derived<WishlistThemeMotif | null>(
		themeScope.placeholderThemeId === null
			? null
			: { themeId: themeScope.placeholderThemeId, markup: themeArt?.motifs[0] ?? null },
	);
	const isArchived = $derived(wishlist.status === 'archived');
	const isRecipient = $derived(role === 'recipient');
	const hideReservationState = $derived(isRecipient || recipientViewPreview);
	// Full management gate (add/edit gifts, share, archive, settings): recipient OR správce.
	const canManage = $derived(canManageWishlist(role));
	const categoriesQuery = $derived(browser && canManage ? getGiftCategories(wishlist.id) : null);
	const chatAvailabilityQuery = $derived(
		browser && data.chatOffered && canManage ? getChatAvailability() : null,
	);
	const chatAvailability = $derived(chatAvailabilityQuery?.current);
	const chatOffered = $derived(
		chatAvailability !== undefined &&
			chatAvailability !== CHAT_AVAILABILITY.notAllowed &&
			!isArchived,
	);
	// The assistant loads only for viewers it is offered to; without its chunk it stays hidden.
	$effect(() => {
		if (!chatOffered) {
			return;
		}
		wishlistAssistantLoader.load().catch((thrown: unknown) => {
			console.error('[assistant] lazy chunk failed to load', thrown);
		});
	});
	const categoryOptions = $derived(categoriesQuery?.current ?? []);
	const categoryActionOptions = $derived(
		categoryOptions.map((category) => ({
			id: category.id,
			label: labelForGiftCategory(category, getLocale()),
		})),
	);
	const categoriesReady = $derived(
		categoriesQuery !== null && categoriesQuery.current !== undefined,
	);
	const canCreateCategory = $derived(canManage && !isArchived && categoriesReady);
	let categoryQuickAddOpen = $state(false);
	let categoryQuickAddTarget = $state<GiftCategoryQuickAddTarget>({ kind: 'editor' });

	function openCategoryQuickAdd(target: GiftCategoryQuickAddTarget) {
		categoryQuickAddTarget = target;
		categoryQuickAddOpen = true;
	}
	let priorityLevels = $state.raw<Awaited<ReturnType<typeof getPriorityLevels>>>([]);
	let priorityLevelsOwnerWishlistId = $state<string | null>(null);
	let priorityLevelsWishlistId = $state<string | null>(null);
	let priorityLevelsRequestedForWishlistId = $state<string | null>(null);
	let priorityLevelsLoadPromise: Promise<void> | null = null;
	const priorityLevelsReady = $derived(priorityLevelsWishlistId === wishlist.id);
	const priorityActionOptions = $derived(getPriorityActionOptions(priorityLevels));

	$effect(() => {
		const nextState = resetPriorityLevelLoaderForWishlistChange(
			{
				ownerWishlistId: priorityLevelsOwnerWishlistId,
				loadedWishlistId: priorityLevelsWishlistId,
				requestedWishlistId: priorityLevelsRequestedForWishlistId,
				loadPromise: priorityLevelsLoadPromise,
			},
			wishlist.id,
		);
		if (nextState.ownerWishlistId === priorityLevelsOwnerWishlistId) {
			return;
		}
		priorityLevelsOwnerWishlistId = nextState.ownerWishlistId;
		priorityLevels = [];
		priorityLevelsWishlistId = nextState.loadedWishlistId;
		priorityLevelsRequestedForWishlistId = nextState.requestedWishlistId;
		priorityLevelsLoadPromise = nextState.loadPromise;
	});

	const wishlistStatus = $derived(wishlist?.status as 'draft' | 'active' | 'archived');
	// Non-managers see a friendly „Seznam se připravuje" page on a draft list (never-shared or
	// reverted, issue #150) instead of the toolbar + gifts; the URL revives on (re-)share.
	const isPreparing = $derived(wishlistStatus === 'draft' && !canManage);
	// App admin with a revert action but no management rights: surface the settings gear so they
	// can reach the danger-only revert (issue #150). Non-hidden capability for a non-manager ⟺ admin.
	const adminSettingsAvailable = $derived(
		!recipientViewPreview &&
			!canManage &&
			wishlist?.revertCapability !== REVERT_CAPABILITY.hidden,
	);
	const presentationRevertCapability = $derived(
		recipientViewPreview ? REVERT_CAPABILITY.hidden : wishlist.revertCapability,
	);
	const recipientIsModerator = $derived(wishlist?.recipientIsModerator);
	// For-someone-else ⇔ no linked recipient account (management is via správci rows only).
	const isForSomeoneElse = $derived(wishlist?.recipientUserId == null);
	const themeEmoji = $derived(getWishlistEmoji(wishlist?.theme));
	// Shared with the header note, whose dismissal the toolbar More menu can undo.
	const wishlistNote = $derived(wishlistNoteVisibility(wishlist.id));
	const wishlistNoteDismissed = $derived(
		wishlistNoteText(wishlist.description) !== null &&
			wishlistNote.current === WISHLIST_NOTE_STATES.dismissed,
	);
	// OG/Twitter tags. A plain function (evaluated at render), NOT a $derived — reading
	// post-await state through a memoized $derived inside <svelte:head> collapses to undefined
	// during async SSR and 500s. The image is the `social` slot crop the owner framed in the
	// crop editor (issue #117), else the branded fallback.
	function getSocialMetaTags() {
		return buildWishlistSocialMetaTags(wishlist, getLocale());
	}

	/** A failing lookup only hides the banner; it never breaks the wishlist. */
	async function loadInitialPendingProposals(
		authenticated: boolean,
		wishlistShortId: string,
	): Promise<PendingChangeProposalSummary[]> {
		if (!authenticated) {
			return [];
		}
		try {
			return await getPendingChangeProposals({ wishlistShortId });
		} catch {
			return [];
		}
	}

	// ── Modal state ──────────────────────────────────────────────────────────

	let moderatorPanelOpen = $state(false);
	let giftModalOpen = $state(false);
	let giftModalMode = $state<'create' | 'edit'>('create');
	let selectedGift = $state<GiftByRole | null>(null);
	const selectedPresentationGift = $derived(
		selectedGift !== null && hideReservationState
			? projectGiftForRecipient(selectedGift)
			: selectedGift,
	);
	let isSubmitting = $state(false);
	let isDeleting = $state(false);

	// ── Batch add dialog state ───────────────────────────────────────────────

	let batchAddDialogOpen = $state(false);
	let isBatchSubmitting = $state(false);
	let batchDuplicateSubmissionState = $state(createDuplicateAwareImportState<GiftDraftInput>());

	// ── Import wizard state ──────────────────────────────────────────────────

	let importWizardOpen = $state(false);

	// ── Settings modal state (per-wishlist settings, moved from /w/<id>/settings) ─

	let settingsModalOpen = $state(false);
	let settingsModalTab = $state<WishlistSettingsTab>(WISHLIST_SETTINGS_TABS.details);

	// ── Recipient gift-change warning (issue #479) ───────────────────────────
	// The in-memory set keeps the acknowledgement when session storage is unavailable.

	let recipientGiftChangeWarningOpen = $state(false);
	let pendingRecipientGiftChange = $state<{
		wishlistId: string;
		resolve: (confirmed: boolean) => void;
	} | null>(null);
	const recipientGiftChangeWarningAcknowledgedIds = new SvelteSet<string>();

	// ── Archive confirmation dialog state ────────────────────────────────────

	let archiveConfirmOpen = $state(false);
	let archiving = $state(false);

	// ── Edit-recipient dialog state (issue #150): one shared dialog, two entry points
	//    (header pencil + settings modal recipient row) ────────────────────────

	let recipientEditDialogOpen = $state(false);

	// ── Reservation modal state ───────────────────────────────────────────────

	let reserveModalOpen = $state(false);
	let reservingGift = $state<GiftForVisitor | null>(null);
	let isReserving = $state(false);

	// ── Gift display ─────────────────────────────────────────────────────────

	let reorderMode = $state(false);
	// The list previews the proposals the open chat is deciding; reordering shows it as stored.
	const giftPreviews = $derived(
		assistant.open.current && !reorderMode
			? giftLivePreviews(decidingProposals)
			: NO_GIFT_LIVE_PREVIEWS,
	);
	let reorderActiveIds = $state<string[] | null>(null);
	let reorderDonePending = $state(false);
	let reorderBaselineStatus = $state<ReorderBaselineStatus>(REORDER_BASELINE_STATUS.verified);
	const reorderBaselineVerified = $derived(
		reorderBaselineStatus === REORDER_BASELINE_STATUS.verified ||
			reorderBaselineStatus === REORDER_BASELINE_STATUS.recovered,
	);

	// Grouped reorder (issue #454): the grouping is frozen on entry, group moves stay optimistic for
	// the whole session, and a pointer drag previews its placement before it commits.
	let reorderGrouping = $state<GiftGroupingOption>(GIFT_GROUPING_OPTIONS.none);
	let reorderGroupChanges = $state.raw<Record<string, ReorderGiftGroupChange>>({});
	let reorderPreviewPlacement = $state.raw<GiftReorderPlacement | null>(null);
	let reorderUndoToastId: string | number | null = null;
	const reorderGroupField = $derived<GiftReorderGroupField | null>(
		reorderGrouping === GIFT_GROUPING_OPTIONS.none ? null : reorderGrouping,
	);

	function dismissReorderUndoToast() {
		if (reorderUndoToastId !== null) {
			dismissToast(reorderUndoToastId);
			reorderUndoToastId = null;
		}
	}

	function clearReorderSession() {
		reorderMode = false;
		reorderActiveIds = null;
		reorderGrouping = GIFT_GROUPING_OPTIONS.none;
		reorderGroupChanges = {};
		reorderPreviewPlacement = null;
		dismissReorderUndoToast();
	}

	async function refreshReorderBaseline(): Promise<boolean> {
		reorderBaselineStatus = REORDER_BASELINE_STATUS.refreshing;
		giftsContext.clearReorderOverride();
		reorderGroupChanges = {};
		reorderPreviewPlacement = null;
		dismissReorderUndoToast();
		try {
			const authoritativeQuery = getGiftsByWishlistShortId(shortId);
			await authoritativeQuery.refresh();
			const authoritativeResult = authoritativeQuery.current;
			if (authoritativeResult === undefined) {
				throw new Error('Gift order refresh completed without authoritative data.');
			}
			reorderActiveIds = activeGiftsInOwnerOrder(authoritativeResult.gifts).map(
				(giftItem) => giftItem.id,
			);
			reorderBaselineStatus = REORDER_BASELINE_STATUS.recovered;
			return true;
		} catch (refreshError) {
			console.error('Failed to refresh gifts after reorder failure:', refreshError);
			reorderBaselineStatus = REORDER_BASELINE_STATUS.unresolved;
			return false;
		}
	}

	async function retryReorderBaselineRefresh() {
		if (reorderBaselineStatus !== REORDER_BASELINE_STATUS.unresolved) {
			return;
		}
		if (await refreshReorderBaseline()) {
			toastSuccess(m.gift_reorder_recovery_success());
		} else {
			toastError(m.gift_reorder_save_error_unresolved());
		}
	}

	const reorderPersistenceQueue = createLatestAsyncQueue<ReorderGiftsInput>(
		async (reorderInput) => {
			await reorderGifts(reorderInput);
		},
		async (thrown) => {
			console.error('Failed to reorder gifts:', thrown);
			const baselineRecovered = await refreshReorderBaseline();
			toastError(
				baselineRecovered
					? m.gift_reorder_save_error_recovered()
					: m.gift_reorder_save_error_unresolved(),
			);
		},
		mergeReorderGiftsInputs,
	);
	const viewMode = $derived(
		presentedGiftViewMode(giftsContext.viewMode.current, {
			narrowViewport: narrowViewport.current,
			temporaryCardView: reorderMode || giftSelection.active,
		}),
	);
	let cardColumnCapacity = $state<number | null>(null);
	const canMaintainReorderMode = $derived(canManage && !isArchived);
	// Grouped reorder shows every level or category, so their definitions must be loaded first.
	const reorderGroupDefinitionsReady = $derived.by(() => {
		switch (giftsContext.effectiveGrouping.current) {
			case GIFT_GROUPING_OPTIONS.priority:
				return priorityLevelsReady;
			case GIFT_GROUPING_OPTIONS.category:
				return categoriesReady;
			default:
				return true;
		}
	});
	const canEnterReorderMode = $derived(
		!isGiftDataLoading &&
			wishlist.shortId === shortId &&
			reorderBaselineVerified &&
			canMaintainReorderMode,
	);
	const canStartReorderFromGift = $derived(canEnterReorderMode && !reorderMode);
	const reorderGroups = $derived.by<GiftReorderGroup[]>(() => {
		switch (reorderGroupField) {
			case GIFT_GROUPING_OPTIONS.priority:
				return priorityReorderGroups(priorityLevels);
			case GIFT_GROUPING_OPTIONS.category:
				return categoryReorderGroups(categoryOptions, getLocale());
			default:
				return [];
		}
	});
	const reorderGroupsByKey = $derived(new Map(reorderGroups.map((group) => [group.key, group])));

	function withReorderGroupChange(giftItem: GiftByRole): GiftByRole {
		const change = reorderGroupChanges[giftItem.id];
		if (change?.categoryIds !== undefined) {
			return withGiftCategoryIds(giftItem, change.categoryIds, categoryOptions);
		}
		const group =
			change === undefined
				? undefined
				: reorderGroupsByKey.get(reorderGroupKey(change.field, change.value));
		return group === undefined ? giftItem : withReorderGroup(giftItem, group);
	}

	/** The saved-or-queued session order with optimistic group changes applied. */
	const reorderCommittedGifts = $derived(
		(reorderActiveIds === null
			? activeGiftsInOwnerOrder(giftsContext.effectiveGifts.current)
			: resolveActiveGiftOrder(giftsContext.effectiveGifts.current, reorderActiveIds)
		).map(withReorderGroupChange),
	);
	const reorderModeGifts = $derived.by(() => {
		const placement = reorderPreviewPlacement;
		const field = reorderGroupField;
		if (placement === null || field === null) {
			return reorderCommittedGifts;
		}
		const giftsById = new Map(reorderCommittedGifts.map((giftItem) => [giftItem.id, giftItem]));
		const targetGroup = reorderGroupsByKey.get(placement.groupKey);
		return applyReorderPlacement(
			reorderCommittedGifts.map((giftItem) => giftItem.id),
			reorderGroupKeyLookup(reorderCommittedGifts, field),
			placement,
		).flatMap((giftId) => {
			const giftItem = giftsById.get(giftId);
			if (giftItem === undefined) {
				return [];
			}
			return giftId === placement.giftId && targetGroup !== undefined
				? [withReorderGroup(giftItem, targetGroup)]
				: [giftItem];
		});
	});
	const reorderPresentationGifts = $derived(
		recipientViewPreview ? projectGiftsForRecipient(reorderModeGifts) : reorderModeGifts,
	);
	const giftSections = $derived.by<GiftSection[]>(() => {
		if (!reorderMode) {
			return giftsContext.giftSections.current;
		}
		if (reorderGroupField !== null) {
			return buildReorderSections(
				reorderPresentationGifts,
				reorderGroupField,
				reorderGroups,
				reorderCommittedGifts,
			);
		}
		return reorderPresentationGifts.length === 0
			? []
			: [
					{
						kind: GIFT_SECTION_KINDS.available,
						key: 'reorder',
						label: null,
						gifts: reorderPresentationGifts,
					},
				];
	});
	const displayedGifts = $derived(
		reorderMode ? reorderModeGifts : giftsContext.sortedAndFilteredGifts.current,
	);
	const totalCount = $derived(giftsContext.giftCount.current);
	const headerGiftCount = $derived(isGiftDataLoading && gifts.length === 0 ? null : totalCount);
	const isFilteredEmpty = $derived(!reorderMode && displayedGifts.length === 0 && totalCount > 0);
	const isEmpty = $derived(reorderMode ? reorderModeGifts.length === 0 : totalCount === 0);
	const visibleGiftIds = $derived(displayedGifts.map((giftItem) => giftItem.id));
	const selectionSnapshot = $derived(giftSelection.snapshot(visibleGiftIds));
	const selectedGiftRows = $derived(
		giftSelection.active
			? gifts.filter((giftItem) => giftSelection.isSelected(giftItem.id))
			: [],
	);
	function commonSelectionValue<Value>(values: Value[]): Value | undefined {
		if (values.length === 0) {
			return undefined;
		}
		return values.every((value) => value === values[0]) ? values[0] : undefined;
	}
	const commonPriorityId = $derived(
		commonSelectionValue(selectedGiftRows.map((giftItem) => giftItem.priorityLevelId)),
	);
	const selectionCategoryChoices = $derived(
		giftCategoryChoices(
			selectedGiftRows.map((giftItem) => giftItem.categoryIds),
			categoryOptions.map((category) => category.id),
		),
	);
	const commonImageFit = $derived(
		commonSelectionValue(
			selectedGiftRows.map((giftItem) => {
				const mode = giftEditorModeFromMeta(giftItem.imageMeta);
				return mode === IMAGE_EDITOR_MODES.manual ? undefined : mode;
			}),
		),
	);
	const commonImageBackground = $derived(
		commonSelectionValue(
			selectedGiftRows.map((giftItem) => giftItem.imageMeta?.bgColor ?? null),
		),
	);
	const commonReceived = $derived(
		commonSelectionValue(selectedGiftRows.map((giftItem) => giftItem.received)),
	);
	let bulkPending = $state<PendingGiftBulkActionDescriptor | null>(null);
	let bulkCopyOpen = $state(false);
	let bulkCopyLoading = $state(false);
	let bulkCopySubmitting = $state(false);
	let bulkCopyDestinationId = $state('');
	let bulkCopyReturnToActions = $state<(() => void) | null>(null);
	let bulkCopyDestinations = $state.raw<BulkCopyDestination[]>([]);
	let bulkCopyCreateOpen = $state(false);
	let bulkShareOpen = $state(false);
	let bulkShareReturnToActions = $state<(() => void) | null>(null);
	// Set only for a list created by this flow, which a failed copy deletes while still empty (issue #557).
	let bulkCopyCreatedDestination = $state<CreatedWishlist | null>(null);
	// Moving gifts out (copy, then remove the unreserved sources) is a permanent wishlist's workflow;
	// once the list was shared, its recipient may only copy (issue #479).
	let bulkCopyRemovesSources = $state(false);
	let bulkCopyLinksCopies = $state(true);
	// The gift whose own copy „Odpojit kopie“ removes from its link group.
	let contextUnlinkGift = $state<GiftByRole | null>(null);
	const bulkCopyOffersSourceRemoval = $derived(
		wishlist.kind === WISHLIST_KIND.permanent &&
			(!isRecipient || recipientMayMoveGifts(wishlist)),
	);
	let hiddenConfirmOpen = $state(false);
	let deferredBulkAction = $state<GiftBulkAction | null>(null);
	let contextSession = $state<GiftContextSession<GiftByRole> | null>(null);
	let nextContextSessionId = 0;
	let nativeContextOpen = $state(false);
	let programmaticOpen = $state(false);
	let queuedContextAction = $state<{ sessionId: number; run: () => void } | null>(null);
	const receivedPendingGiftIds = new SvelteSet<string>();
	// Keep content hosts mounted before first invocation; a fallback supplies inert render data only.
	const contextActionGift = $derived(
		contextSession === null
			? (gifts[0] ?? null)
			: (gifts.find((giftItem) => giftItem.id === contextSession?.gift.id) ??
					contextSession.gift),
	);
	const contextPlacementSnapshot = $derived.by(() => {
		if (contextSession?.invocation.kind !== 'more') {
			return undefined;
		}
		const snapshot = contextSession.invocation.placementSnapshot;
		const receivedPending = receivedPendingGiftIds.has(contextSession.gift.id);
		const pendingActions = snapshot.pendingActions.filter((action) => action !== 'received');
		const disabledActions = snapshot.disabledActions.filter(
			(action) => action !== 'received' || !snapshot.pendingActions.includes('received'),
		);
		return {
			...snapshot,
			pendingActions: receivedPending
				? includeContextAction(pendingActions, 'received')
				: pendingActions,
			disabledActions,
		};
	});
	const contextMobile = $derived(
		contextSession?.invocation.kind === 'longpress' ||
			(contextSession?.invocation.kind === 'more' &&
				contextSession.invocation.surface === 'sheet'),
	);
	const contextAnchor = $derived(
		contextSession?.invocation.kind === 'more' ? contextSession.invocation.anchor : null,
	);
	const contextAnchorPoint = $derived(
		contextSession?.invocation.kind === 'native'
			? contextSession.invocation.point
			: { x: 0, y: 0 },
	);
	const activeContextGiftId = $derived(
		programmaticOpen && contextAnchor !== null ? contextSession?.gift.id : null,
	);
	const contextSurface = $derived(narrowViewport.current ? 'dialog' : 'menu');
	const viewerMoreOpen = $derived(
		selectedPresentationGift !== null && activeContextGiftId === selectedPresentationGift.id,
	);

	// Exiting selection clears it, so only an active selection can hold removed gifts.
	$effect(() => {
		if (giftSelection.active) {
			giftSelection.reconcileExisting(gifts.map((giftItem) => giftItem.id));
		}
	});
	$effect(() => {
		const session = contextSession;
		if (
			session !== null &&
			(!gifts.some((giftItem) => giftItem.id === session.gift.id) ||
				giftSelection.active ||
				narrowViewport.current !== session.viewportAtOpen)
		) {
			nativeContextOpen = false;
			programmaticOpen = false;
		}
	});

	function reservationContextFor(giftItem: GiftByRole) {
		if (hideReservationState || !('myReservationId' in giftItem)) {
			return {
				canReserve: false,
				ownsReservation: false,
				canTrackPurchased: false,
				purchased: false,
			};
		}
		const ownsReservation = giftItem.myReservationId !== null;
		return {
			// This is presentation of existing domain state, not a responsive permission guess:
			// visitors and správci receive reservation fields; recipients and preview projections do not.
			canReserve: ownsReservation || !giftItem.isFullyReserved,
			ownsReservation,
			canTrackPurchased: canTrackPurchase({ isAuthenticated, isArchived, ownsReservation }),
			purchased: giftsContext.purchased.isPurchased(giftItem),
		};
	}

	function releaseContextFor(giftItem: GiftByRole) {
		return {
			releaseCapability: wishlist.reservationReleaseCapability,
			releaseLedgerCount: releaseLedgers[giftItem.id]?.length ?? 0,
		};
	}

	function contextActionsFor(giftItem: GiftByRole, origin: GiftContextOrigin = 'card') {
		const primaryUrl = giftItem.links?.[0]?.url ?? null;
		const reservationContext = reservationContextFor(giftItem);
		return giftContextActions({
			role,
			primaryUrl: normalizeGiftUrl(primaryUrl),
			readOnly: isArchived,
			canEdit: true,
			canReorder: canStartReorderFromGift,
			isLinked: giftItem.linkedCopies.length > 0,
			...reservationContext,
			...releaseContextFor(giftItem),
			origin,
		});
	}

	function visibleDirectContextActions(giftItem: GiftByRole): GiftContextAction[] {
		const actions: GiftContextAction[] = [];
		const reservationContext = reservationContextFor(giftItem);
		if (
			!isArchived &&
			(role === WISHLIST_ROLES.recipient || role === WISHLIST_ROLES.moderator)
		) {
			actions.push('received');
		}
		if (reservationContext.canReserve) {
			actions.push(reservationContext.ownsReservation ? 'cancel-reservation' : 'reserve');
		}
		if (reservationContext.canTrackPurchased) {
			actions.push('purchased');
		}
		return actions;
	}

	function hasAdditionalContextActions(giftItem: GiftByRole) {
		return hasAdditionalGiftContextActions(
			contextActionsFor(giftItem),
			visibleDirectContextActions(giftItem),
		);
	}

	function includeContextAction(
		actions: readonly GiftContextAction[],
		action: GiftContextAction,
	): readonly GiftContextAction[] {
		return actions.includes(action) ? actions : [...actions, action];
	}

	function openContextActions(
		giftItem: GiftByRole,
		invocation: GiftContextInvocation,
		origin: GiftContextOrigin = 'card',
	): boolean {
		const availableActions = contextActionsFor(giftItem, origin);
		if (giftSelection.active || availableActions.length === 0) {
			return false;
		}
		const viewportAtOpen = narrowViewport.current;
		const id = ++nextContextSessionId;
		const placementSnapshot =
			invocation.kind === 'more' && receivedPendingGiftIds.has(giftItem.id)
				? {
						...invocation.placementSnapshot,
						pendingActions: includeContextAction(
							invocation.placementSnapshot.pendingActions,
							'received',
						),
						disabledActions: includeContextAction(
							invocation.placementSnapshot.disabledActions,
							'received',
						),
					}
				: invocation.kind === 'more'
					? invocation.placementSnapshot
					: undefined;
		contextSession = {
			id,
			gift: giftItem,
			origin,
			viewportAtOpen,
			invocation:
				invocation.kind === 'native'
					? invocation
					: invocation.kind === 'longpress'
						? { kind: 'longpress', surface: 'sheet' }
						: {
								kind: 'more',
								anchor: invocation.anchor,
								surface: viewportAtOpen ? 'sheet' : 'menu',
								placementSnapshot:
									placementSnapshot ?? invocation.placementSnapshot,
							},
		};
		queuedContextAction = null;
		if (invocation.kind !== 'native') {
			// The native menu's content unmounts with this session, so it must not stay open.
			nativeContextOpen = false;
			programmaticOpen = true;
		}
		void ensurePriorityLevels();
		return true;
	}

	function openViewerMore(
		anchor: HTMLButtonElement,
		placementSnapshot: GiftActionPlacementSnapshot,
	) {
		if (selectedPresentationGift !== null) {
			openContextActions(
				selectedPresentationGift,
				{ kind: 'more', anchor, placementSnapshot },
				'viewer',
			);
		}
	}

	function requestContextClose() {
		nativeContextOpen = false;
		programmaticOpen = false;
	}

	function finishContextAction(policy: GiftContextFinishPolicy, callback: () => void) {
		const session = contextSession;
		if (session === null) {
			return;
		}
		if (policy === 'handoff') {
			queuedContextAction = { sessionId: session.id, run: callback };
		} else {
			callback();
		}
		requestContextClose();
	}

	async function completeContextClose(sessionId = contextSession?.id) {
		const session = contextSession;
		if (
			sessionId === undefined ||
			session?.id !== sessionId ||
			nativeContextOpen ||
			programmaticOpen
		) {
			return;
		}
		await tick();
		if (contextSession?.id !== sessionId || nativeContextOpen || programmaticOpen) {
			return;
		}
		const queued = queuedContextAction?.sessionId === sessionId ? queuedContextAction : null;
		if (queued !== null) {
			queuedContextAction = null;
			queued.run();
		} else if (session.invocation.kind === 'more') {
			resolveGiftContextFocusTarget(
				session.invocation.anchor,
				session.gift.id,
				wishlistPageElement ?? document,
			)?.focus({ preventScroll: true });
		} else if (session.invocation.kind === 'native' && session.invocation.fromKeyboard) {
			resolveGiftCardFocusTarget(session.gift.id, wishlistPageElement ?? document)?.focus({
				preventScroll: true,
			});
		}
		if (contextSession?.id === sessionId) {
			contextSession = null;
		}
	}

	// Updates of one gift reach the server in call order; More-menu changes also show at once.
	const giftUpdateQueueTails = new Map<string, Promise<void>>();

	async function updateContextGift(update: {
		priorityLevelId?: string | null;
		categoryIds?: string[];
	}) {
		const gift = contextSession?.gift;
		if (gift === undefined || giftsQuery === null) {
			return;
		}
		const giftId = gift.id;
		const { priorityLevelId, categoryIds } = update;
		// A level missing from the loaded list has no label to show, so only the server applies it.
		const priorityLevel =
			priorityLevelId === undefined
				? undefined
				: priorityLevelId === null
					? null
					: priorityLevels.find((level) => level.id === priorityLevelId);
		const wishlistCategories = categoryOptions;
		// Shown at once; only the queued send below releases it, so nothing may run in between.
		const override = giftsQuery.withOverride((result) => {
			const withPriority =
				priorityLevel === undefined
					? result
					: withGiftPriority(result, giftId, priorityLevel);
			return categoryIds === undefined
				? withPriority
				: withGiftCategories(withPriority, giftId, categoryIds, wishlistCategories);
		});
		try {
			await runSerially(giftUpdateQueueTails, giftId, () =>
				sendWithOverrides([override], () => updateGiftRemote({ id: giftId, ...update })),
			);
			toastSuccess(m.toast_gift_updated());
		} catch (thrown) {
			toastError(translateServerError(thrown));
		}
	}

	function settlePriorityLevels(targetWishlistId: string, succeeded: boolean) {
		const nextState = settlePriorityLevelLoad(
			{
				ownerWishlistId: priorityLevelsOwnerWishlistId,
				loadedWishlistId: priorityLevelsWishlistId,
				requestedWishlistId: priorityLevelsRequestedForWishlistId,
				loadPromise: priorityLevelsLoadPromise,
			},
			targetWishlistId,
			succeeded,
		);
		priorityLevelsWishlistId = nextState.loadedWishlistId;
		priorityLevelsRequestedForWishlistId = nextState.requestedWishlistId;
		priorityLevelsLoadPromise = nextState.loadPromise;
	}

	// Prefetched on intent (pointer or focus on an add-gift trigger), never on page load: a load-time
	// prefetch adds a Worker request to every manager visit, over the wishlist-view request budget
	// (#108, `tests/release/request-budgets`); intent still lets the first gift dialog open at once.
	async function ensurePriorityLevels(targetWishlistId = wishlist.id): Promise<void> {
		if (!browser || !canManage) {
			return;
		}
		if (priorityLevelsWishlistId === targetWishlistId) {
			return;
		}
		if (
			priorityLevelsLoadPromise !== null &&
			priorityLevelsRequestedForWishlistId === targetWishlistId
		) {
			return priorityLevelsLoadPromise;
		}
		priorityLevelsRequestedForWishlistId = targetWishlistId;
		const levelsQuery = getPriorityLevels(targetWishlistId);
		// A failed query stays cached with its rejection, so a retry has to refetch it.
		const levelsResponse =
			levelsQuery.error === undefined
				? levelsQuery
				: levelsQuery.refresh().then(() => levelsQuery);
		const requestPromise = levelsResponse
			.then((levels) => {
				if (wishlist.id !== targetWishlistId) {
					return;
				}
				priorityLevels = levels;
				settlePriorityLevels(targetWishlistId, true);
			})
			.catch(() => {
				if (wishlist.id !== targetWishlistId) {
					return;
				}
				priorityLevels = [];
				settlePriorityLevels(targetWishlistId, false);
			});
		priorityLevelsLoadPromise = requestPromise;
		return requestPromise;
	}

	function enterSelection(giftId?: string) {
		clearReorderSession();
		giftSelection.enter(giftId);
		void ensurePriorityLevels();
		// Selection is the intent signal for the bulk copy dialog its toolbar opens.
		giftBulkCopyDialogLoader.preload();
	}

	async function applyBulkAction(action: GiftBulkAction, hiddenConfirmed = false) {
		if (bulkPending !== null || selectionSnapshot.selectedIds.length === 0) {
			return;
		}
		if (selectionSnapshot.hiddenIds.length > 0 && !hiddenConfirmed) {
			deferredBulkAction = action;
			hiddenConfirmOpen = true;
			return;
		}
		const selectedIds = [...selectionSnapshot.selectedIds];
		const selectedCount = selectedIds.length;
		const mutatedWishlistId = wishlist.id;
		bulkPending = { action: action.action, count: selectedCount };
		try {
			const result = await bulkUpdateGifts({
				wishlistId: mutatedWishlistId,
				giftIds: selectedIds,
				...action,
			});
			if (
				action.action === 'received' &&
				action.received &&
				!giftsContext.filters.current.showReceived
			) {
				giftsContext.filters.current = {
					...giftsContext.filters.current,
					showReceived: true,
				};
			}
			if (action.action === 'received') {
				const priorReceived = result.priorReceived;
				showToast({
					tone: 'success',
					title: m.gift_bulk_success({ count: selectedCount }),
					actionLabel: m.gift_bulk_undo(),
					onAction: () => void restoreBulkReceived(mutatedWishlistId, priorReceived),
				});
			} else {
				toastSuccess(m.gift_bulk_success({ count: selectedCount }));
			}
		} catch (thrown) {
			toastError(translateServerError(thrown));
		} finally {
			bulkPending = null;
			hiddenConfirmOpen = false;
			deferredBulkAction = null;
		}
	}

	async function openBulkCopy(returnToActions?: () => void) {
		if (bulkCopySubmitting || selectionSnapshot.selectedIds.length === 0) {
			return;
		}
		bulkCopyReturnToActions = returnToActions ?? null;
		bulkCopyOpen = true;
		// The copy dialog offers creating the destination list.
		createWishlistModalLoader.preload();
		bulkCopyLoading = true;
		bulkCopyDestinationId = '';
		bulkCopyRemovesSources = false;
		bulkCopyLinksCopies = true;
		bulkCopyCreatedDestination = null;
		try {
			bulkCopyDestinations = await getBulkCopyDestinations({
				sourceWishlistId: wishlist.id,
				giftIds: [...selectionSnapshot.selectedIds],
			});
			bulkCopyDestinationId = bulkCopyDestinations[0]?.id ?? NEW_WISHLIST_DESTINATION;
		} catch (thrown) {
			bulkCopyDestinations = [];
			toastError(translateServerError(thrown));
		} finally {
			bulkCopyLoading = false;
		}
	}

	function openBulkShare(returnToActions?: () => void) {
		if (selectionSnapshot.selectedIds.length === 0) {
			return;
		}
		bulkShareReturnToActions = returnToActions ?? null;
		bulkShareOpen = true;
	}

	function handleBulkShareOpenChange(open: boolean) {
		bulkShareOpen = open;
		if (!open) {
			bulkShareReturnToActions = null;
		}
	}

	function returnFromBulkShare() {
		const returnToActions = bulkShareReturnToActions;
		bulkShareOpen = false;
		bulkShareReturnToActions = null;
		returnToActions?.();
	}

	function handleBulkCopyOpenChange(open: boolean) {
		bulkCopyOpen = open;
		if (!open) {
			bulkCopyReturnToActions = null;
		}
	}

	function returnFromBulkCopy() {
		const returnToActions = bulkCopyReturnToActions;
		bulkCopyOpen = false;
		bulkCopyReturnToActions = null;
		returnToActions?.();
	}

	function bulkCopySuccessMessage(
		copiedCount: number,
		removedCount: number,
		linkedCount: number,
	) {
		if (linkedCount > 0) {
			return removedCount > 0
				? m.gift_bulk_copy_moved_linked_success({
						count: copiedCount,
						removed: removedCount,
						linked: linkedCount,
					})
				: m.gift_bulk_copy_linked_success({ count: copiedCount, linked: linkedCount });
		}
		return removedCount > 0
			? m.gift_bulk_copy_moved_success({ count: copiedCount, removed: removedCount })
			: m.gift_bulk_copy_success({ count: copiedCount });
	}

	/**
	 * Linking is left to the server, which links each copy whose gift can link to the destination:
	 * a selection may mix gifts that can and cannot, and a list created by this flow has a
	 * recipient the dialog never saw. An explicit `true` would fail the whole copy instead.
	 */
	function bulkCopyLinkRequest(destinationWishlistId: string): { linkCopies?: boolean } {
		const destination = bulkCopyDestinations.find(({ id }) => id === destinationWishlistId);
		return !bulkCopyLinksCopies || destination?.linkable === false ? { linkCopies: false } : {};
	}

	function bulkCopySuccessToast(message: string, destinationId: string) {
		const created = bulkCopyCreatedDestination;
		if (created?.id !== destinationId) {
			toastSuccess(message);
			return;
		}
		showToast({
			tone: 'success',
			title: message,
			actionLabel: m.gift_bulk_copy_open_destination(),
			onAction: () =>
				void goto(localizeInternalHref(resolve('/(app)/w/[id]', { id: created.shortId }))),
		});
	}

	function closeContextUnlink(open: boolean) {
		if (!open) {
			contextUnlinkGift = null;
		}
	}

	function confirmBulkCopy() {
		if (bulkCopyDestinationId === NEW_WISHLIST_DESTINATION) {
			// Hidden rather than stacked: the mobile copy sheet would otherwise sit above the modal.
			bulkCopyOpen = false;
			bulkCopyCreateOpen = true;
			return;
		}
		void submitBulkCopy();
	}

	/** Closing creation, cancelled or done, returns to the copy dialog, which shows the copy's progress. */
	function setBulkCopyCreateOpen(open: boolean) {
		bulkCopyCreateOpen = open;
		if (!open) {
			bulkCopyOpen = true;
		}
	}

	function copyIntoCreatedWishlist(created: CreatedWishlist) {
		bulkCopyCreatedDestination = created;
		bulkCopyDestinations = [
			{
				id: created.id,
				title: created.title,
				status: created.status,
				recipientDisplayName: created.recipientName ?? data.user?.name ?? '',
				linkable: null,
			},
			...bulkCopyDestinations,
		];
		bulkCopyDestinationId = created.id;
		void submitBulkCopy();
	}

	async function submitBulkCopy() {
		if (
			bulkCopySubmitting ||
			bulkCopyDestinationId === '' ||
			selectionSnapshot.selectedIds.length === 0
		) {
			return;
		}
		const selectedIds = [...selectionSnapshot.selectedIds];
		const destinationWishlistId = bulkCopyDestinationId;
		const removeUnreservedSources = bulkCopyOffersSourceRemoval && bulkCopyRemovesSources;
		bulkCopySubmitting = true;
		try {
			const { removedSourceIds, linkedIds } = await bulkCopyGifts({
				sourceWishlistId: wishlist.id,
				destinationWishlistId,
				giftIds: selectedIds,
				...(removeUnreservedSources ? { removeUnreservedSources } : {}),
				...bulkCopyLinkRequest(destinationWishlistId),
			});
			bulkCopySuccessToast(
				bulkCopySuccessMessage(
					selectedIds.length,
					removedSourceIds.length,
					linkedIds.length,
				),
				destinationWishlistId,
			);
			returnFromBulkCopy();
		} catch (thrown) {
			await handleFailedBulkCopy(destinationWishlistId, thrown);
		} finally {
			bulkCopySubmitting = false;
		}
	}

	/**
	 * A list this flow created for the failed copy is deleted while still empty, returning the dialog
	 * to its pre-creation state so a retry creates a fresh list (issue #557). If it already has gifts,
	 * the copy committed before its response was lost, so the list is kept and stays selected.
	 */
	async function handleFailedBulkCopy(destinationWishlistId: string, thrown: unknown) {
		const created = bulkCopyCreatedDestination;
		const cleanup =
			created?.id === destinationWishlistId
				? await deleteCreatedDestinationIfEmpty(created.id)
				: 'notCreated';
		if (cleanup === 'kept' && created !== null) {
			void getGiftsByWishlistShortId(shortId).refresh();
			showToast({
				tone: 'warning',
				title: m.gift_bulk_copy_outcome_unknown(),
				actionLabel: m.gift_bulk_copy_open_destination(),
				onAction: () =>
					void goto(
						localizeInternalHref(resolve('/(app)/w/[id]', { id: created.shortId })),
					),
			});
			return;
		}
		toastError(translateServerError(thrown));
		if (cleanup === 'deleted') {
			bulkCopyCreatedDestination = null;
			bulkCopyDestinations = bulkCopyDestinations.filter(
				(destination) => destination.id !== destinationWishlistId,
			);
			bulkCopyDestinationId = NEW_WISHLIST_DESTINATION;
		}
	}

	async function deleteCreatedDestinationIfEmpty(
		createdWishlistId: string,
	): Promise<'deleted' | 'kept' | 'cleanupFailed'> {
		try {
			return (await deleteWishlistIfEmpty(createdWishlistId)) ? 'deleted' : 'kept';
		} catch (thrown) {
			console.error('Failed to delete the wishlist created for a failed bulk copy:', thrown);
			return 'cleanupFailed';
		}
	}

	async function restoreBulkReceived(mutatedWishlistId: string, states: Record<string, boolean>) {
		if (bulkPending !== null) {
			return;
		}
		bulkPending = { action: 'restoreReceived', count: Object.keys(states).length };
		try {
			await bulkUpdateGifts({
				wishlistId: mutatedWishlistId,
				giftIds: Object.keys(states),
				action: 'restoreReceived',
				states,
			});
			toastSuccess(m.gift_bulk_undo_success());
		} catch (thrown) {
			toastError(translateServerError(thrown));
		} finally {
			bulkPending = null;
		}
	}

	function confirmHiddenBulkAction() {
		const action = deferredBulkAction;
		hiddenConfirmOpen = false;
		if (action !== null) {
			void applyBulkAction(action, true);
		}
	}

	$effect(() => {
		if (reorderMode && !canMaintainReorderMode) {
			clearReorderSession();
		}
	});

	$effect(() => {
		if (
			canManage &&
			giftsContext.effectiveGrouping.current === GIFT_GROUPING_OPTIONS.priority
		) {
			untrack(() => void ensurePriorityLevels());
		}
	});

	// ── Computed: can user edit/delete the selected gift? ────────────────────

	// Ticking clock driving the live grace countdown + re-lock (issue #83); seeded now, advanced by
	// the effect below while the modal is open.
	let graceClockNow = $state(new Date());

	// On a permanent wishlist only reserved gifts keep the post-share locks. An ordinary recipient
	// never sees reservations, so their gifts read as unreserved and the server rejects an edit to
	// a reserved one; the recipient gift-change warning tells them so up front (issue #479).
	const selectedGiftHasVisibleReservation = $derived(
		selectedGift !== null && 'reservedCount' in selectedGift && selectedGift.reservedCount > 0,
	);
	const selectedGiftFollowsStrictPostShareRules = $derived(
		selectedGift !== null &&
			giftFollowsStrictPostShareRules(wishlist.kind, selectedGiftHasVisibleReservation),
	);

	// Full edit grace: a pre-share gift is fully editable for 2 minutes after sharing only.
	// Later edits update the transparency badge but never reopen name/delete grace.
	const selectedFullEditGraceExpiresAt = $derived.by(() => {
		// Post-share edit locks bind the linked recipient (the person the list is for), never a
		// správce — a moderator edits freely. Self-promotion changes only reservation visibility,
		// so a self-promoted recipient stays subject to the lock.
		if (
			selectedGift === null ||
			!isRecipient ||
			wishlist.sharedAt === null ||
			!selectedGiftFollowsStrictPostShareRules
		) {
			return null;
		}
		return preShareOwnerFullEditGraceExpiresAt({
			wishlistSharedAt: wishlist.sharedAt,
			giftCreatedAt: selectedGift.createdAt,
		});
	});

	const selectedDeleteGraceExpiresAt = $derived.by(() => {
		if (
			selectedGift === null ||
			!isRecipient ||
			wishlist.sharedAt === null ||
			!selectedGiftFollowsStrictPostShareRules
		) {
			return null;
		}
		return ownerSharedGiftDeleteGraceExpiresAt({
			wishlistSharedAt: wishlist.sharedAt,
			giftCreatedAt: selectedGift.createdAt,
		});
	});
	const selectedClockExpiresAt = $derived(
		selectedFullEditGraceExpiresAt ?? selectedDeleteGraceExpiresAt,
	);
	const isSelectedGiftWithinFullEditGrace = $derived(
		selectedFullEditGraceExpiresAt !== null &&
			graceClockNow.getTime() < selectedFullEditGraceExpiresAt.getTime(),
	);
	const isSelectedGiftWithinDeleteGrace = $derived(
		selectedDeleteGraceExpiresAt !== null &&
			graceClockNow.getTime() < selectedDeleteGraceExpiresAt.getTime(),
	);
	const selectedActiveGraceExpiresAt = $derived(
		isSelectedGiftWithinFullEditGrace
			? selectedFullEditGraceExpiresAt
			: isSelectedGiftWithinDeleteGrace
				? selectedDeleteGraceExpiresAt
				: null,
	);
	const selectedGraceMessage = $derived(
		isSelectedGiftWithinFullEditGrace ? m.gift_grace_hint : m.gift_delete_grace_hint,
	);

	// Advance the clock once per second while the modal is open; self-stops once the window closes
	// and is torn down when the modal closes (no timer leak).
	$effect(() => {
		if (!giftModalOpen || selectedClockExpiresAt === null) {
			return;
		}
		const expiry = selectedClockExpiresAt.getTime();
		graceClockNow = new Date();
		const id = setInterval(() => {
			graceClockNow = new Date();
			if (graceClockNow.getTime() >= expiry) {
				clearInterval(id); // window closed – the lock has already flipped
			}
		}, 1000);
		return () => clearInterval(id);
	});

	// Post-share-locked means a pre-share gift's initial full-edit grace has closed.
	const postShareLockSelectedGift = $derived(
		selectedFullEditGraceExpiresAt !== null && !isSelectedGiftWithinFullEditGrace,
	);

	// A shared linked copy freezes the name of every copy; the server enforces the other frozen fields.
	const selectedGiftFreezingLinkedCopy = $derived(
		selectedGift?.linkedCopies.find(
			(copy) =>
				copy.editsFrozenFrom !== null &&
				copy.editsFrozenFrom.getTime() <= graceClockNow.getTime(),
		) ?? null,
	);

	const canDeleteSelectedGift = $derived.by(() => {
		if (selectedGift === null) {
			return false;
		}
		if (postShareLockSelectedGift) {
			return false;
		}
		if (selectedGiftHasVisibleReservation) {
			return false;
		}
		if (isRecipient && wishlist.sharedAt !== null && selectedGiftFollowsStrictPostShareRules) {
			return isSelectedGiftWithinDeleteGrace;
		}
		return true;
	});

	// ── Event handlers ───────────────────────────────────────────────────────

	function handleModeratorsOpened() {
		moderatorPanelOpen = true;
	}

	function handleEditRecipientOpened() {
		recipientEditDialogOpen = true;
	}

	// Recipient change via the shared dialog (issue #150): the flip/rename command
	// single-flight-refreshes the page query (role, „Spravuje" line) and, for the flip, the
	// Moje seznamy/Spravované dashboards (issue #108) — nothing left to do here.
	async function handleRecipientChanged() {}

	function handleShareOpened() {
		sharingContext.openWizard();
	}

	function handleSettingsOpened() {
		settingsModalTab = WISHLIST_SETTINGS_TABS.details;
		settingsModalOpen = true;
	}

	function handleEditImage() {
		settingsModalTab = WISHLIST_SETTINGS_TABS.image;
		settingsModalOpen = true;
	}

	/** Loads, or retries after a failure, the levels or categories grouped reorder displays. */
	async function ensureReorderGroupDefinitions(): Promise<void> {
		if (reorderGroupDefinitionsReady) {
			return;
		}
		if (giftsContext.effectiveGrouping.current === GIFT_GROUPING_OPTIONS.priority) {
			await ensurePriorityLevels();
		} else if (categoriesQuery !== null) {
			try {
				await (categoriesQuery.error === undefined
					? categoriesQuery
					: categoriesQuery.refresh());
			} catch (thrown) {
				console.error('Failed to load gift categories for reorder:', thrown);
			}
		}
	}

	/** Definitions that cannot load fall back to the ungrouped reorder instead of blocking entry. */
	async function enterReorderMode() {
		await ensureReorderGroupDefinitions();
		if (!canEnterReorderMode || reorderMode) {
			return;
		}
		reorderActiveIds = activeGiftsInOwnerOrder(giftsContext.effectiveGifts.current).map(
			(giftItem) => giftItem.id,
		);
		reorderGrouping = reorderGroupDefinitionsReady
			? giftsContext.effectiveGrouping.current
			: GIFT_GROUPING_OPTIONS.none;
		reorderGroupChanges = {};
		reorderPreviewPlacement = null;
		reorderMode = true;
	}

	function canFinishReorderMode(savesSucceeded: boolean): boolean {
		return (
			reorderBaselineVerified &&
			(savesSucceeded || reorderBaselineStatus === REORDER_BASELINE_STATUS.recovered)
		);
	}

	async function finishReorderMode() {
		if (!reorderMode || reorderDonePending) {
			return;
		}
		reorderDonePending = true;
		const savesSucceeded = await reorderPersistenceQueue.whenIdle();
		reorderDonePending = false;
		if (!canFinishReorderMode(savesSucceeded)) {
			return;
		}
		clearReorderSession();
	}

	/** Hands keyboard focus to the chosen gift's grip so arrow keys can move it right away. */
	async function enterReorderModeFromGift(giftId: string) {
		await enterReorderMode();
		if (!reorderMode) {
			return;
		}
		await tick();
		resolveGiftReorderGripFocusTarget(giftId, wishlistPageElement ?? document)?.focus();
	}

	async function handleReorderModeChange(active: boolean) {
		if (active) {
			await enterReorderMode();
			return;
		}
		await finishReorderMode();
	}

	function handleViewModeChange(mode: GiftViewMode) {
		if (mode !== giftsContext.viewMode.current) {
			giftsContext.viewMode.current = mode;
		}
	}

	let wishlistPageElement = $state<HTMLElement | null>(null);
	let receivedAnnouncement = $state('');
	function handleSortChange(sort: GiftSortOption) {
		if (sort !== giftsContext.sortOption.current) {
			giftsContext.sortOption.current = sort;
		}
	}

	function sameFilterValues(previous: readonly string[], next: readonly string[]) {
		return previous.length === next.length && previous.every((value) => next.includes(value));
	}

	function handleFilterChange(filters: GiftFilters) {
		const previous = giftsContext.filters.current;
		const scalarKeys = ['availableOnly', 'withLinkOnly', 'likedOnly', 'showReceived'] as const;
		if (
			scalarKeys.every((key) => previous[key] === filters[key]) &&
			sameFilterValues(previous.categoryValues, filters.categoryValues) &&
			sameFilterValues(previous.priorityValues, filters.priorityValues) &&
			sameFilterValues(previous.storeValues, filters.storeValues)
		) {
			return;
		}
		giftsContext.filters.current = filters;
	}

	function handleGroupingChange(grouping: GiftGroupingOption) {
		if (grouping !== giftsContext.grouping.current) {
			giftsContext.grouping.current = grouping;
		}
	}

	function handleRecipientViewPreviewChange(active: boolean) {
		if (role !== 'visitor' && role !== 'moderator') {
			return;
		}
		recipientViewPreview = active;
		if (active) {
			reserveModalOpen = false;
			reservingGift = null;
		}
	}

	function clearFilters() {
		void handleFilterChange(emptyGiftFilters());
	}

	function prefetchPriorityLevels() {
		void ensurePriorityLevels();
	}

	async function openCreateModal() {
		await ensurePriorityLevels();
		giftModalMode = 'create';
		selectedGift = null;
		giftModalOpen = true;
	}

	/** Opens the gift detail modal (issue #125): edit mode for managers, read-only for everyone
	 *  else. */
	async function openEditModal(gift: GiftByRole) {
		await ensurePriorityLevels();
		giftModalMode = 'edit';
		selectedGift = gifts.find((actualGift) => actualGift.id === gift.id) ?? gift;
		giftModalOpen = true;
	}

	/** Resolves whether a gift change may go ahead, first asking the recipient of a shared permanent
	 *  wishlist once per session. The gift editor asks on the first edit or Delete, never on open. */
	function confirmRecipientGiftChange(): Promise<boolean> {
		const wishlistId = wishlist.id;
		const acknowledged =
			recipientGiftChangeWarningAcknowledgedIds.has(wishlistId) ||
			readRecipientGiftChangeWarningAcknowledged(wishlistId);
		if (!shouldWarnRecipientBeforeGiftChange({ wishlist, role, acknowledged })) {
			return Promise.resolve(true);
		}
		pendingRecipientGiftChange?.resolve(false);
		return new Promise((resolve) => {
			pendingRecipientGiftChange = { wishlistId, resolve };
			recipientGiftChangeWarningOpen = true;
		});
	}

	function confirmRecipientGiftChangeWarning() {
		const pending = pendingRecipientGiftChange;
		recipientGiftChangeWarningOpen = false;
		pendingRecipientGiftChange = null;
		if (pending === null) {
			return;
		}
		recipientGiftChangeWarningAcknowledgedIds.add(pending.wishlistId);
		storeRecipientGiftChangeWarningAcknowledged(pending.wishlistId);
		pending.resolve(true);
	}

	function declineRecipientGiftChange() {
		pendingRecipientGiftChange?.resolve(false);
		pendingRecipientGiftChange = null;
	}

	// Gift mutations rely on the command's server-side single-flight refresh: the
	// fresh gift list rides back on the command response and the tracked query
	// updates in place — no follow-up fetches, no metadata/likes/dashboard reloads
	// (issue #108, REQ-3/4/5).

	async function handleCreate(input: CreateGiftInput): Promise<boolean> {
		isSubmitting = true;
		try {
			await createGift(input);
			toastSuccess(m.toast_gift_created());
			return true;
		} catch (thrown) {
			toastError(translateServerError(thrown));
			return false;
		} finally {
			isSubmitting = false;
		}
	}

	async function handleUpdate(input: UpdateGiftInput): Promise<boolean> {
		isSubmitting = true;
		try {
			await runSerially(giftUpdateQueueTails, input.id, () => updateGiftRemote(input));
			selectedGift = gifts.find((giftItem) => giftItem.id === input.id) ?? selectedGift;
			toastSuccess(m.toast_gift_updated());
			return true;
		} catch (thrown) {
			toastError(translateServerError(thrown));
			return false;
		} finally {
			isSubmitting = false;
		}
	}

	async function handleDelete(giftId: string) {
		isDeleting = true;
		try {
			await deleteGift(giftId);
			giftModalOpen = false;
			toastSuccess(m.toast_gift_deleted());
		} catch (thrown) {
			toastError(translateServerError(thrown));
		} finally {
			isDeleting = false;
		}
	}

	function findGiftElement(root: ParentNode, giftId: string): HTMLElement | null {
		for (const element of root.querySelectorAll<HTMLElement>(
			'[data-gift-item][data-gift-id]',
		)) {
			if (element.dataset.giftId === giftId) {
				return element;
			}
		}
		return null;
	}

	function revealReceivedGift(received: boolean) {
		if (received && !giftsContext.filters.current.showReceived) {
			giftsContext.filters.current = {
				...giftsContext.filters.current,
				showReceived: true,
			};
		}
	}

	function announceReceivedIfCurrent(
		root: HTMLElement | null,
		receivingWishlistId: string,
		giftName: string,
		received: boolean,
	) {
		if (
			root?.isConnected === true &&
			wishlistPageElement === root &&
			shortId === receivingWishlistId
		) {
			receivedAnnouncement = received
				? m.gift_received_announcement({ name: giftName })
				: m.gift_unreceived_announcement({ name: giftName });
		}
	}

	function restoreReceivedActionFocus(
		root: HTMLElement,
		giftId: string,
		invokingControl: Element | null,
	) {
		if (
			invokingControl === null ||
			(document.activeElement !== invokingControl && document.activeElement !== document.body)
		) {
			return;
		}
		const destinationAction = findGiftElement(root, giftId)?.querySelector<HTMLElement>(
			'[data-gift-received-action]',
		);
		const fallback = root.querySelector<HTMLElement>(
			'[data-testid="wishlist-toolbar"] button:not(:disabled)',
		);
		(destinationAction ?? fallback)?.focus({ preventScroll: true });
	}

	async function settleReceivedGift(
		root: HTMLElement | null,
		giftId: string,
		invokingControl: Element | null,
		receivingWishlistId: string,
		giftName: string,
		received: boolean,
	) {
		revealReceivedGift(received);
		await tick();
		if (root?.isConnected !== true || shortId !== receivingWishlistId) {
			return;
		}
		restoreReceivedActionFocus(root, giftId, invokingControl);
		announceReceivedIfCurrent(root, receivingWishlistId, giftName, received);
	}

	async function handleReceived(giftId: string, received: boolean) {
		await runExclusively(receivedPendingGiftIds, giftId, async () => {
			const root = wishlistPageElement;
			const source = root === null ? null : findGiftElement(root, giftId);
			const invokingControl =
				source?.contains(document.activeElement) === true ? document.activeElement : null;
			const giftName = gifts.find((giftItem) => giftItem.id === giftId)?.name ?? '';
			const receivingWishlistId = shortId;
			try {
				await markGiftReceived({ giftId, received });
				await settleReceivedGift(
					root,
					giftId,
					invokingControl,
					receivingWishlistId,
					giftName,
					received,
				);
			} catch (thrown) {
				toastError(translateServerError(thrown));
			}
		});
	}

	function handleGiftModalClose() {
		giftModalOpen = false;
		selectedGift = null;
	}

	let unfollowPending = $state(false);

	const rowContext = $derived({
		currentGifts: gifts,
		categories: categoryOptions,
		priorityLevels,
	});

	function showWishlistNote() {
		wishlistNote.current = WISHLIST_NOTE_STATES.open;
	}

	let detailToolbar = $state<ReturnType<typeof WishlistDetailToolbar> | null>(null);
	// The focused Skrýt button is gone, so focus moves to More, which now offers the restore.
	async function focusWishlistNoteRestore() {
		await tick();
		detailToolbar?.focusMoreTrigger();
	}

	async function handleUnfollow() {
		if (unfollowPending) {
			return;
		}
		unfollowPending = true;
		try {
			await unfollowWishlist(wishlist.id);
			toastSuccess(m.toast_unfollowed());
		} catch (thrown) {
			console.error('Failed to unfollow:', thrown);
			toastError(m.toast_unfollow_error());
		} finally {
			unfollowPending = false;
		}
	}

	// ── Import wizard handlers ───────────────────────────────────────────────

	const importExistingGifts = $derived(
		canManage ? gifts.map((gift) => ({ name: gift.name, links: gift.links ?? [] })) : [],
	);

	function openImportWizard() {
		settingsModalOpen = false;
		importWizardOpen = true;
	}

	// ── Export handler ────────────────────────────────────────────────────────

	// Exports gift DATA ONLY (name/notes/links/price), mirroring the import columns
	// for a round-trip. Never emits reservation state – the recipient must not infer
	// it, and reservations are not gift-catalog data (DECISIONS.md).
	async function handleExport() {
		try {
			// The CSV writer bundles papaparse, which only managers exporting a list need.
			const { buildGiftCsv, giftCsvFilename, downloadGiftCsv } =
				await import('$lib/modules/import/gift_csv_export.js');
			const csv = buildGiftCsv(
				gifts.map((gift) => ({
					name: gift.name,
					description: gift.description,
					links: gift.links ?? [],
					price: gift.price,
					currency: gift.currency,
					categoryLabels: gift.categories.map((category) =>
						labelForGiftCategory(category, getLocale().startsWith('en') ? 'en' : 'cs'),
					),
				})),
			);
			downloadGiftCsv(csv, giftCsvFilename(wishlist.title, wishlist.shortId));
		} catch (thrown) {
			console.error('[export] CSV export failed', thrown);
			toastError(m.error_generic());
		}
	}

	// ── Batch add handlers ───────────────────────────────────────────────────

	function resetBatchDuplicateWarning() {
		batchDuplicateSubmissionState = resetDuplicateAwareImportState<GiftDraftInput>();
	}

	function openBatchAddDialog() {
		resetBatchDuplicateWarning();
		batchAddDialogOpen = true;
	}

	async function handleBatchSubmit(drafts: GiftDraftInput[]) {
		isBatchSubmitting = true;
		try {
			const submission = await submitDuplicateAwareImport({
				command: (request) => importGifts(request),
				wishlistId: wishlist.id,
				drafts,
				state: batchDuplicateSubmissionState,
			});
			batchDuplicateSubmissionState = submission.state;
			if (submission.result.status === 'duplicate-warning') {
				return;
			}
			batchAddDialogOpen = false;
			toastSuccess(m.toast_batch_add_success({ count: submission.result.gifts.length }));
		} catch (thrown) {
			toastError(translateServerError(thrown));
		} finally {
			isBatchSubmitting = false;
		}
	}

	function handleBatchDialogOpenChange(open: boolean) {
		batchAddDialogOpen = open;
		if (!open) {
			resetBatchDuplicateWarning();
		}
	}

	// ── Archive handler ───────────────────────────────────────────────────────

	function handleArchive() {
		archiveConfirmOpen = true;
	}

	async function handleArchiveConfirmed() {
		archiving = true;
		try {
			// The command single-flight-refreshes the wishlist query (archived status).
			await archiveWishlist(wishlist.id);
			toastSuccess(m.toast_wishlist_archived());
			archiveConfirmOpen = false;
		} catch (thrown) {
			console.error('Failed to archive wishlist:', thrown);
			toastError(m.toast_wishlist_archive_error());
		} finally {
			archiving = false;
		}
	}

	// ── Delete handler (issue #120) ────────────────────────────────────────────
	// The confirmation + deleteWishlist call live inside WishlistSettingsModal (danger-zone
	// tab); this callback only handles what must happen on THIS page after a successful delete:
	// navigate away since the wishlist no longer exists. The command already single-flight-
	// refreshes Moje seznamy/Spravované (issue #108), so the destination dashboards are current.
	async function handleWishlistDeleted() {
		await goto(localizeInternalHref(resolve('/my-lists')));
	}

	// ── Palette handler (issue #102 REQ-5) ────────────────────────────────────

	// Optimistic local update: the `data-palette` wrapper re-derives the whole token
	// subtree instantly; the picker persists via setWishlistPalette (whose server-side
	// single-flight refresh brings the persisted value back) and reverts on error.
	function handlePaletteSelect(palette: Palette) {
		paletteOverride = palette;
	}

	// Settings appearance preview (#535): null drops the preview after a discard or save.
	function handleAppearancePreview(appearance: WishlistAppearancePreview | null) {
		appearanceOverride = appearance === null ? null : { wishlistId: wishlist.id, appearance };
	}

	$effect(() => {
		const themeId = themeScope.placeholderThemeId;
		if (themeId === null || untrack(() => loadedThemeArt?.themeId) === themeId) {
			return;
		}
		let current = true;
		void loadThemeArtOrNone(themeId).then((art) => {
			if (current && art !== null) {
				loadedThemeArt = { themeId, art };
			}
		});
		return () => {
			current = false;
		};
	});

	// ── Reorder handler (pointer + keyboard, mouse/touch/pen) ─────────────────

	function isExactActiveGiftOrder(orderedIds: readonly string[]): boolean {
		const activeIds = activeGiftsInOwnerOrder(giftsContext.effectiveGifts.current).map(
			(giftItem) => giftItem.id,
		);
		return (
			orderedIds.length === activeIds.length &&
			new Set(orderedIds).size === activeIds.length &&
			activeIds.every((id) => orderedIds.includes(id))
		);
	}

	function handleReorderPreview(orderedIds: string[]) {
		if (reorderMode && reorderBaselineVerified && isExactActiveGiftOrder(orderedIds)) {
			reorderActiveIds = [...orderedIds];
		}
	}

	function handleReorderCancel(orderedIds: string[]) {
		if (reorderMode && reorderBaselineVerified && isExactActiveGiftOrder(orderedIds)) {
			reorderActiveIds = [...orderedIds];
		}
	}

	/** Applies an order (and any group changes) optimistically and queues one reorder call. */
	function commitReorder(
		orderedIds: readonly string[],
		groupChanges: readonly ReorderGiftGroupChange[] = [],
	): boolean {
		if (
			!reorderMode ||
			!reorderBaselineVerified ||
			!canMaintainReorderMode ||
			!isExactActiveGiftOrder(orderedIds)
		) {
			return false;
		}

		dismissReorderUndoToast();
		reorderBaselineStatus = REORDER_BASELINE_STATUS.verified;
		reorderActiveIds = [...orderedIds];
		if (groupChanges.length > 0) {
			reorderGroupChanges = {
				...reorderGroupChanges,
				...Object.fromEntries(groupChanges.map((change) => [change.giftId, change])),
			};
		}
		giftsContext.setActiveGiftOrder(orderedIds);
		reorderPersistenceQueue.enqueue({
			wishlistId: wishlist.id,
			orderedGiftIds: [...orderedIds],
			...(groupChanges.length > 0 ? { groupChanges: [...groupChanges] } : {}),
		});
		return true;
	}

	function handleReorderCommit(orderedIds: string[]) {
		commitReorder(orderedIds);
	}

	function handleReorderPlacementPreview(placement: GiftReorderPlacement) {
		if (reorderMode && reorderBaselineVerified && reorderGroupField !== null) {
			reorderPreviewPlacement = placement;
		}
	}

	function handleReorderPlacementCancel() {
		reorderPreviewPlacement = null;
	}

	/** Returns whether the move was accepted, so only accepted moves are announced. */
	function handleReorderPlacementCommit(placement: GiftReorderPlacement): boolean {
		reorderPreviewPlacement = null;
		const field = reorderGroupField;
		if (field === null) {
			return false;
		}
		const move = resolveGroupedReorderMove(
			reorderCommittedGifts,
			field,
			reorderGroupsByKey,
			placement,
		);
		if (move === null || !commitReorder(move.orderedIds, move.groupChanges)) {
			return false;
		}
		if (move.targetGroup !== null) {
			offerGroupMoveUndo(move.movedGift, field, move.targetGroup, move.previousOrder);
		}
		return true;
	}

	/** One undo restores the order and the group value from before the drop. */
	function offerGroupMoveUndo(
		movedGift: GiftByRole,
		field: GiftReorderGroupField,
		targetGroup: GiftReorderGroup,
		previousOrder: readonly string[],
	) {
		const previousGroupChange: ReorderGiftGroupChange =
			field === GIFT_GROUPING_OPTIONS.priority
				? { giftId: movedGift.id, field, value: movedGift.priorityLevelId }
				: categoryGroupChange(movedGift.id, movedGift.categoryIds);
		const toastId = showToast({
			tone: 'success',
			title: m.gift_reorder_group_changed({
				name: movedGift.name,
				group: giftSectionLabel(targetGroup),
			}),
			actionLabel: m.gift_reorder_group_undo(),
			onAction: () => {
				if (reorderUndoToastId !== toastId) {
					return;
				}
				reorderUndoToastId = null;
				commitReorder(previousOrder, [previousGroupChange]);
			},
		});
		reorderUndoToastId = toastId;
	}

	// ── Reservation handlers ──────────────────────────────────────────────────

	function handleOpenReserveModal(giftItem: GiftForVisitor) {
		if (hideReservationState) {
			return;
		}
		reservingGift = giftItem;
		reserveModalOpen = true;
	}

	function handleReserveModalClose() {
		reserveModalOpen = false;
		reservingGift = null;
	}

	async function handleReserve(input: ReserveGiftInput) {
		if (hideReservationState) {
			return;
		}
		isReserving = true;
		try {
			// The command single-flight-refreshes the gift list (reservation state).
			await reserveGift(input);
			reserveModalOpen = false;
			reservingGift = null;
			toastSuccess(m.toast_gift_reserved());
		} catch (thrown) {
			// Lost the race: someone reserved the last unit between page load and submit.
			// Rather than a generic "not enough available" error, sync the real state and
			// tell the visitor what actually happened. (Errors carry no single-flight
			// payload, so this path refreshes explicitly.)
			if (getServerErrorCode(thrown) === SERVER_ERROR.NOT_ENOUGH_AVAILABLE) {
				reserveModalOpen = false;
				reservingGift = null;
				await getGiftsByWishlistShortId(shortId).refresh();
				toastError(m.toast_gift_just_reserved());
			} else {
				toastError(translateServerError(thrown));
			}
		} finally {
			isReserving = false;
		}
	}

	// Every entry point (card, viewer, context menu) shares this guard, so one cancel runs at a time.
	const unreservePendingGiftIds = new SvelteSet<string>();

	async function handleUnreserve(giftItem: GiftForVisitor) {
		const reservationId = giftItem.myReservationId;
		if (hideReservationState || reservationId === null) {
			return;
		}
		await runExclusively(unreservePendingGiftIds, giftItem.id, async () => {
			const viewerName = data.user?.name ?? null;
			const overrides = [
				giftsQuery?.withOverride((result) =>
					withoutViewerReservation(result, reservationId, viewerName),
				),
				releaseLedgerQuery?.withOverride((ledger) =>
					withoutLedgerReservation(ledger, reservationId),
				),
			].filter((override) => override !== undefined);
			try {
				await sendWithOverrides(overrides, () => unreserveGift({ reservationId }));
				toastSuccess(m.toast_gift_unreserved());
			} catch (thrown) {
				toastError(translateServerError(thrown));
			}
		});
	}

	function handleContextPurchased(giftItem: GiftByRole) {
		if (
			hideReservationState ||
			!isAuthenticated ||
			!('myReservationId' in giftItem) ||
			giftItem.myReservationId === null
		) {
			return;
		}
		void giftsContext.purchased.toggle(giftItem);
	}

	// Outlives the More-menu session, which ends as soon as the menu hands off to this dialog.
	let releaseFlowGift = $state<{
		id: string;
		name: string;
		moreAnchor: HTMLButtonElement | null;
	} | null>(null);
	let releaseFlowOpen = $state(false);

	function openReleaseFlow(giftItem: GiftByRole) {
		const invocation = contextSession?.invocation;
		releaseFlowGift = {
			id: giftItem.id,
			name: giftItem.name,
			moreAnchor: invocation?.kind === 'more' ? invocation.anchor : null,
		};
		releaseFlowOpen = true;
	}

	/**
	 * Releasing SOMEONE ELSE's reservation (issue #213). The server re-checks the capability, so
	 * this path carries no authorization of its own. Returns whether the release went through, so
	 * the confirmation dialog stays open on a rejection.
	 */
	async function handleRelease(_giftId: string, reservationId: string): Promise<boolean> {
		try {
			// The command single-flight-refreshes both gift state and the one wishlist ledger.
			await unreserveGift({ reservationId });
			toastSuccess(m.toast_reservation_released());
			return true;
		} catch (thrown) {
			toastError(translateServerError(thrown));
			return false;
		}
	}

	// ── Lifecycle: record the visit on mount ──────────────────────────────────

	onMount(() => {
		// One command per view for ANY authed user (issue #225): it upserts the visit that
		// powers the „Nedávné" row on /home for owners and moderators too, and folds in the
		// legacy auto-follow — the server auto-follows only non-managers, so a recipient never
		// gains a follower row and a moderator is not turned into a redundant follower.
		if (!isAuthenticated) {
			return;
		}
		recordWishlistVisit(initialWishlist.id).catch(() => {
			// Visit tracking is non-critical – ignore.
		});
	});

	// The legacy /w/<id>/settings route redirects here with ?settings=<tab>; open the
	// modal on the requested tab, then strip the marker so reload/share won't reopen it.
	// An $effect, not afterNavigate: the top-level awaits above register afterNavigate after
	// SvelteKit has already dispatched the initial 'enter' navigation, so a fresh load of the
	// marked URL never reached the callback. The consumed set mirrors the gift deep link below.
	// Opening waits a tick because Bits UI's PresenceManager ignores the first `open` value its
	// watcher sees, so flipping it in the same flush the dialog mounts in never renders it.
	const consumedSettingsDeepLinkUrls = new WeakSet<URL>();
	$effect(() => {
		const currentUrl = page.url;
		const requestedTab = currentUrl.searchParams.get(WISHLIST_SETTINGS_QUERY_PARAM);
		if (requestedTab === null || consumedSettingsDeepLinkUrls.has(currentUrl)) {
			return;
		}
		consumedSettingsDeepLinkUrls.add(currentUrl);
		settingsModalTab = isWishlistSettingsTab(requestedTab)
			? requestedTab
			: WISHLIST_SETTINGS_TABS.details;
		void tick().then(() => (settingsModalOpen = true));
		const cleanedUrl = new URL(currentUrl);
		cleanedUrl.searchParams.delete(WISHLIST_SETTINGS_QUERY_PARAM);
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- shallow cleanup of the current URL's query marker, not a route navigation
		replaceState(cleanedUrl, {});
	});

	// Gift deep-link from an in-app notification (issue #204): /w/<shortId>?gift=<id> opens
	// that gift's detail modal. Track the page URL objects already consumed because replaceState
	// updates the address bar without synchronously replacing `page.url`; closing the modal can
	// otherwise re-run the effect against that stale marked URL and reopen the gift. A later
	// navigation supplies a new URL object and is therefore eligible again.
	const consumedGiftDeepLinkUrls = new WeakSet<URL>();

	// Gifts load client-side only (see giftsQuery above), so this is
	// an $effect (not afterNavigate) — it must re-run once that query settles, not just on
	// navigation. A gift missing from the loaded list (deleted/archived, REQ-3) is not an
	// error: the marker is cleared and the visitor simply stays on the wishlist.
	//
	// The marker is consumed exactly once, and never while the gift modal is already open.
	// The effect also re-runs on every `gifts` refresh (including the single-flight refresh a
	// createGift response carries), so without both guards a pending marker could hijack an
	// open create-mode form into edit mode targeting the deep-linked gift — the mounted form
	// keeps its typed values across that prop swap, and the next submit would overwrite the
	// deep-linked gift with them (production data-corruption incident, 2026-08-04).
	$effect(() => {
		const currentUrl = page.url;
		if (isGiftDataLoading || consumedGiftDeepLinkUrls.has(currentUrl)) {
			return;
		}
		if (currentUrl.searchParams.has(WISHLIST_GIFT_QUERY_PARAM)) {
			consumedGiftDeepLinkUrls.add(currentUrl);
		}
		consumeGiftDeepLink({
			url: currentUrl,
			gifts,
			canOpen: !giftModalOpen,
			onConsume: (cleanedUrl) => {
				// eslint-disable-next-line svelte/no-navigation-without-resolve -- shallow cleanup of the current URL's query marker, not a route navigation
				replaceState(cleanedUrl, {});
			},
			onOpen: (gift) => void openEditModal(gift),
		});
	});
</script>

<!-- data-palette re-derives every color token for this subtree (see app.css), giving the
     wishlist its own per-list identity independent of the viewer's app palette. -->
<div
	bind:this={wishlistPageElement}
	data-testid="wishlist-page-shell"
	data-palette={activePalette}
	{...themeScopeAttributes}
	style="overflow-anchor: none"
	class={cn(
		'wishlist-page-shell flex flex-col gap-3 pt-3 pb-3 sm:gap-6 sm:py-6',
		chatOffered && 'pb-20 sm:pb-20',
	)}
>
	<WishlistThemeBackdrop
		mode={themeScope.backgroundMode}
		art={themeArt}
		imageUrl={themeScope.customImageUrl}
		background={themeScope.background}
	/>
	<WishlistHeader
		wishlistId={wishlist.id}
		title={wishlist.title}
		recipientDisplayName={wishlist.recipientDisplayName}
		recipientImage={wishlist.recipientImage}
		{isForSomeoneElse}
		managerNames={wishlist.managerNames}
		description={wishlist.description}
		imageKey={wishlist.imageKey}
		imageSlots={wishlist.imageSlots}
		{themeEmoji}
		{themeMotif}
		eventDate={wishlist.eventDate}
		status={wishlistStatus}
		kind={wishlist.kind}
		occasion={wishlist.occasion}
		heroFrame={themeScope.style.heroFrame}
		{role}
		giftCount={headerGiftCount}
		{recipientIsModerator}
		{adminSettingsAvailable}
		demo={page.data.demoExpiresAt !== null}
		onshare={handleShareOpened}
		onmoderators={handleModeratorsOpened}
		onarchive={handleArchive}
		oneditimage={handleEditImage}
		oneditrecipient={handleEditRecipientOpened}
		onsettings={handleSettingsOpened}
		onnotedismiss={focusWishlistNoteRestore}
	/>

	{#if pendingProposals.length > 0}
		<PendingChangesBanner wishlistShortId={shortId} proposals={pendingProposals} />
	{/if}
	{#if page.data.demoExpiresAt !== null}
		<Alert.Root tone="info">
			<InfoIcon aria-hidden="true" />
			<Alert.Description>{m.demo_list_limits()}</Alert.Description>
		</Alert.Root>
	{/if}
	{#if isPreparing}
		<WishlistPreparingNotice />
	{:else}
		{#snippet selectionToolbar()}
			<WishlistSelectionToolbar
				selectedCount={selectionSnapshot.selectedIds.length}
				hiddenCount={selectionSnapshot.hiddenIds.length}
				visibleState={selectionSnapshot.visibleState}
				pending={bulkPending}
				priorityReady={priorityLevelsReady}
				categoryReady={categoriesReady}
				priorityLevels={priorityActionOptions}
				categories={categoryActionOptions}
				{commonPriorityId}
				categoryChoices={selectionCategoryChoices}
				{commonImageFit}
				{commonImageBackground}
				{commonReceived}
				onselectvisible={(checked) => giftSelection.setVisible(visibleGiftIds, checked)}
				onpriority={(priorityLevelId) =>
					void applyBulkAction({ action: 'priority', priorityLevelId })}
				oncategory={(categoryId: string | null, checked: boolean) =>
					void applyBulkAction(
						categoryId === null
							? { action: 'category', categoryId: null }
							: { action: checked ? 'addCategory' : 'removeCategory', categoryId },
					)}
				oncreatecategory={canCreateCategory
					? () =>
							openCategoryQuickAdd({
								kind: 'gifts',
								giftIds: [...selectionSnapshot.selectedIds],
								hiddenCount: selectionSnapshot.hiddenIds.length,
							})
					: undefined}
				onaction={(action) => void applyBulkAction(action)}
				oncopy={(returnToActions) => void openBulkCopy(returnToActions)}
				onshare={canManage && !isArchived ? openBulkShare : undefined}
				ondone={() => giftSelection.exit()}
			/>
		{/snippet}
		<WishlistDetailToolbar
			bind:this={detailToolbar}
			{canManage}
			{role}
			{isArchived}
			{isAuthenticated}
			{viewMode}
			sortOption={giftsContext.sortOption.current}
			filters={giftsContext.filters.current}
			grouping={giftsContext.effectiveGrouping.current}
			groupingAvailability={giftsContext.groupingAvailability.current}
			groupingRequired={giftsContext.carouselViewActive.current}
			categoryFilterOptions={giftsContext.categoryFilterOptions.current}
			priorityFilterOptions={giftsContext.priorityFilterOptions.current}
			storeFilterOptions={giftsContext.storeFilterOptions.current}
			filteredGiftCount={giftsContext.sortedAndFilteredGifts.current.length}
			cardColumnOption={giftsContext.cardColumnOption.current}
			{cardColumnCapacity}
			{reorderMode}
			{reorderDonePending}
			reorderRecoveryPending={reorderBaselineStatus === REORDER_BASELINE_STATUS.refreshing}
			giftDataReady={!isGiftDataLoading && wishlist.shortId === shortId}
			{recipientViewPreview}
			onrecipientviewpreviewchange={handleRecipientViewPreviewChange}
			onreordermodechange={handleReorderModeChange}
			onviewmodechange={handleViewModeChange}
			oncardcolumnoptionchange={(option) => (giftsContext.cardColumnOption.current = option)}
			onsortchange={handleSortChange}
			onfilterchange={handleFilterChange}
			ongroupingchange={handleGroupingChange}
			onunfollow={handleUnfollow}
			onshownote={wishlistNoteDismissed ? showWishlistNote : undefined}
			{unfollowPending}
			onaddgift={openCreateModal}
			onaddgiftintent={prefetchPriorityLevels}
			onbatchadd={openBatchAddDialog}
			onselectionstart={() => enterSelection()}
			selectionContent={giftSelection.active ? selectionToolbar : undefined}
		/>

		{#if reorderMode && !reorderBaselineVerified}
			<Alert.Root tone="warning" role="alert" data-testid="gift-reorder-recovery-notice">
				<TriangleAlertIcon />
				<Alert.Description>
					{reorderBaselineStatus === REORDER_BASELINE_STATUS.refreshing
						? m.gift_reorder_recovering()
						: m.gift_reorder_save_error_unresolved()}
				</Alert.Description>
				{#if reorderBaselineStatus === REORDER_BASELINE_STATUS.unresolved}
					<Alert.Action>
						<Button size="sm" intent="secondary" onclick={retryReorderBaselineRefresh}>
							{m.gift_reorder_recovery_retry()}
						</Button>
					</Alert.Action>
				{/if}
			</Alert.Root>
		{:else if reorderMode}
			<Alert.Root data-testid="gift-reorder-temporary-notice">
				<InfoIcon />
				<Alert.Description>
					{reorderGroupField === null
						? m.gift_reorder_temporary_explanation()
						: m.gift_reorder_temporary_explanation_grouped()}
				</Alert.Description>
			</Alert.Root>
		{/if}

		{#snippet contextActions()}
			{#if contextActionGift !== null}
				<GiftContextActions
					sessionId={contextSession?.id ?? 0}
					{programmaticOpen}
					mobile={contextMobile}
					desktopAnchor={contextMobile ? null : contextAnchor}
					anchorPoint={contextAnchorPoint}
					name={contextActionGift.name}
					{role}
					primaryUrl={contextActionGift.links?.[0]?.url ?? null}
					readOnly={isArchived}
					received={contextActionGift.received}
					priorityReady={priorityLevelsReady}
					categoryReady={categoriesReady}
					priorityLevels={priorityActionOptions}
					categories={categoryActionOptions}
					priorityLevelId={contextActionGift.priorityLevelId}
					categoryIds={contextActionGift.categoryIds}
					placementSnapshot={contextPlacementSnapshot}
					{...reservationContextFor(contextActionGift)}
					{...releaseContextFor(contextActionGift)}
					origin={contextSession?.origin}
					onclose={requestContextClose}
					oncomplete={completeContextClose}
					onfinish={finishContextAction}
					onedit={() => void openEditModal(contextActionGift)}
					onenrich={chatOffered
						? () =>
								assistant.startNewChat(
									m.chat_enrich_prompt({ name: contextActionGift.name }),
								)
						: undefined}
					onpriority={(priorityLevelId) => void updateContextGift({ priorityLevelId })}
					oncategory={(categoryId, checked) =>
						void updateContextGift({
							categoryIds:
								categoryId === null
									? []
									: withGiftCategoryToggled(
											contextActionGift.categoryIds,
											categoryId,
											checked,
										),
						})}
					oncreatecategory={canCreateCategory
						? () =>
								openCategoryQuickAdd({
									kind: 'gifts',
									giftIds: [contextActionGift.id],
									giftName: contextActionGift.name,
								})
						: undefined}
					onreceived={() =>
						void handleReceived(contextActionGift.id, !contextActionGift.received)}
					onselect={() => enterSelection(contextActionGift.id)}
					onreorder={canStartReorderFromGift
						? () => void enterReorderModeFromGift(contextActionGift.id)
						: undefined}
					onunlink={contextActionGift.linkedCopies.length > 0
						? () => (contextUnlinkGift = contextActionGift)
						: undefined}
					onreserve={() => {
						if ('myReservationId' in contextActionGift) {
							handleOpenReserveModal(contextActionGift);
						}
					}}
					oncancelreservation={() => {
						if ('myReservationId' in contextActionGift) {
							void handleUnreserve(contextActionGift);
						}
					}}
					onpurchased={() => handleContextPurchased(contextActionGift)}
					onreleasereservation={() => openReleaseFlow(contextActionGift)}
					oncopysuccess={() => toastSuccess(m.gift_context_copy_success())}
					oncopyerror={() => toastError(m.gift_context_copy_error())}
				/>
			{/if}
		{/snippet}
		<WishlistGiftDisplay
			motionKey={shortId}
			sections={giftSections}
			grouping={reorderMode ? reorderGrouping : giftsContext.effectiveGrouping.current}
			{role}
			{isArchived}
			{hideReservationState}
			{viewMode}
			cardColumnOption={giftsContext.cardColumnOption.current}
			oncardcolumncapacitychange={(capacity) => (cardColumnCapacity = capacity)}
			isLoading={isGiftDataLoading}
			{isEmpty}
			{isFilteredEmpty}
			{reorderMode}
			reorderInteractionEnabled={reorderBaselineVerified}
			selectionMode={giftSelection.active}
			selectedIds={selectionSnapshot.selectedIds}
			onselectiontoggle={(giftId) => giftSelection.toggle(giftId)}
			oncontextactions={openContextActions}
			hascontextactions={hasAdditionalContextActions}
			{activeContextGiftId}
			{contextSurface}
			onedit={(gift) => void openEditModal(gift)}
			onreserve={handleOpenReserveModal}
			onunreserve={handleUnreserve}
			onreceived={handleReceived}
			{receivedPendingGiftIds}
			onaddgift={openCreateModal}
			onaddgiftintent={prefetchPriorityLevels}
			onclearfilters={clearFilters}
			onreorderpreview={handleReorderPreview}
			onreordercommit={handleReorderCommit}
			onreordercancel={handleReorderCancel}
			onreorderplacementpreview={handleReorderPlacementPreview}
			onreorderplacementcommit={handleReorderPlacementCommit}
			onreorderplacementcancel={handleReorderPlacementCancel}
			bind:nativeContextOpen
			nativeContextSessionId={contextSession?.id ?? 0}
			onnativecontextcomplete={completeContextClose}
			contextContent={contextActions}
			livePreviews={giftPreviews}
		/>
	{/if}
	<p class="sr-only" aria-live="polite" aria-atomic="true">{receivedAnnouncement}</p>
	{#if chatOffered && chatAvailability !== undefined && wishlistAssistantLoader.component !== undefined}
		{@const WishlistAssistant = wishlistAssistantLoader.component}
		<WishlistAssistant
			wishlistShortId={shortId}
			wishlistTitle={wishlist.title}
			availability={chatAvailability}
			{rowContext}
			{decidingProposals}
		/>
	{/if}
</div>

<svelte:window
	onkeydown={(event) => {
		if (
			shouldExitGiftSelectionOnEscape(event, {
				selectionActive: giftSelection.active,
				contextOpen: nativeContextOpen || programmaticOpen,
				hiddenConfirmOpen,
			})
		) {
			giftSelection.exit();
		}
	}}
/>

{#if contextUnlinkGift !== null}
	<GiftUnlinkConfirmDialog
		bind:open={() => contextUnlinkGift !== null, closeContextUnlink}
		giftId={contextUnlinkGift.id}
		wishlistTitle={wishlist.title}
	/>
{/if}

<LazyDialog
	bind:open={() => bulkCopyOpen, handleBulkCopyOpenChange}
	loader={giftBulkCopyDialogLoader}
>
	{#snippet children(GiftBulkCopyDialog, dialog)}
		<GiftBulkCopyDialog
			open={dialog.open}
			destinations={bulkCopyDestinations}
			selectedDestinationId={bulkCopyDestinationId}
			selectedCount={selectionSnapshot.selectedIds.length}
			loading={bulkCopyLoading}
			submitting={bulkCopySubmitting}
			onopenchange={(open) => (dialog.open = open)}
			onback={bulkCopyReturnToActions === null ? undefined : returnFromBulkCopy}
			ondestinationchange={(id) => (bulkCopyDestinationId = id)}
			offerSourceRemoval={bulkCopyOffersSourceRemoval}
			removeSources={bulkCopyRemovesSources}
			onremovesourceschange={(removeSources) => (bulkCopyRemovesSources = removeSources)}
			linkCopies={bulkCopyLinksCopies}
			onlinkcopieschange={(linkCopies) => (bulkCopyLinksCopies = linkCopies)}
			onconfirm={confirmBulkCopy}
		/>
	{/snippet}
</LazyDialog>

<LazyDialog
	bind:open={() => bulkShareOpen, handleBulkShareOpenChange}
	loader={giftBulkShareDialogLoader}
>
	{#snippet children(GiftBulkShareDialog, dialog)}
		<GiftBulkShareDialog
			open={dialog.open}
			gifts={selectedGiftRows}
			onopenchange={(open) => (dialog.open = open)}
			onback={bulkShareReturnToActions === null ? undefined : returnFromBulkShare}
		/>
	{/snippet}
</LazyDialog>

<LazyDialog
	bind:open={() => bulkCopyCreateOpen, setBulkCopyCreateOpen}
	loader={createWishlistModalLoader}
>
	{#snippet children(CreateWishlistModal, dialog)}
		<CreateWishlistModal
			bind:open={dialog.open}
			demo={page.data.demoExpiresAt !== null}
			oncreated={copyIntoCreatedWishlist}
		/>
	{/snippet}
</LazyDialog>

<ConfirmDialog
	bind:open={hiddenConfirmOpen}
	title={m.gift_hidden_selection_title()}
	description={m.gift_hidden_selection_description({
		count: selectionSnapshot.hiddenIds.length,
	})}
	confirmLabel={m.gift_hidden_selection_continue()}
	confirmIntent="primary"
	onconfirm={confirmHiddenBulkAction}
/>

<WishlistModals
	demo={page.data.demoExpiresAt !== null}
	{role}
	{canManage}
	{isAuthenticated}
	redirectHref={page.url.pathname}
	wishlistId={wishlist.id}
	wishlistTitle={wishlist.title}
	giftCount={totalCount}
	{recipientIsModerator}
	{isArchived}
	{hideReservationState}
	bind:giftModalOpen
	{giftModalMode}
	selectedGift={selectedPresentationGift}
	{priorityLevels}
	{categoryOptions}
	postShareLocked={postShareLockSelectedGift || selectedGiftFreezingLinkedCopy !== null}
	frozenByLinkedCopyTitle={postShareLockSelectedGift
		? null
		: (selectedGiftFreezingLinkedCopy?.wishlistTitle ?? null)}
	{canDeleteSelectedGift}
	graceExpiresAt={selectedActiveGraceExpiresAt}
	graceMessage={selectedGraceMessage}
	graceNow={graceClockNow}
	confirmGiftChange={confirmRecipientGiftChange}
	{isSubmitting}
	{isDeleting}
	bind:reserveModalOpen
	{reservingGift}
	{isReserving}
	bind:batchAddDialogOpen
	{isBatchSubmitting}
	batchServerDuplicateCount={batchDuplicateSubmissionState.duplicateCount}
	bind:moderatorPanelOpen
	bind:authPromptOpen
	ongiftmodalclose={handleGiftModalClose}
	oncreate={handleCreate}
	onupdate={handleUpdate}
	ondelete={handleDelete}
	ongiftreserve={handleOpenReserveModal}
	ongiftunreserve={handleUnreserve}
	onmore={openViewerMore}
	moreOpen={viewerMoreOpen}
	moreSurface={contextSurface}
	onreservemodalclose={handleReserveModalClose}
	onreserve={handleReserve}
	onbatchsubmit={handleBatchSubmit}
	onbatchdialogopenchange={handleBatchDialogOpenChange}
	onbatchresetduplicatewarning={resetBatchDuplicateWarning}
/>

{#if canCreateCategory}
	<GiftCategoryQuickAddDialog
		bind:open={categoryQuickAddOpen}
		wishlistId={wishlist.id}
		target={categoryQuickAddTarget}
		categories={categoryOptions}
	/>
{/if}

<!-- After the gift editor so its portal stacks above it: the editor asks on the first change. -->
<ConfirmDialog
	bind:open={recipientGiftChangeWarningOpen}
	title={m.gift_recipient_change_warning_title()}
	description={m.gift_recipient_change_warning_description()}
	confirmLabel={m.gift_recipient_change_warning_continue()}
	confirmIntent="primary"
	data-testid="recipient-gift-change-warning"
	onconfirm={confirmRecipientGiftChangeWarning}
	oncancel={declineRecipientGiftChange}
/>

{#if releaseFlowGift !== null}
	<ReleaseReservationFlow
		bind:open={releaseFlowOpen}
		giftId={releaseFlowGift.id}
		giftName={releaseFlowGift.name}
		returnFocusTo={releaseFlowGift.moreAnchor}
	/>
{/if}

<!-- Per-wishlist settings modal (details / appearance / image). Mounted for every viewer:
     non-managers and archived lists get the read-only notice inside the dialog, preserving
     the old /w/<id>/settings deep-link behavior. Navigating between wishlists reuses this page,
     so the key remounts the modal to drop the previous wishlist's settings drafts (#527). -->
{#key wishlist.id}
	<LazyDialog
		bind:open={settingsModalOpen}
		loader={wishlistSettingsModalLoader}
		preloadWhenIdle={canManage}
	>
		{#snippet children(WishlistSettingsModal, dialog)}
			<WishlistSettingsModal
				bind:open={dialog.open}
				bind:activeTab={settingsModalTab}
				{wishlist}
				{canManage}
				{role}
				revertCapability={presentationRevertCapability}
				recipientDisplayName={wishlist.recipientDisplayName}
				managerNames={wishlist.managerNames}
				{themeEmoji}
				onsaved={async () => {}}
				onpaletteselect={handlePaletteSelect}
				onappearancepreview={handleAppearancePreview}
				ondeleted={handleWishlistDeleted}
				onimport={openImportWizard}
				onexport={() => void handleExport()}
				oneditrecipient={handleEditRecipientOpened}
			/>
		{/snippet}
	</LazyDialog>
{/key}

<!-- Shared recipient dialog (issue #150): linked lists get the one-way flip with consequence
     copy (linked recipient only); free-text lists get the plain rename (any správce). -->
<LazyDialog bind:open={recipientEditDialogOpen} loader={editRecipientDialogLoader}>
	{#snippet children(EditRecipientDialog, dialog)}
		<EditRecipientDialog
			bind:open={dialog.open}
			wishlistId={wishlist.id}
			isLinkedRecipient={!isForSomeoneElse}
			recipientDisplayName={wishlist.recipientDisplayName}
			isShared={wishlist.sharedAt !== null}
			onchanged={handleRecipientChanged}
		/>
	{/snippet}
</LazyDialog>

<!-- Archive confirmation dialog: archiving hides the list from the dashboards, so it asks first. -->
<ConfirmDialog
	bind:open={archiveConfirmOpen}
	title={m.wishlist_archive_confirm_title()}
	description={m.wishlist_archive_confirm_description()}
	confirmLabel={m.wishlist_archive_confirm_action()}
	pendingLabel={m.wishlist_archiving()}
	confirmIntent="primary-destructive"
	pending={archiving}
	onconfirm={handleArchiveConfirmed}
/>

{#if canManage && page.data.demoExpiresAt === null}
	<LazyImportWizard
		bind:open={importWizardOpen}
		mode={WIZARD_MODE.append}
		wishlistId={wishlist.id}
		wishlistShortId={wishlist.shortId}
		wishlistTitle={wishlist.title}
		priorityLevelCount={priorityLevels.length}
		{categoryOptions}
		existingGifts={importExistingGifts}
		suppressNavigation
	/>
{/if}

<svelte:head>
	<title>{wishlist.title} – Přejeme si</title>
	{#each getSocialMetaTags() as tag (tag.property ?? tag.name)}
		<meta property={tag.property} name={tag.name} content={tag.content} />
	{/each}
	<link rel="canonical" href={wishlistPageUrl(wishlist.shortId)} />
</svelte:head>
