import * as v from 'valibot';
import { error, isHttpError } from '@sveltejs/kit';
import {
	publicQuery,
	guardedCommand,
	guardedQueryWithArgs,
	singleFlightRefresh,
} from '$lib/server/remote.js';
import { SERVER_ERROR } from '$lib/modules/errors/server_error_codes.js';
import { executeOperation } from '$lib/server/operations/runner.js';
import { userInterfaceActor } from '$lib/server/operations/actor.js';
import {
	readBulkCopyDestinationsOperation,
	readPriorityLevelsOperation,
	readWishlistGiftsOperation,
} from '$lib/server/operations/gift_read_operations.js';
import {
	createGiftOperation,
	deleteGiftOperation,
	markGiftReceivedOperation,
	unlinkGiftOperation,
	updateGiftOperation,
} from '$lib/server/operations/gift_mutation_operations.js';
import {
	bulkCopyGiftsOperation,
	bulkUpdateGiftsOperation,
	reorderGiftsOperation,
} from '$lib/server/operations/gift_bulk_operations.js';
import {
	readGiftShareDestinationsOperation,
	shareGiftsOperation,
} from '$lib/server/operations/gift_share_operations.js';
import {
	CreateGiftInputSchema,
	UpdateGiftInputSchema,
	ReorderGiftsInputSchema,
	MarkGiftReceivedInputSchema,
	BulkUpdateGiftsInputSchema,
	GIFT_GROUPING_OPTIONS,
} from './types.js';
import { BulkCopyGiftsInputSchema, MAX_BULK_COPY_GIFTS } from './gift_bulk_copy.js';
import { isBulkCategoryAction } from './gift_bulk_update.js';
import { getGiftCategories } from '$lib/modules/gift-categories/gift_category_queries.remote.js';

// Thin adapters over the operation core, which owns authorization and the post-share rules.

export const getGiftsByWishlistShortId = publicQuery(v.string(), (authContext, shortId) =>
	executeOperation(
		authContext === null ? null : userInterfaceActor(authContext.user),
		readWishlistGiftsOperation,
		{ wishlistShortId: shortId },
	),
);

export const createGift = guardedCommand(CreateGiftInputSchema, async ({ user }, input) => {
	const { gift, wishlistShortId } = await executeOperation(
		userInterfaceActor(user),
		createGiftOperation,
		input,
	);

	// Gift creation changes both the visible list and category assignment counts.
	await singleFlightRefresh(getGiftsByWishlistShortId, wishlistShortId);
	await singleFlightRefresh(getGiftCategories, input.wishlistId);

	return gift;
});

export const updateGift = guardedCommand(UpdateGiftInputSchema, async ({ user }, input) => {
	const { gift, wishlistId, wishlistShortId, didCategoryChange } = await executeOperation(
		userInterfaceActor(user),
		updateGiftOperation,
		input,
	);

	// Keep both gift data and category assignment counts current after category moves.
	await singleFlightRefresh(getGiftsByWishlistShortId, wishlistShortId);
	if (didCategoryChange) {
		await singleFlightRefresh(getGiftCategories, wishlistId);
	}

	return gift;
});

export const deleteGift = guardedCommand(v.string(), async ({ user }, giftId) => {
	const { wishlistId, wishlistShortId } = await executeOperation(
		userInterfaceActor(user),
		deleteGiftOperation,
		{ giftId },
	);

	// Deletion changes both the visible list and category assignment counts.
	await singleFlightRefresh(getGiftsByWishlistShortId, wishlistShortId);
	await singleFlightRefresh(getGiftCategories, wishlistId);
});

export const reorderGifts = guardedCommand(ReorderGiftsInputSchema, async ({ user }, input) => {
	const { wishlistShortId, changedGroupFields } = await executeOperation(
		userInterfaceActor(user),
		reorderGiftsOperation,
		input,
	);
	if (changedGroupFields.length === 0) {
		return;
	}
	// Group changes alter badges, groups and category counts; pure order changes stay optimistic.
	await singleFlightRefresh(getGiftsByWishlistShortId, wishlistShortId);
	if (changedGroupFields.includes(GIFT_GROUPING_OPTIONS.category)) {
		await singleFlightRefresh(getGiftCategories, input.wishlistId);
	}
});

export const bulkUpdateGifts = guardedCommand(
	BulkUpdateGiftsInputSchema,
	async ({ user }, input) => {
		const { updatedIds, priorReceived, wishlistShortId } = await executeOperation(
			userInterfaceActor(user),
			bulkUpdateGiftsOperation,
			input,
		);

		await singleFlightRefresh(getGiftsByWishlistShortId, wishlistShortId);
		if (isBulkCategoryAction(input)) {
			await singleFlightRefresh(getGiftCategories, input.wishlistId);
		}
		return { updatedIds, priorReceived };
	},
);

export const markGiftReceived = guardedCommand(
	MarkGiftReceivedInputSchema,
	async ({ user }, input) => {
		const { gift, wishlistShortId } = await executeOperation(
			userInterfaceActor(user),
			markGiftReceivedOperation,
			input,
		);

		// Single-flight refresh (issue #108, REQ-3/4): only the gift list rides back.
		await singleFlightRefresh(getGiftsByWishlistShortId, wishlistShortId);

		return gift;
	},
);

/** Stops a gift syncing with its linked copies on the recipient's other wishlists. */
export const unlinkGift = guardedCommand(unlinkGiftOperation.input, async ({ user }, input) => {
	const { wishlistShortId } = await executeOperation(
		userInterfaceActor(user),
		unlinkGiftOperation,
		input,
	);
	await singleFlightRefresh(getGiftsByWishlistShortId, wishlistShortId);
});

/** Eligible non-archived destinations managed by the current actor for the selected gifts. */
export const getBulkCopyDestinations = guardedQueryWithArgs(
	v.strictObject({
		sourceWishlistId: v.string(),
		giftIds: v.pipe(v.array(v.string()), v.minLength(1), v.maxLength(MAX_BULK_COPY_GIFTS)),
	}),
	({ user }, input) =>
		executeOperation(userInterfaceActor(user), readBulkCopyDestinationsOperation, input),
);

export const bulkCopyGifts = guardedCommand(BulkCopyGiftsInputSchema, async ({ user }, input) => {
	try {
		const { createdIds, linkedIds, removedSourceIds, destinationShortId, sourceShortId } =
			await executeOperation(userInterfaceActor(user), bulkCopyGiftsOperation, input);
		await singleFlightRefresh(getGiftsByWishlistShortId, destinationShortId);
		await singleFlightRefresh(getGiftCategories, input.destinationWishlistId);
		// Linked sources now list their new copies.
		if (removedSourceIds.length > 0 || linkedIds.length > 0) {
			await singleFlightRefresh(getGiftsByWishlistShortId, sourceShortId);
		}
		if (removedSourceIds.length > 0) {
			await singleFlightRefresh(getGiftCategories, input.sourceWishlistId);
		}
		return { createdIds, linkedIds, removedSourceIds };
	} catch (thrown) {
		if (isHttpError(thrown)) {
			throw thrown;
		}
		console.error('[Bulk gift copy] failed', thrown);
		error(500, SERVER_ERROR.BULK_COPY_FAILED);
	}
});

/** Lists the current actor may share the given gifts to (issue #737). */
export const getGiftShareDestinations = guardedQueryWithArgs(
	readGiftShareDestinationsOperation.input,
	({ user }, input) =>
		executeOperation(userInterfaceActor(user), readGiftShareDestinationsOperation, input),
);

/** Shares gifts with other recipients' lists; every list of each gift then lists the others. */
export const shareGifts = guardedCommand(shareGiftsOperation.input, async ({ user }, input) => {
	const { createdIds, affectedWishlistShortIds } = await executeOperation(
		userInterfaceActor(user),
		shareGiftsOperation,
		input,
	);
	for (const wishlistShortId of affectedWishlistShortIds) {
		await singleFlightRefresh(getGiftsByWishlistShortId, wishlistShortId);
	}
	for (const wishlistId of input.wishlistIds) {
		await singleFlightRefresh(getGiftCategories, wishlistId);
	}
	return { createdIds };
});

/** Fetch priority levels for a wishlist */
export const getPriorityLevels = guardedQueryWithArgs(v.string(), ({ user }, wishlistId) =>
	executeOperation(userInterfaceActor(user), readPriorityLevelsOperation, { wishlistId }),
);
