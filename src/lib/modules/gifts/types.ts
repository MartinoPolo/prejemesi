import * as v from 'valibot';
import type { gift, reservation, giftLike } from '$lib/server/db/gift.schema.js';
import type { priorityLevel } from '$lib/server/db/wishlist.schema.js';
import { ImageMetadataSchema, type ImageMetadata } from '$lib/modules/images/types.js';
import type { PublicGiftCategory } from '$lib/modules/gift-categories/types.js';
import type { WishlistOccasion } from '$lib/modules/wishlists/types.js';
import type { WishlistStatus } from '$lib/modules/wishlists/wishlist_capabilities.js';
import { GiftImagesSchema, type GiftImage } from './gift_images.js';
import type { GiftLinkGroupKind } from './gift_link_group_kind.js';
import {
	MAX_GIFT_CATEGORIES,
	isValidGiftCategoryIdList,
} from '$lib/modules/gift-categories/gift_category_assignment.js';

/** Full gift row from DB */
export type Gift = typeof gift.$inferSelect;

/** Full gift row with its ordered gallery; the first image is the cover the row mirrors. */
export type GiftWithImages = Gift & { images: GiftImage[] };

/** Reservation row from DB */
export type Reservation = typeof reservation.$inferSelect;

/** Gift like row from DB */
export type GiftLike = typeof giftLike.$inferSelect;

/** Priority level row from DB */
export type GiftPriorityLevel = typeof priorityLevel.$inferSelect;

/** Maximum number of links a gift can carry. `links[0]` is the primary link. */
export const MAX_GIFT_LINKS = 10;

/** A single purchase link on a gift. `label` defaults to the URL's domain when absent. */
export interface GiftLink {
	url: string;
	label?: string;
	/**
	 * Stable client-only key for editor list reconciliation (reorder/remove without
	 * losing input focus). Never persisted – {@link normalizeGiftLinks} drops it.
	 */
	id?: string;
}

/** One immutable, timestamped post-share description segment (REQ-4). */
export interface DescriptionAppend {
	text: string;
	addedAt: string; // ISO timestamp
}

const GiftLinkSchema = v.object({
	url: v.pipe(v.string(), v.url()),
	label: v.optional(v.string()),
});

/** Up to {@link MAX_GIFT_LINKS} links; order is significant (index 0 = primary). */
const GiftLinksSchema = v.pipe(v.array(GiftLinkSchema), v.maxLength(MAX_GIFT_LINKS));

/**
 * Cross-field rule for the optional price range (issue #155 REQ-4): when both bounds are present
 * the upper bound may not sit below the lower bound. Either bound absent/null is always valid —
 * range mode's "both bounds required" rule is enforced client-side by the form, not the wire schema.
 */
export function isPriceRangeValid<T extends { price?: number | null; priceMax?: number | null }>(
	input: T,
): boolean {
	return (
		input.priceMax === undefined ||
		input.priceMax === null ||
		input.price === undefined ||
		input.price === null ||
		input.priceMax >= input.price
	);
}

/**
 * Another wishlist's copy linked to a gift (issue #742), shown to its managers and recipient only;
 * visitors never learn about other lists.
 */
export interface LinkedGiftCopy {
	giftId: string;
	wishlistId: string;
	wishlistShortId: string;
	wishlistTitle: string;
	occasion: WishlistOccasion;
	status: WishlistStatus;
	/**
	 * When this copy starts freezing the recipient's name, description and quantity edits on every
	 * copy: the end of its share grace on a shared occasion wishlist, or null when sharing does not
	 * freeze it. Reservation-caused freezes stay server-side to protect the surprise.
	 */
	editsFrozenFrom: Date | null;
	/** The viewer manages this copy's wishlist (its recipient or a správce), so may unlink it. */
	viewerManages: boolean;
}

/**
 * Another wishlist of a shared gift (issue #737). Every viewer learns whose gift it also is; only
 * a viewer who manages that wishlist, and so may open it, learns which list it is.
 */
export interface SharedGiftMember {
	/**
	 * Opaque and equal for every member of one recipient within the gift; a manager gets a member
	 * per managed list, so one recipient can appear several times.
	 */
	recipientKey: string;
	recipientDisplayName: string;
	/** The linked recipient's account image; null for a recipient without an account. */
	recipientImage: string | null;
	/** The gift's row on that list; like the list fields, only for a list the viewer manages. */
	giftId: string | null;
	wishlistId: string | null;
	wishlistShortId: string | null;
	wishlistTitle: string | null;
}

/** Shared fields present in every gift view regardless of role. */
export interface GiftBase {
	id: string;
	wishlistId: string;
	name: string;
	description: string | null;
	descriptionAppends: DescriptionAppend[];
	editedAfterShareAt: Date | null;
	links: GiftLink[];
	price: number | null;
	/** Upper bound of a non-binding price range hint (issue #155). Null = single price (`price`). */
	priceMax: number | null;
	currency: string | null;
	imageUrl: string | null;
	imageKey: string | null;
	imageMeta: ImageMetadata | null;
	/** Ordered gallery; the first image is the cover that `imageUrl`/`imageKey`/`imageMeta` mirror. */
	images: GiftImage[];
	quantity: number | null;
	sortOrder: number;
	received: boolean;
	createdAt: Date;
	priorityLevelId: string | null;
	priorityLabel: string | null;
	prioritySortOrder: number | null;
	/** Active categories in the gift's order; the first is the primary one grouping uses. */
	categoryIds: string[];
	/** The categories of {@link categoryIds}, in the same order. */
	categories: PublicGiftCategory[];
	/** The other live copies linked to this gift on its recipient's lists; empty for visitors. */
	linkedCopies: LinkedGiftCopy[];
	/**
	 * Shared when the gift's link group spans recipients, else linked when the viewer sees linked
	 * copies, else null; derived from the group's wishlists, never from its stored kind.
	 */
	linkGroupKind: GiftLinkGroupKind | null;
	/** The shared gift's wishlists of other recipients; empty unless the gift is shared. */
	sharedWith: SharedGiftMember[];
}

/** Gift with computed fields for visitor/moderator view */
export interface GiftForVisitor extends GiftBase {
	likeCount: number;
	reservedCount: number;
	isFullyReserved: boolean;
	/**
	 * Display names of active reservers (account name, or the anonymous signature), in
	 * reservation order. Emitted to moderators only (issue #198); empty for every other
	 * viewer — visitors get the anonymous reserved state, and a self-promoted recipient
	 * sees counts only.
	 */
	reserverNames: string[];
	/** Active reservation id held by the current authenticated user for this gift, or null. */
	myReservationId: string | null;
	/** When the current user marked their reservation as bought (gifter-private), or null. */
	myReservationPurchasedAt: Date | null;
	/** Units held by the `myReservationId` reservation, or 0 without one. */
	myReservationQuantity: number;
	/** The `myReservationId` reservation was made on a linked copy on another wishlist. */
	myReservationOnLinkedCopy: boolean;
	/**
	 * Units included in {@link reservedCount} that were reserved on linked copies; 0 for visitors,
	 * who never learn about other lists.
	 */
	reservedOnLinkedCopiesCount: number;
}

/**
 * Cancels the viewer's reservation. A returned native Promise keeps the cancel action pending until
 * it settles, so repeated clicks send one cancel; any other return value counts as finished.
 */
export type GiftUnreserveHandler = (gift: GiftForVisitor) => void | Promise<unknown>;

/** Gift for the recipient's view – no reservation data (protects the surprise) */
export type GiftForRecipient = GiftBase;

/** Union type for gift based on role */
export type GiftByRole = GiftForVisitor | GiftForRecipient;

/** View mode for gift display; Carousel is offered on mobile only. */
export const GIFT_VIEW_MODES = {
	card: 'card',
	list: 'list',
	carousel: 'carousel',
} as const;

export type GiftViewMode = (typeof GIFT_VIEW_MODES)[keyof typeof GIFT_VIEW_MODES];

/** Card grid column preference; `automatic` keeps the responsive auto-fill layout. */
export const GIFT_CARD_COLUMN_OPTIONS = {
	automatic: 'automatic',
	four: 'four',
	five: 'five',
} as const;

export type GiftCardColumnOption =
	(typeof GIFT_CARD_COLUMN_OPTIONS)[keyof typeof GIFT_CARD_COLUMN_OPTIONS];

export function isGiftCardColumnOption(value: unknown): value is GiftCardColumnOption {
	return (
		typeof value === 'string' &&
		Object.values(GIFT_CARD_COLUMN_OPTIONS).includes(value as GiftCardColumnOption)
	);
}

/** Sort options for gifts */
export const GIFT_SORT_OPTIONS = {
	ownerOrder: 'ownerOrder',
	priority: 'priority',
	priceAsc: 'priceAsc',
	priceDesc: 'priceDesc',
	name: 'name',
	dateAdded: 'dateAdded',
} as const;

export type GiftSortOption = (typeof GIFT_SORT_OPTIONS)[keyof typeof GIFT_SORT_OPTIONS];

export const UNCATEGORIZED_GIFT_CATEGORY_FILTER_VALUE = '__uncategorized__' as const;
export const NO_PRIORITY_GIFT_PRIORITY_FILTER_VALUE = '__no_priority__' as const;
export const NO_LINK_GIFT_STORE_FILTER_VALUE = '__no_link__' as const;

export type GiftCategoryFilterValue = string | typeof UNCATEGORIZED_GIFT_CATEGORY_FILTER_VALUE;
export type GiftPriorityFilterValue = string | typeof NO_PRIORITY_GIFT_PRIORITY_FILTER_VALUE;
/** A store domain (see `extractGiftStoreDomain`) or the no-link sentinel. */
export type GiftStoreFilterValue = string | typeof NO_LINK_GIFT_STORE_FILTER_VALUE;

export const GIFT_GROUPING_OPTIONS = {
	none: 'none',
	priority: 'priority',
	category: 'category',
} as const;

export type GiftGroupingOption = (typeof GIFT_GROUPING_OPTIONS)[keyof typeof GIFT_GROUPING_OPTIONS];

export interface GiftFilterOption<Value extends string = string> {
	value: Value;
	label: string;
}

/** Filter options for gifts */
export interface GiftFilters {
	availableOnly: boolean;
	withLinkOnly: boolean;
	likedOnly: boolean;
	/** Received gifts are archived from ordinary browsing unless explicitly requested. */
	showReceived: boolean;
	categoryValues: GiftCategoryFilterValue[];
	priorityValues: GiftPriorityFilterValue[];
	storeValues: GiftStoreFilterValue[];
}

/** Supported currencies */
export const GIFT_CURRENCIES = {
	CZK: 'CZK',
	EUR: 'EUR',
	USD: 'USD',
} as const;

export type GiftCurrency = (typeof GIFT_CURRENCIES)[keyof typeof GIFT_CURRENCIES];

/** Default currency for new/parsed gifts when none is detected. */
export const DEFAULT_GIFT_CURRENCY: GiftCurrency = GIFT_CURRENCIES.CZK;

/**
 * Binary priority a draft carries before commit. Mapped to a concrete wishlist
 * priority level by rank at commit time (high → lowest sortOrder, medium → 2nd).
 */
export const DRAFT_PRIORITY = { high: 'high', medium: 'medium' } as const;

export type DraftPriority = (typeof DRAFT_PRIORITY)[keyof typeof DRAFT_PRIORITY];

/** Picklist-friendly tuple of priority values. */
export const DRAFT_PRIORITY_VALUES = [DRAFT_PRIORITY.high, DRAFT_PRIORITY.medium] as const;

/** Empty heart — every imported/batch row starts at medium until toggled high. */
export const DEFAULT_DRAFT_PRIORITY: DraftPriority = DRAFT_PRIORITY.medium;

export const GIFT_CURRENCY_LABELS = {
	CZK: 'CZK (Kč)',
	EUR: 'EUR',
	USD: 'USD',
} as const satisfies Record<GiftCurrency, string>;

/** Optional gift fields shared by the create and update inputs. */
interface EditableGiftFields {
	links?: GiftLink[] | null;
	price?: number | null;
	/** Upper bound of a non-binding price range hint (issue #155). Null = single price (`price`). */
	priceMax?: number | null;
	currency?: GiftCurrency | null;
	imageUrl?: string | null;
	imageKey?: string | null;
	imageMeta?: ImageMetadata | null;
	/** The complete ordered gallery, replacing every image; the single image fields edit only the cover. */
	images?: GiftImage[];
	quantity?: number | null;
	priorityLevelId?: string | null;
	/** The complete ordered category list; the first is primary. */
	categoryIds?: string[];
	/** Superseded by {@link categoryIds}: a category replaces only the primary, null clears all. */
	categoryId?: string | null;
}

/** Input for creating a new gift */
export interface CreateGiftInput extends EditableGiftFields {
	wishlistId: string;
	name: string;
	description?: string | null;
}

export const GIFT_CURRENCY_VALUES = Object.values(GIFT_CURRENCIES);

/** Largest exact monetary value supported by the numeric(12,2) persistence columns. */
export const MAX_GIFT_PRICE = 9_999_999_999.99;

function hasAtMostTwoDecimalPlaces(value: number): boolean {
	const [coefficient, exponentText] = value.toString().toLowerCase().split('e');
	const fractionLength = coefficient.split('.')[1]?.length ?? 0;
	const exponent = exponentText === undefined ? 0 : Number(exponentText);
	return Math.max(0, fractionLength - exponent) <= 2;
}

/** Whether a price fits the finite, non-negative numeric(12,2) persistence contract. */
export function isValidGiftPrice(value: number): boolean {
	return (
		Number.isFinite(value) &&
		value >= 0 &&
		value <= MAX_GIFT_PRICE &&
		hasAtMostTwoDecimalPlaces(value)
	);
}

/** Shared persistence-safe monetary validation (finite, non-negative, and at most 2 decimals). */
export const GiftPriceSchema = v.pipe(
	v.number(),
	v.finite(),
	v.minValue(0),
	v.maxValue(MAX_GIFT_PRICE),
	v.check(isValidGiftPrice, 'price must have at most two decimal places'),
);

/** Optional link and price fields that every gift input validates identically. */
const GiftLinkAndPriceFieldEntries = {
	links: v.optional(v.nullable(GiftLinksSchema)),
	price: v.optional(v.nullable(GiftPriceSchema)),
	priceMax: v.optional(v.nullable(GiftPriceSchema)),
	currency: v.optional(v.nullable(v.picklist(GIFT_CURRENCY_VALUES))),
};

/** A gift's ordered category list: each category once, the first primary, at most the limit. */
export const GiftCategoryIdsSchema = v.pipe(
	v.array(v.string()),
	v.maxLength(MAX_GIFT_CATEGORIES, `A gift has at most ${MAX_GIFT_CATEGORIES} categories.`),
	v.check(
		(ids: string[]) => isValidGiftCategoryIdList(ids),
		'Each category may appear only once.',
	),
	v.description(
		`The gift's categories in order; the first is the primary one that category grouping uses. At most ${MAX_GIFT_CATEGORIES}.`,
	),
);

/** Optional gift fields that creating and updating a gift validate identically. */
const EditableGiftFieldEntries = {
	...GiftLinkAndPriceFieldEntries,
	imageUrl: v.optional(v.nullable(v.string())),
	imageKey: v.optional(v.nullable(v.string())),
	imageMeta: v.optional(v.nullable(ImageMetadataSchema)),
	images: v.optional(GiftImagesSchema),
	quantity: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1)))),
	priorityLevelId: v.optional(v.nullable(v.string())),
	categoryIds: v.optional(GiftCategoryIdsSchema),
	categoryId: v.optional(
		v.pipe(
			v.nullable(v.string()),
			v.description(
				'Deprecated: send `categoryIds` instead. A category replaces only the primary (first) category; null removes every category.',
			),
		),
	),
};

function namesCategoriesOnce(input: { categoryIds?: unknown; categoryId?: unknown }): boolean {
	return input.categoryIds === undefined || input.categoryId === undefined;
}

const CATEGORY_FIELDS_EXCLUSIVE_MESSAGE = 'Send either categoryIds or the deprecated categoryId.';

function namesImagesOnce(input: {
	images?: unknown;
	imageUrl?: unknown;
	imageKey?: unknown;
	imageMeta?: unknown;
}): boolean {
	return (
		input.images === undefined ||
		(input.imageUrl === undefined &&
			input.imageKey === undefined &&
			input.imageMeta === undefined)
	);
}

const IMAGE_FIELDS_EXCLUSIVE_MESSAGE =
	'Send either images or the single cover fields imageUrl, imageKey and imageMeta.';

export const CreateGiftInputSchema = v.pipe(
	v.strictObject({
		wishlistId: v.string(),
		name: v.pipe(v.string(), v.trim(), v.minLength(1)),
		description: v.optional(v.nullable(v.string())),
		...EditableGiftFieldEntries,
	}),
	v.check(isPriceRangeValid, 'priceMax must be greater than or equal to price'),
	v.check((input) => namesCategoriesOnce(input), CATEGORY_FIELDS_EXCLUSIVE_MESSAGE),
	v.check((input) => namesImagesOnce(input), IMAGE_FIELDS_EXCLUSIVE_MESSAGE),
);

/**
 * Wire shape of one import/batch draft committed into a real gift. Mirrors the
 * editable {@link GiftDraft} grid row minus DB-managed fields (wishlist and
 * sortOrder). `name` is required; everything else optional. `priority` is a
 * binary rank the server resolves to a concrete priority level at commit.
 */
export const GiftDraftInputSchema = v.pipe(
	v.object({
		name: v.pipe(v.string(), v.trim(), v.minLength(1)),
		description: v.optional(v.nullable(v.string())),
		...GiftLinkAndPriceFieldEntries,
		imageUrl: v.optional(
			v.nullable(
				v.pipe(
					v.string(),
					v.url(),
					v.check((url) => url.startsWith('https://'), 'imageUrl must use HTTPS'),
				),
			),
			null,
		),
		quantity: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1)), 1),
		priority: v.optional(v.picklist(DRAFT_PRIORITY_VALUES), DEFAULT_DRAFT_PRIORITY),
		categoryId: v.optional(v.nullable(v.string())),
		importedCategoryLabel: v.optional(v.nullable(v.string())),
	}),
	v.check(isPriceRangeValid, 'priceMax must be greater than or equal to price'),
);

export type GiftDraftInput = v.InferOutput<typeof GiftDraftInputSchema>;

/**
 * Edit or delete one existing description append by index, within that segment's own grace
 * window (issue #83). `text: null` (or blank) deletes the segment; a non-blank `text` replaces it
 * and resets its `addedAt` (re-opening the segment's window). Mutually exclusive with appending a
 * new segment via {@link UpdateGiftInput.description}.
 */
export interface DescriptionAppendEdit {
	index: number;
	text: string | null;
}

/** Input for updating an existing gift */
export interface UpdateGiftInput extends EditableGiftFields {
	id: string;
	name?: string;
	description?: string | null;
	descriptionAppendEdit?: DescriptionAppendEdit;
}

export const UpdateGiftInputSchema = v.pipe(
	v.object({
		id: v.string(),
		name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1))),
		description: v.optional(v.nullable(v.string())),
		descriptionAppendEdit: v.optional(
			v.object({
				index: v.pipe(v.number(), v.integer(), v.minValue(0)),
				text: v.nullable(v.string()),
			}),
		),
		...EditableGiftFieldEntries,
	}),
	v.check(isPriceRangeValid, 'priceMax must be greater than or equal to price'),
	v.check((input) => namesCategoriesOnce(input), CATEGORY_FIELDS_EXCLUSIVE_MESSAGE),
	v.check((input) => namesImagesOnce(input), IMAGE_FIELDS_EXCLUSIVE_MESSAGE),
);

/** Gift properties a grouped reorder may change: the active priority or category grouping. */
export const GIFT_REORDER_GROUP_FIELDS = [
	GIFT_GROUPING_OPTIONS.priority,
	GIFT_GROUPING_OPTIONS.category,
] as const;

export type GiftReorderGroupField = (typeof GIFT_REORDER_GROUP_FIELDS)[number];

const ReorderGiftGroupChangeSchema = v.pipe(
	v.strictObject({
		giftId: v.string(),
		field: v.picklist(GIFT_REORDER_GROUP_FIELDS),
		/**
		 * Priority level or category id; null moves the gift to "Bez priority" / "Bez kategorie".
		 * A category replaces only the primary category; null drops it and promotes the next.
		 */
		value: v.nullable(v.string()),
		/** The whole category list to restore, e.g. when undoing a move; it must lead with `value`. */
		categoryIds: v.optional(GiftCategoryIdsSchema),
	}),
	v.check(
		(change) =>
			change.categoryIds === undefined ||
			(change.field === GIFT_GROUPING_OPTIONS.category &&
				(change.categoryIds[0] ?? null) === change.value),
		'categoryIds must belong to a category change and lead with its value',
	),
);

export type ReorderGiftGroupChange = v.InferOutput<typeof ReorderGiftGroupChangeSchema>;

/**
 * The wishlist's complete active (non-received) gift set in its new manual order, plus optional
 * `groupChanges` that move gifts to another priority or category atomically with that order.
 */
export const ReorderGiftsInputSchema = v.strictObject({
	wishlistId: v.string(),
	orderedGiftIds: v.array(v.string()),
	groupChanges: v.optional(
		v.pipe(
			v.array(ReorderGiftGroupChangeSchema),
			v.check(
				(changes) =>
					new Set(changes.map((change) => change.giftId)).size === changes.length,
				'Each gift may change its group at most once.',
			),
		),
	),
});

export type ReorderGiftsInput = v.InferOutput<typeof ReorderGiftsInputSchema>;

export const MarkGiftReceivedInputSchema = v.object({
	giftId: v.string(),
	received: v.boolean(),
});

export const BULK_IMAGE_BACKGROUNDS = [null, '#ffffff', '#000000'] as const;

const BulkGiftBaseSchema = {
	wishlistId: v.string(),
	giftIds: v.pipe(v.array(v.string()), v.minLength(1)),
};

/** One deliberately narrow field change applied atomically to selected gifts. */
export const BulkUpdateGiftsInputSchema = v.variant('action', [
	v.strictObject({
		...BulkGiftBaseSchema,
		action: v.literal('priority'),
		priorityLevelId: v.nullable(v.string()),
	}),
	v.strictObject({
		...BulkGiftBaseSchema,
		action: v.literal('category'),
		categoryId: v.pipe(
			v.nullable(v.string()),
			v.description(
				'A category replaces each gift’s primary (first) category; null removes every category. Use `addCategory` or `removeCategory` to change one category.',
			),
		),
	}),
	v.strictObject({
		...BulkGiftBaseSchema,
		action: v.literal('addCategory'),
		categoryId: v.pipe(
			v.string(),
			v.description(
				`Appended to gifts without it; a gift that already has ${MAX_GIFT_CATEGORIES} categories stays unchanged.`,
			),
		),
	}),
	v.strictObject({
		...BulkGiftBaseSchema,
		action: v.literal('removeCategory'),
		categoryId: v.string(),
	}),
	v.strictObject({
		...BulkGiftBaseSchema,
		action: v.literal('imageFit'),
		fit: v.picklist(['fill', 'fit']),
	}),
	v.strictObject({
		...BulkGiftBaseSchema,
		action: v.literal('imageBackground'),
		background: v.union([
			v.null(),
			v.literal(BULK_IMAGE_BACKGROUNDS[1]),
			v.literal(BULK_IMAGE_BACKGROUNDS[2]),
		]),
	}),
	v.strictObject({
		...BulkGiftBaseSchema,
		action: v.literal('received'),
		received: v.boolean(),
	}),
	v.strictObject({
		...BulkGiftBaseSchema,
		action: v.literal('restoreReceived'),
		states: v.record(v.string(), v.boolean()),
	}),
]);

export type BulkUpdateGiftsInput = v.InferOutput<typeof BulkUpdateGiftsInputSchema>;
