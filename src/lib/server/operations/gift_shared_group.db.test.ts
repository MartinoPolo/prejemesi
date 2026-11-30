import {
	DB_READY,
	MANAGER_ID,
	RECIPIENT_ID,
	RESERVER_ID,
	captureError,
	createGiftFixture,
	errorMessage,
	expectRejection,
	fixtureId,
	managerActor,
	outsiderActor,
	readGift,
	recipientActor,
	removeFixtureRows,
	seedFixtureUsers,
} from './operations.db.test-setup.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { getDb } from '$lib/server/db/index.js';
import { user } from '$lib/server/db/auth.schema.js';
import { gift, giftLike, giftLinkGroup, reservation } from '$lib/server/db/gift.schema.js';
import { notification } from '$lib/server/db/notification.schema.js';
import { parseNewGiftDigestPayload } from '$lib/modules/notifications/new_gift_digest.js';
import { WISHLIST_KIND, type WishlistKind } from '$lib/modules/wishlists/types.js';
import { priorityLevel, wishlist } from '$lib/server/db/wishlist.schema.js';
import { moderatorAssignment } from '$lib/server/db/moderator.schema.js';
import { wishlistFollower } from '$lib/server/db/follower.schema.js';
import { getHomeOverview } from '$lib/modules/wishlists/home_overview_service.js';
import { dispatchNotification } from '$lib/modules/notifications/notification_dispatcher.js';
import { NOTIFICATION_TYPE } from '$lib/modules/notifications/types.js';
import { SERVER_ERROR } from '$lib/modules/errors/server_error_codes.js';
import { GIFT_LINK_GROUP_KIND } from '$lib/modules/gifts/gift_link_group_kind.js';
import type { GiftForRecipient, GiftForVisitor } from '$lib/modules/gifts/types.js';
import { createCustomGiftCategoryWithDatabase } from '$lib/modules/gift-categories/gift_categories_service.js';
import { AGENT_SCOPE } from '$lib/modules/access_tokens/scopes.js';
import {
	authorizeAgentOperations,
	executeAgentOperationBatch,
	type AgentOperationRequest,
} from '$lib/server/agent_access/authorization.js';
import type { AgentAccessGrant } from '$lib/server/agent_access/agent_grant.js';
import { tokenChannel, type OperationActor } from './actor.js';
import { executeOperation } from './runner.js';
import { bulkCopyGiftsOperation } from './gift_bulk_operations.js';
import {
	appendGiftDescriptionOperation,
	deleteGiftOperation,
	markGiftReceivedOperation,
	unlinkGiftOperation,
	updateGiftOperation,
} from './gift_mutation_operations.js';
import {
	readBulkCopyDestinationsOperation,
	readWishlistGiftsOperation,
} from './gift_read_operations.js';
import { reserveGiftOperation, unreserveGiftOperation } from './reservation_operations.js';
import { readReservationLedgerOperation } from './reservation_read_operations.js';
import { toggleGiftLikeOperation } from './gift_like_operations.js';
import {
	archiveWishlistOperation,
	deleteWishlistOperation,
	revertWishlistToDraftOperation,
} from './wishlist_lifecycle_operations.js';
import { readWishlistOperation } from './wishlist_read_operations.js';
import { REVERT_CAPABILITY } from '$lib/modules/wishlists/wishlist_capabilities.js';
import {
	readGiftShareDestinationsOperation,
	shareGiftsOperation,
} from './gift_share_operations.js';

const reserverActor: OperationActor = { ...outsiderActor, userId: RESERVER_ID, userName: 'Gifter' };

/** The second child: linked recipient of their own list and správce of their sibling's. */
const SIBLING_ID = fixtureId('sibling');
const siblingActor: OperationActor = { ...outsiderActor, userId: SIBLING_ID, userName: 'Sibling' };
/** A správce of the sibling's list only. */
const OTHER_MANAGER_ID = fixtureId('other-manager');
const otherManagerActor: OperationActor = {
	...outsiderActor,
	userId: OTHER_MANAGER_ID,
	userName: 'Other manager',
};
const LIKER_ID = fixtureId('liker');
const likerActor: OperationActor = { ...outsiderActor, userId: LIKER_ID, userName: 'Liker' };

/** A wishlist of the given recipient account, or of a written name, that the manager manages. */
async function recipientWishlist(
	recipient: { userId: string } | { name: string },
	options: {
		status?: 'draft' | 'active' | 'archived';
		recipientIsModerator?: boolean;
		sharedAt?: Date;
		kind?: WishlistKind;
	} = {},
): Promise<{ id: string; shortId: string }> {
	const id = fixtureId('wishlist');
	const shortId = fixtureId('short');
	const status = options.status ?? 'active';
	const sharedAt = status === 'draft' ? null : (options.sharedAt ?? new Date());
	await getDb()
		.insert(wishlist)
		.values({
			id,
			shortId,
			title: `List ${id}`,
			recipientUserId: 'userId' in recipient ? recipient.userId : null,
			recipientName: 'name' in recipient ? recipient.name : null,
			status,
			sharedAt,
			firstSharedAt: sharedAt,
			recipientIsModerator: options.recipientIsModerator ?? false,
			kind: options.kind ?? WISHLIST_KIND.occasion,
		});
	await getDb().insert(moderatorAssignment).values({ wishlistId: id, userId: MANAGER_ID });
	return { id, shortId };
}

async function assignManager(wishlistId: string, userId: string): Promise<void> {
	await getDb().insert(moderatorAssignment).values({ wishlistId, userId });
}

/** One gift shared by the manager between the first child's list and the second child's. */
async function sharedPair(
	options: {
		gift?: Parameters<typeof createGiftFixture>[1];
		first?: Parameters<typeof recipientWishlist>[1];
		second?: Parameters<typeof recipientWishlist>[1];
	} = {},
) {
	const firstWishlist = await recipientWishlist({ userId: RECIPIENT_ID }, options.first);
	const secondWishlist = await recipientWishlist({ userId: SIBLING_ID }, options.second);
	const firstGiftId = await createGiftFixture(firstWishlist.id, options.gift);
	const shared = await executeOperation(managerActor, shareGiftsOperation, {
		giftIds: [firstGiftId],
		wishlistIds: [secondWishlist.id],
	});
	const secondGiftId = shared.createdIds[0]!;
	return { firstWishlist, secondWishlist, firstGiftId, secondGiftId, shared };
}

async function readListGift(actor: OperationActor | null, wishlistShortId: string, giftId: string) {
	const { gifts } = await executeOperation(actor, readWishlistGiftsOperation, {
		wishlistShortId,
	});
	const found = gifts.find((listedGift) => listedGift.id === giftId);
	if (found === undefined) {
		throw new Error(`Missing gift ${giftId} on ${wishlistShortId}`);
	}
	return found;
}

function carriesReservationState(
	listedGift: GiftForRecipient | GiftForVisitor,
): listedGift is GiftForVisitor {
	return 'reservedCount' in listedGift;
}

function asVisitorGift(listedGift: GiftForRecipient | GiftForVisitor): GiftForVisitor {
	if (!carriesReservationState(listedGift)) {
		throw new Error('Expected reservation state');
	}
	return listedGift;
}

async function reserve(actor: OperationActor, giftId: string, quantity = 1) {
	return executeOperation(actor, reserveGiftOperation, { giftId, quantity });
}

function agentGrant(wishlistIds: string[] | null): AgentAccessGrant {
	return {
		userId: managerActor.userId,
		userName: managerActor.userName,
		tokenName: 'Agent',
		channel: tokenChannel('Agent'),
		scopes: [AGENT_SCOPE.read, AGENT_SCOPE.giftsWrite],
		wishlistIds,
	};
}

async function runAsAgent(grant: AgentAccessGrant, requests: AgentOperationRequest[]) {
	return executeAgentOperationBatch(grant, await authorizeAgentOperations(grant, requests));
}

async function linkGroupIdOf(giftId: string): Promise<string | null> {
	return (await readGift(giftId)).linkGroupId;
}

function notifiedUserIds(type: string): string[] {
	return vi
		.mocked(dispatchNotification)
		.mock.calls.filter(([payload]) => payload.type === type)
		.flatMap(([payload]) => payload.targetUserIds ?? []);
}

beforeAll(async () => {
	if (DB_READY) {
		await seedFixtureUsers();
		await getDb()
			.insert(user)
			.values([
				{ id: SIBLING_ID, name: 'Sourozenec', email: `${SIBLING_ID}@example.com` },
				{
					id: OTHER_MANAGER_ID,
					name: 'Druhý správce',
					email: `${OTHER_MANAGER_ID}@example.com`,
				},
				{ id: LIKER_ID, name: 'Liker', email: `${LIKER_ID}@example.com` },
			]);
	}
});
afterAll(removeFixtureRows);
beforeEach(() => {
	vi.mocked(dispatchNotification).mockClear();
});

describe.skipIf(!DB_READY)('sharing a gift across recipients (issue #737)', () => {
	it('puts a row on every list in one shared group, keeping priority and order per list', async () => {
		const firstWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const secondWishlist = await recipientWishlist({ name: 'Babička' });
		await getDb()
			.insert(priorityLevel)
			.values([
				{ wishlistId: firstWishlist.id, label: 'high', sortOrder: 0 },
				{ wishlistId: secondWishlist.id, label: 'high', sortOrder: 0 },
			]);
		const [firstHigh] = await getDb()
			.select({ id: priorityLevel.id })
			.from(priorityLevel)
			.where(eq(priorityLevel.wishlistId, firstWishlist.id));
		const [secondHigh] = await getDb()
			.select({ id: priorityLevel.id })
			.from(priorityLevel)
			.where(eq(priorityLevel.wishlistId, secondWishlist.id));
		const category = await createCustomGiftCategoryWithDatabase(getDb(), {
			wishlistId: firstWishlist.id,
			label: 'Stavebnice',
			color: '#123456',
		});
		await createGiftFixture(secondWishlist.id, { sortOrder: 4 });
		const giftId = await createGiftFixture(firstWishlist.id, {
			name: 'LEGO hrad',
			description: 'Velký',
			price: 2500,
			quantity: 3,
			received: true,
			priorityLevelId: firstHigh!.id,
			categoryIds: [category.id],
		});

		const shared = await executeOperation(managerActor, shareGiftsOperation, {
			giftIds: [giftId],
			wishlistIds: [secondWishlist.id],
		});

		const sharedGiftId = shared.createdIds[0]!;
		const sharedRow = await readGift(sharedGiftId);
		expect(sharedRow).toMatchObject({
			wishlistId: secondWishlist.id,
			name: 'LEGO hrad',
			description: 'Velký',
			price: 2500,
			quantity: 3,
			received: true,
			priorityLevelId: secondHigh!.id,
			sortOrder: 5,
		});
		const linkGroupId = await linkGroupIdOf(giftId);
		expect(linkGroupId).not.toBeNull();
		expect(sharedRow.linkGroupId).toBe(linkGroupId);
		const [group] = await getDb()
			.select({ kind: giftLinkGroup.kind })
			.from(giftLinkGroup)
			.where(eq(giftLinkGroup.id, linkGroupId!));
		expect(group?.kind).toBe(GIFT_LINK_GROUP_KIND.sharedAcrossRecipients);
		const sharedCategory = await readListGift(
			managerActor,
			secondWishlist.shortId,
			sharedGiftId,
		);
		expect(sharedCategory.categories.map((listed) => listed.customLabel)).toEqual([
			'Stavebnice',
		]);
	});

	it('refuses a user who does not manage every participating list', async () => {
		const firstWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const secondWishlist = await recipientWishlist({ userId: SIBLING_ID });
		const giftId = await createGiftFixture(firstWishlist.id);
		await expectRejection(
			executeOperation(recipientActor, shareGiftsOperation, {
				giftIds: [giftId],
				wishlistIds: [secondWishlist.id],
			}),
			403,
			SERVER_ERROR.GIFT_SHARE_NOT_MANAGER,
		);
		expect(await linkGroupIdOf(giftId)).toBeNull();
	});

	it('refuses lists of the same recipient', async () => {
		const firstWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const sameRecipientWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const giftId = await createGiftFixture(firstWishlist.id);
		await expectRejection(
			executeOperation(managerActor, shareGiftsOperation, {
				giftIds: [giftId],
				wishlistIds: [sameRecipientWishlist.id],
			}),
			400,
			SERVER_ERROR.GIFT_SHARE_SAME_RECIPIENT,
		);
	});

	it('refuses two destinations of one recipient', async () => {
		const firstWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const siblingWishlist = await recipientWishlist({ userId: SIBLING_ID });
		const otherSiblingWishlist = await recipientWishlist({ userId: SIBLING_ID });
		const giftId = await createGiftFixture(firstWishlist.id);
		await expectRejection(
			executeOperation(managerActor, shareGiftsOperation, {
				giftIds: [giftId],
				wishlistIds: [siblingWishlist.id, otherSiblingWishlist.id],
			}),
			400,
			SERVER_ERROR.GIFT_SHARE_SAME_RECIPIENT,
		);
	});

	it('refuses an archived list', async () => {
		const firstWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const archivedWishlist = await recipientWishlist(
			{ userId: SIBLING_ID },
			{ status: 'archived' },
		);
		const giftId = await createGiftFixture(firstWishlist.id);
		await expectRejection(
			executeOperation(managerActor, shareGiftsOperation, {
				giftIds: [giftId],
				wishlistIds: [archivedWishlist.id],
			}),
			400,
			SERVER_ERROR.GIFT_SHARE_DESTINATION_UNAVAILABLE,
		);
	});

	it('adds another list to a shared gift, but only for a manager of every list', async () => {
		const { firstGiftId, secondGiftId, secondWishlist } = await sharedPair();
		const thirdWishlist = await recipientWishlist({ name: 'Bratranec' });
		await assignManager(thirdWishlist.id, OTHER_MANAGER_ID);
		await assignManager(secondWishlist.id, OTHER_MANAGER_ID);
		await expectRejection(
			executeOperation(otherManagerActor, shareGiftsOperation, {
				giftIds: [secondGiftId],
				wishlistIds: [thirdWishlist.id],
			}),
			403,
			SERVER_ERROR.GIFT_SHARE_NOT_MANAGER,
		);
		const added = await executeOperation(managerActor, shareGiftsOperation, {
			giftIds: [secondGiftId],
			wishlistIds: [thirdWishlist.id],
		});
		const groupId = await linkGroupIdOf(firstGiftId);
		expect(await linkGroupIdOf(added.createdIds[0]!)).toBe(groupId);
		expect(await linkGroupIdOf(secondGiftId)).toBe(groupId);
	});

	it('offers only managed active lists of other recipients as share destinations', async () => {
		const { firstGiftId, secondWishlist } = await sharedPair();
		const eligible = await recipientWishlist({ name: 'Bratranec' });
		const sameRecipient = await recipientWishlist({ userId: SIBLING_ID });
		const archived = await recipientWishlist({ name: 'Teta' }, { status: 'archived' });
		const destinations = await executeOperation(
			managerActor,
			readGiftShareDestinationsOperation,
			{ giftIds: [firstGiftId] },
		);
		const destinationIds = destinations.map((destination) => destination.id);
		expect(destinationIds).toContain(eligible.id);
		expect(destinationIds).not.toContain(sameRecipient.id);
		expect(destinationIds).not.toContain(secondWishlist.id);
		expect(destinationIds).not.toContain(archived.id);
		expect(destinations.find((destination) => destination.id === eligible.id)).toMatchObject({
			recipientDisplayName: 'Bratranec',
			recipientImage: null,
		});
	});
});

describe.skipIf(!DB_READY)('share destinations follow the share rule (issue #737)', () => {
	it('offers no destination to a správce who does not manage every list sharing the gift', async () => {
		const { secondWishlist, secondGiftId } = await sharedPair();
		await assignManager(secondWishlist.id, OTHER_MANAGER_ID);
		await recipientWishlist({ name: 'Bratranec' }).then(({ id }) =>
			assignManager(id, OTHER_MANAGER_ID),
		);
		const destinations = await executeOperation(
			otherManagerActor,
			readGiftShareDestinationsOperation,
			{ giftIds: [secondGiftId] },
		);
		expect(destinations).toEqual([]);
	});
});

describe.skipIf(!DB_READY)('agent sharing of a gift (issue #737)', () => {
	it('needs a wishlist-restricted token to cover every participating list', async () => {
		const firstWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const secondWishlist = await recipientWishlist({ userId: SIBLING_ID });
		const giftId = await createGiftFixture(firstWishlist.id);
		const request: AgentOperationRequest = {
			operationName: 'shareGifts',
			input: { giftIds: [giftId], wishlistIds: [secondWishlist.id] },
		};
		const thrown = await captureError(runAsAgent(agentGrant([firstWishlist.id]), [request]));
		expect(thrown).toMatchObject({ status: 403 });
		expect(errorMessage(thrown)).toBe(SERVER_ERROR.AGENT_WISHLIST_NOT_ALLOWED);
		expect(await linkGroupIdOf(giftId)).toBeNull();

		await runAsAgent(agentGrant([firstWishlist.id, secondWishlist.id]), [request]);
		expect(await linkGroupIdOf(giftId)).not.toBeNull();
	});

	it('needs the token to cover the lists the gift is already shared with', async () => {
		const { firstGiftId, firstWishlist } = await sharedPair();
		const thirdWishlist = await recipientWishlist({ name: 'Bratranec' });
		const thrown = await captureError(
			runAsAgent(agentGrant([firstWishlist.id, thirdWishlist.id]), [
				{
					operationName: 'shareGifts',
					input: { giftIds: [firstGiftId], wishlistIds: [thirdWishlist.id] },
				},
			]),
		);
		expect(thrown).toMatchObject({ status: 403 });
	});
});

describe.skipIf(!DB_READY)('one shared gift on every list (issue #737)', () => {
	it('shares units across lists and never over-reserves', async () => {
		const { firstWishlist, secondWishlist, firstGiftId, secondGiftId } = await sharedPair({
			gift: { quantity: 2 },
		});
		await reserve(reserverActor, firstGiftId, 2);
		const secondRow = asVisitorGift(
			await readListGift(managerActor, secondWishlist.shortId, secondGiftId),
		);
		expect(secondRow.reservedCount).toBe(2);
		expect(secondRow.isFullyReserved).toBe(true);
		const firstRow = asVisitorGift(
			await readListGift(outsiderActor, firstWishlist.shortId, firstGiftId),
		);
		expect(firstRow.reservedCount).toBe(2);
		const thrown = await captureError(reserve(outsiderActor, secondGiftId));
		expect(thrown).toMatchObject({ status: 400 });
		expect(JSON.parse(errorMessage(thrown))).toMatchObject({
			code: SERVER_ERROR.NOT_ENOUGH_AVAILABLE,
		});
	});

	it('shares received state and edits made from any list', async () => {
		const { firstGiftId, secondGiftId } = await sharedPair();
		await executeOperation(managerActor, markGiftReceivedOperation, {
			giftId: secondGiftId,
			received: true,
		});
		expect((await readGift(firstGiftId)).received).toBe(true);
		await executeOperation(managerActor, updateGiftOperation, {
			id: secondGiftId,
			name: 'Společné LEGO',
		});
		expect((await readGift(firstGiftId)).name).toBe('Společné LEGO');
	});

	it('counts a liker of any list once and lets them unlike from another list', async () => {
		const { firstWishlist, secondWishlist, firstGiftId, secondGiftId } = await sharedPair();
		const liked = await executeOperation(likerActor, toggleGiftLikeOperation, {
			giftId: firstGiftId,
		});
		expect(liked).toEqual({ liked: true, likeCount: 1 });
		await executeOperation(outsiderActor, toggleGiftLikeOperation, { giftId: secondGiftId });
		const secondRow = asVisitorGift(
			await readListGift(managerActor, secondWishlist.shortId, secondGiftId),
		);
		expect(secondRow.likeCount).toBe(2);
		const unliked = await executeOperation(likerActor, toggleGiftLikeOperation, {
			giftId: secondGiftId,
		});
		expect(unliked).toEqual({ liked: false, likeCount: 1 });
		const firstRow = asVisitorGift(
			await readListGift(managerActor, firstWishlist.shortId, firstGiftId),
		);
		expect(firstRow.likeCount).toBe(1);
	});

	it('lists the other lists by recipient, and the list itself only to their managers', async () => {
		const { firstWishlist, secondWishlist, firstGiftId, secondGiftId } = await sharedPair();
		const managerView = await readListGift(managerActor, firstWishlist.shortId, firstGiftId);
		expect(managerView.linkGroupKind).toBe(GIFT_LINK_GROUP_KIND.sharedAcrossRecipients);
		expect(managerView.linkedCopies).toEqual([]);
		expect(managerView.sharedWith).toEqual([
			{
				recipientKey: 'recipient-0',
				recipientDisplayName: 'Sourozenec',
				recipientImage: null,
				giftId: secondGiftId,
				wishlistId: secondWishlist.id,
				wishlistShortId: secondWishlist.shortId,
				wishlistTitle: `List ${secondWishlist.id}`,
			},
		]);
		const visitorView = await readListGift(null, firstWishlist.shortId, firstGiftId);
		expect(visitorView.linkGroupKind).toBe(GIFT_LINK_GROUP_KIND.sharedAcrossRecipients);
		expect(visitorView.sharedWith).toEqual([
			{
				recipientKey: 'recipient-0',
				recipientDisplayName: 'Sourozenec',
				recipientImage: null,
				giftId: null,
				wishlistId: null,
				wishlistShortId: null,
				wishlistTitle: null,
			},
		]);
	});
});

describe.skipIf(!DB_READY)('surprise protection of a shared gift (issue #737)', () => {
	it('hides the shared gift’s reservation state from a recipient who manages the other list', async () => {
		const { firstWishlist, firstGiftId } = await sharedPair();
		await assignManager(firstWishlist.id, SIBLING_ID);
		const ordinaryGiftId = await createGiftFixture(firstWishlist.id);
		await reserve(reserverActor, firstGiftId);
		await reserve(reserverActor, ordinaryGiftId);

		const { role, gifts } = await executeOperation(siblingActor, readWishlistGiftsOperation, {
			wishlistShortId: firstWishlist.shortId,
		});
		expect(role).toBe('moderator');
		const sharedRow = gifts.find((listed) => listed.id === firstGiftId)!;
		expect(sharedRow).not.toHaveProperty('reservedCount');
		expect(sharedRow).not.toHaveProperty('likeCount');
		expect(sharedRow).not.toHaveProperty('reserverNames');
		expect(sharedRow.sharedWith.map((member) => member.recipientDisplayName)).toEqual([
			'Sourozenec',
		]);
		// The rest of the list they manage keeps its reservation state.
		const ordinaryRow = asVisitorGift(gifts.find((listed) => listed.id === ordinaryGiftId)!);
		expect(ordinaryRow.reservedCount).toBe(1);
	});

	it('hides it from a recipient visiting the other list too', async () => {
		const { firstWishlist, firstGiftId } = await sharedPair();
		await reserve(reserverActor, firstGiftId);
		const visitedRow = await readListGift(siblingActor, firstWishlist.shortId, firstGiftId);
		expect(carriesReservationState(visitedRow)).toBe(false);
	});

	it('refuses a recipient reserving or liking the shared gift on another list', async () => {
		const { firstWishlist, firstGiftId } = await sharedPair();
		await assignManager(firstWishlist.id, SIBLING_ID);
		await expectRejection(
			reserve(siblingActor, firstGiftId),
			403,
			SERVER_ERROR.RECIPIENT_CANNOT_RESERVE_OWN_GIFTS,
		);
		await expectRejection(
			executeOperation(siblingActor, toggleGiftLikeOperation, { giftId: firstGiftId }),
			403,
			SERVER_ERROR.RECIPIENT_CANNOT_LIKE_OWN_GIFTS,
		);
	});

	it('refuses a recipient reserving a fully reserved shared gift without revealing it is reserved', async () => {
		const { firstGiftId } = await sharedPair();
		await reserve(reserverActor, firstGiftId);
		await expectRejection(
			reserve(siblingActor, firstGiftId),
			403,
			SERVER_ERROR.RECIPIENT_CANNOT_RESERVE_OWN_GIFTS,
		);
	});

	it('refuses a recipient who only visits the other list reserving or liking it there', async () => {
		const { firstWishlist, firstGiftId, secondGiftId } = await sharedPair();
		const { role } = await executeOperation(siblingActor, readWishlistGiftsOperation, {
			wishlistShortId: firstWishlist.shortId,
		});
		expect(role).toBe('visitor');
		await expectRejection(
			reserve(siblingActor, firstGiftId),
			403,
			SERVER_ERROR.RECIPIENT_CANNOT_RESERVE_OWN_GIFTS,
		);
		await expectRejection(
			executeOperation(siblingActor, toggleGiftLikeOperation, { giftId: firstGiftId }),
			403,
			SERVER_ERROR.RECIPIENT_CANNOT_LIKE_OWN_GIFTS,
		);
		const groupGiftIds = [firstGiftId, secondGiftId];
		expect(
			await getDb()
				.select({ id: reservation.id })
				.from(reservation)
				.where(inArray(reservation.giftId, groupGiftIds)),
		).toEqual([]);
		expect(
			await getDb()
				.select({ id: giftLike.id })
				.from(giftLike)
				.where(inArray(giftLike.giftId, groupGiftIds)),
		).toEqual([]);
	});

	it('shows a self-promoted recipient reservations on their own list as today', async () => {
		const { secondWishlist, secondGiftId } = await sharedPair({
			second: { recipientIsModerator: true },
		});
		await reserve(reserverActor, secondGiftId);
		const ownRow = asVisitorGift(
			await readListGift(siblingActor, secondWishlist.shortId, secondGiftId),
		);
		expect(ownRow.reservedCount).toBe(1);
		expect(ownRow.reserverNames).toEqual([]);
	});

	it('tells správci of every list about a reservation, never a recipient', async () => {
		const { firstWishlist, secondWishlist, firstGiftId } = await sharedPair();
		await assignManager(secondWishlist.id, OTHER_MANAGER_ID);
		await assignManager(firstWishlist.id, SIBLING_ID);
		await reserve(reserverActor, firstGiftId);
		const reservedTargets = notifiedUserIds(NOTIFICATION_TYPE.GIFT_RESERVED);
		expect(reservedTargets).toContain(OTHER_MANAGER_ID);
		expect(reservedTargets).toContain(MANAGER_ID);
		expect(reservedTargets.filter((userId) => userId === MANAGER_ID)).toHaveLength(1);
		expect(reservedTargets).not.toContain(SIBLING_ID);
		expect(reservedTargets).not.toContain(RECIPIENT_ID);
		expect(reservedTargets).not.toContain(RESERVER_ID);
		for (const [payload] of vi.mocked(dispatchNotification).mock.calls) {
			expect(payload).not.toHaveProperty('actorName');
		}
	});

	it('tells likers of every list once, excluding recipients', async () => {
		const { firstGiftId, secondGiftId } = await sharedPair();
		await executeOperation(likerActor, toggleGiftLikeOperation, { giftId: secondGiftId });
		await reserve(reserverActor, firstGiftId);
		expect(notifiedUserIds(NOTIFICATION_TYPE.LIKED_GIFT_RESERVED)).toEqual([LIKER_ID]);
	});
});

describe.skipIf(!DB_READY)('editing a shared gift under the strictest list (issue #737)', () => {
	const HOUR = 60 * 60 * 1000;

	/** List A is an occasion list shared an hour ago, its gift from before, so past grace. */
	async function strictFirstList() {
		const sharedAt = new Date(Date.now() - HOUR);
		return sharedPair({
			first: { sharedAt },
			second: { kind: WISHLIST_KIND.permanent },
			gift: {
				name: 'LEGO hrad',
				description: 'Velký',
				quantity: 2,
				createdAt: new Date(sharedAt.getTime() - HOUR),
			},
		});
	}

	it('refuses list B’s recipient renaming it or lowering its quantity', async () => {
		const { secondGiftId } = await strictFirstList();
		await expectRejection(
			executeOperation(siblingActor, updateGiftOperation, {
				id: secondGiftId,
				name: 'Jiný hrad',
			}),
			403,
			SERVER_ERROR.CANNOT_EDIT_AFTER_SHARING,
		);
		await expectRejection(
			executeOperation(siblingActor, updateGiftOperation, {
				id: secondGiftId,
				quantity: 1,
			}),
			400,
			SERVER_ERROR.QUANTITY_CANNOT_BE_LOWERED,
		);
		expect(await readGift(secondGiftId)).toMatchObject({ name: 'LEGO hrad', quantity: 2 });
	});

	it('turns a description addition from list B into a dated segment on every list', async () => {
		const { firstGiftId, secondGiftId } = await strictFirstList();
		await executeOperation(siblingActor, appendGiftDescriptionOperation, {
			giftId: secondGiftId,
			text: 'Bez figurek',
		});
		for (const giftId of [firstGiftId, secondGiftId]) {
			const row = await readGift(giftId);
			expect(row.description).toBe('Velký');
			expect(row.descriptionAppends.map((segment) => segment.text)).toEqual(['Bez figurek']);
		}
	});
});

describe.skipIf(!DB_READY)('new-gift digest for shared rows (issue #737)', () => {
	async function digestsFor(userId: string) {
		const rows = await getDb()
			.select({ payload: notification.payload })
			.from(notification)
			.where(eq(notification.userId, userId));
		return rows.flatMap((row) => {
			const digest = parseNewGiftDigestPayload(row.payload);
			return digest === null ? [] : [digest];
		});
	}

	it('tells followers of an active destination, not of a draft one', async () => {
		const sourceWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const activeDestination = await recipientWishlist({ userId: SIBLING_ID });
		const draftDestination = await recipientWishlist(
			{ name: 'Bratranec' },
			{ status: 'draft' },
		);
		const activeFollowerId = fixtureId('active-follower');
		const draftFollowerId = fixtureId('draft-follower');
		await getDb()
			.insert(user)
			.values([
				{ id: activeFollowerId, name: 'Active', email: `${activeFollowerId}@example.com` },
				{ id: draftFollowerId, name: 'Draft', email: `${draftFollowerId}@example.com` },
			]);
		await getDb()
			.insert(wishlistFollower)
			.values([
				{ wishlistId: activeDestination.id, userId: activeFollowerId },
				{ wishlistId: draftDestination.id, userId: draftFollowerId },
			]);
		const giftId = await createGiftFixture(sourceWishlist.id, { name: 'LEGO hrad' });

		await executeOperation(managerActor, shareGiftsOperation, {
			giftIds: [giftId],
			wishlistIds: [activeDestination.id, draftDestination.id],
		});

		const activeDigests = await digestsFor(activeFollowerId);
		expect(activeDigests).toHaveLength(1);
		expect(activeDigests[0]?.totalCount).toBe(1);
		expect(await digestsFor(draftFollowerId)).toEqual([]);
	});
});

describe.skipIf(!DB_READY)('lifecycle of a shared gift (issue #737)', () => {
	it('blocks removing it from any list while it is reserved anywhere', async () => {
		const { firstGiftId, secondGiftId } = await sharedPair();
		await reserve(reserverActor, firstGiftId);
		await expectRejection(
			executeOperation(managerActor, deleteGiftOperation, { giftId: secondGiftId }),
			400,
			SERVER_ERROR.CANNOT_DELETE_RESERVED_GIFT,
		);
		expect((await readGift(secondGiftId)).deletedAt).toBeNull();
	});

	it('lets a removed row leave and dissolves the group at one list', async () => {
		const { firstGiftId, secondGiftId } = await sharedPair();
		const thirdWishlist = await recipientWishlist({ name: 'Bratranec' });
		const added = await executeOperation(managerActor, shareGiftsOperation, {
			giftIds: [firstGiftId],
			wishlistIds: [thirdWishlist.id],
		});
		const thirdGiftId = added.createdIds[0]!;
		await executeOperation(managerActor, deleteGiftOperation, { giftId: thirdGiftId });
		expect(await linkGroupIdOf(firstGiftId)).not.toBeNull();
		expect(await linkGroupIdOf(secondGiftId)).toBe(await linkGroupIdOf(firstGiftId));
		await executeOperation(managerActor, deleteGiftOperation, { giftId: secondGiftId });
		expect(await linkGroupIdOf(firstGiftId)).toBeNull();
	});

	it('detaches the row of a deleted wishlist', async () => {
		const { firstGiftId, secondGiftId, secondWishlist } = await sharedPair({
			second: { status: 'draft' },
		});
		await executeOperation(managerActor, deleteWishlistOperation, {
			wishlistId: secondWishlist.id,
		});
		expect(await linkGroupIdOf(secondGiftId)).toBeNull();
		expect(await linkGroupIdOf(firstGiftId)).toBeNull();
	});

	it('keeps the other two lists grouped when one of three lists is deleted', async () => {
		const { firstWishlist, firstGiftId, secondGiftId, secondWishlist } = await sharedPair({
			second: { status: 'draft' },
		});
		const thirdWishlist = await recipientWishlist({ name: 'Bratranec' });
		const added = await executeOperation(managerActor, shareGiftsOperation, {
			giftIds: [firstGiftId],
			wishlistIds: [thirdWishlist.id],
		});
		const thirdGiftId = added.createdIds[0]!;
		await executeOperation(managerActor, deleteWishlistOperation, {
			wishlistId: secondWishlist.id,
		});
		expect(await linkGroupIdOf(secondGiftId)).toBeNull();
		const remainingGroupId = await linkGroupIdOf(firstGiftId);
		expect(remainingGroupId).not.toBeNull();
		expect(await linkGroupIdOf(thirdGiftId)).toBe(remainingGroupId);
		const firstRow = await readListGift(managerActor, firstWishlist.shortId, firstGiftId);
		expect(firstRow.sharedWith.map((member) => member.wishlistId)).toEqual([thirdWishlist.id]);
	});

	it('keeps an archived list read-only while the others accept reservations', async () => {
		const { secondWishlist, firstGiftId, secondGiftId } = await sharedPair({
			gift: { quantity: 2 },
		});
		await executeOperation(managerActor, archiveWishlistOperation, {
			wishlistId: secondWishlist.id,
		});
		await expectRejection(
			reserve(reserverActor, secondGiftId),
			400,
			SERVER_ERROR.CANNOT_RESERVE_ON_ARCHIVED,
		);
		await reserve(reserverActor, firstGiftId);
	});

	it('is removed from a recipient’s only list by deleting it there, never by unlinking', async () => {
		const { secondGiftId } = await sharedPair();
		await expectRejection(
			executeOperation(managerActor, unlinkGiftOperation, { giftId: secondGiftId }),
			400,
			SERVER_ERROR.SHARED_GIFT_CANNOT_UNLINK,
		);
	});
});

/** A gift shared between both children, also linked to a second list of the first child. */
async function linkedSharedGift(
	options: {
		gift?: Parameters<typeof createGiftFixture>[1];
		ownCopy?: Parameters<typeof recipientWishlist>[1];
	} = {},
) {
	const pair = await sharedPair({ gift: options.gift });
	const ownCopyWishlist = await recipientWishlist({ userId: RECIPIENT_ID }, options.ownCopy);
	const copy = await executeOperation(managerActor, bulkCopyGiftsOperation, {
		sourceWishlistId: pair.firstWishlist.id,
		destinationWishlistId: ownCopyWishlist.id,
		giftIds: [pair.firstGiftId],
		linkCopies: true,
	});
	return { ...pair, ownCopyWishlist, ownCopyGiftId: copy.createdIds[0]!, copy };
}

describe.skipIf(!DB_READY)('a gift both linked and shared (issue #754)', () => {
	it('keys every listed row of one recipient alike, listing each managed row once', async () => {
		const { firstWishlist, secondWishlist, secondGiftId, ownCopyWishlist } =
			await linkedSharedGift();
		const managerView = await readListGift(managerActor, secondWishlist.shortId, secondGiftId);
		const managerListedWishlistIds = managerView.sharedWith.map((member) => member.wishlistId);
		expect(managerListedWishlistIds).toHaveLength(2);
		expect(managerListedWishlistIds).toEqual(
			expect.arrayContaining([firstWishlist.id, ownCopyWishlist.id]),
		);
		const [firstMember, ownCopyMember] = managerView.sharedWith;
		expect(firstMember!.recipientKey).toBe(ownCopyMember!.recipientKey);
		const visitorView = await readListGift(null, secondWishlist.shortId, secondGiftId);
		expect(visitorView.sharedWith).toEqual([
			expect.objectContaining({ recipientKey: firstMember!.recipientKey, wishlistId: null }),
		]);
	});

	it('shares a linked copy with another recipient in its one group', async () => {
		const sourceWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const copyWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const siblingWishlist = await recipientWishlist({ userId: SIBLING_ID });
		const sourceGiftId = await createGiftFixture(sourceWishlist.id);
		const copy = await executeOperation(managerActor, bulkCopyGiftsOperation, {
			sourceWishlistId: sourceWishlist.id,
			destinationWishlistId: copyWishlist.id,
			giftIds: [sourceGiftId],
		});
		const shared = await executeOperation(managerActor, shareGiftsOperation, {
			giftIds: [sourceGiftId],
			wishlistIds: [siblingWishlist.id],
		});
		const groupId = await linkGroupIdOf(sourceGiftId);
		expect(groupId).not.toBeNull();
		expect(await linkGroupIdOf(copy.createdIds[0]!)).toBe(groupId);
		expect(await linkGroupIdOf(shared.createdIds[0]!)).toBe(groupId);
		const listed = await readListGift(managerActor, sourceWishlist.shortId, sourceGiftId);
		expect(listed.linkedCopies.map((linkedCopy) => linkedCopy.wishlistId)).toEqual([
			copyWishlist.id,
		]);
		expect(listed.sharedWith.map((member) => member.wishlistId)).toEqual([siblingWishlist.id]);
	});

	it('refuses sharing a linked copy to a správce who does not manage every list of its group', async () => {
		const sourceWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const copyWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const siblingWishlist = await recipientWishlist({ userId: SIBLING_ID });
		await assignManager(sourceWishlist.id, OTHER_MANAGER_ID);
		await assignManager(siblingWishlist.id, OTHER_MANAGER_ID);
		const sourceGiftId = await createGiftFixture(sourceWishlist.id);
		await executeOperation(managerActor, bulkCopyGiftsOperation, {
			sourceWishlistId: sourceWishlist.id,
			destinationWishlistId: copyWishlist.id,
			giftIds: [sourceGiftId],
		});
		await expectRejection(
			executeOperation(otherManagerActor, shareGiftsOperation, {
				giftIds: [sourceGiftId],
				wishlistIds: [siblingWishlist.id],
			}),
			403,
			SERVER_ERROR.GIFT_SHARE_NOT_MANAGER,
		);
		expect(
			await executeOperation(otherManagerActor, readGiftShareDestinationsOperation, {
				giftIds: [sourceGiftId],
			}),
		).toEqual([]);
	});

	it('link-copies a shared gift to another list of the same recipient into its group', async () => {
		const { firstGiftId, secondGiftId, secondWishlist, ownCopyWishlist, ownCopyGiftId, copy } =
			await linkedSharedGift();
		expect(copy.linkedIds).toEqual([ownCopyGiftId]);
		const groupId = await linkGroupIdOf(firstGiftId);
		expect(await linkGroupIdOf(secondGiftId)).toBe(groupId);
		expect(await linkGroupIdOf(ownCopyGiftId)).toBe(groupId);
		const listed = await readListGift(managerActor, ownCopyWishlist.shortId, ownCopyGiftId);
		expect(listed.linkedCopies.map((linkedCopy) => linkedCopy.giftId)).toEqual([firstGiftId]);
		expect(listed.sharedWith.map((member) => member.wishlistId)).toEqual([secondWishlist.id]);
	});

	it('copies a shared gift unlinked for a správce who does not manage every list, refusing only an explicit link', async () => {
		const { firstWishlist, firstGiftId, secondGiftId } = await sharedPair();
		const ownCopyWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		await assignManager(firstWishlist.id, OTHER_MANAGER_ID);
		await assignManager(ownCopyWishlist.id, OTHER_MANAGER_ID);
		const plainGiftId = await createGiftFixture(firstWishlist.id);
		const linkableFor = async (giftIds: string[]) =>
			(
				await executeOperation(otherManagerActor, readBulkCopyDestinationsOperation, {
					sourceWishlistId: firstWishlist.id,
					giftIds,
				})
			).find((row) => row.id === ownCopyWishlist.id)?.linkable;
		expect(await linkableFor([firstGiftId])).toBe(false);
		expect(await linkableFor([firstGiftId, plainGiftId])).toBe(true);
		const copyRequest = {
			sourceWishlistId: firstWishlist.id,
			destinationWishlistId: ownCopyWishlist.id,
			giftIds: [firstGiftId],
		};
		await expectRejection(
			executeOperation(otherManagerActor, bulkCopyGiftsOperation, {
				...copyRequest,
				linkCopies: true,
			}),
			403,
			SERVER_ERROR.BULK_COPY_LINK_NOT_MANAGER,
		);
		const unlinkedCopy = await executeOperation(
			otherManagerActor,
			bulkCopyGiftsOperation,
			copyRequest,
		);
		expect(unlinkedCopy.linkedIds).toEqual([]);
		expect(await linkGroupIdOf(unlinkedCopy.createdIds[0]!)).toBeNull();

		const mixedCopy = await executeOperation(otherManagerActor, bulkCopyGiftsOperation, {
			...copyRequest,
			giftIds: [firstGiftId, plainGiftId],
		});
		const [sharedCopyId, plainCopyId] = mixedCopy.createdIds;
		expect(mixedCopy.linkedIds).toEqual([plainCopyId]);
		expect(await linkGroupIdOf(sharedCopyId!)).toBeNull();
		expect(await linkGroupIdOf(plainCopyId!)).toBe(await linkGroupIdOf(plainGiftId));
		expect(await linkGroupIdOf(firstGiftId)).toBe(await linkGroupIdOf(secondGiftId));
	});

	it('link-copies a shared gift to another list of any of its recipients into its group', async () => {
		const { firstGiftId, secondWishlist, secondGiftId } = await sharedPair();
		const secondOwnWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const plainGiftId = await createGiftFixture(secondWishlist.id);
		const destinations = await executeOperation(
			managerActor,
			readBulkCopyDestinationsOperation,
			{ sourceWishlistId: secondWishlist.id, giftIds: [secondGiftId, plainGiftId] },
		);
		expect(destinations.find((row) => row.id === secondOwnWishlist.id)?.linkable).toBe(true);
		const copyRequest = {
			sourceWishlistId: secondWishlist.id,
			destinationWishlistId: secondOwnWishlist.id,
			giftIds: [secondGiftId, plainGiftId],
		};
		await expectRejection(
			executeOperation(managerActor, bulkCopyGiftsOperation, {
				...copyRequest,
				linkCopies: true,
			}),
			400,
			SERVER_ERROR.BULK_COPY_LINK_NOT_ALLOWED,
		);
		const copy = await executeOperation(managerActor, bulkCopyGiftsOperation, copyRequest);
		const [sharedCopyId, plainCopyId] = copy.createdIds;
		expect(copy.linkedIds).toEqual([sharedCopyId]);
		expect(await linkGroupIdOf(sharedCopyId!)).toBe(await linkGroupIdOf(firstGiftId));
		expect(await linkGroupIdOf(plainCopyId!)).toBeNull();
		expect(await linkGroupIdOf(plainGiftId)).toBeNull();
	});

	it('never puts a second row of a shared gift on a list that holds one', async () => {
		const { secondWishlist, secondGiftId, ownCopyWishlist } = await linkedSharedGift();
		const destinations = await executeOperation(
			managerActor,
			readBulkCopyDestinationsOperation,
			{ sourceWishlistId: secondWishlist.id, giftIds: [secondGiftId] },
		);
		expect(destinations.find((row) => row.id === ownCopyWishlist.id)?.linkable).toBe(false);
		const copyRequest = {
			sourceWishlistId: secondWishlist.id,
			destinationWishlistId: ownCopyWishlist.id,
			giftIds: [secondGiftId],
		};
		await expectRejection(
			executeOperation(managerActor, bulkCopyGiftsOperation, {
				...copyRequest,
				linkCopies: true,
			}),
			400,
			SERVER_ERROR.BULK_COPY_LINK_NOT_ALLOWED,
		);
		const copy = await executeOperation(managerActor, bulkCopyGiftsOperation, copyRequest);
		expect(copy.linkedIds).toEqual([]);
		expect(await linkGroupIdOf(copy.createdIds[0]!)).toBeNull();
	});

	it('shares one reservation pool and keeps it a surprise to every recipient on every row', async () => {
		const { secondGiftId, ownCopyWishlist, ownCopyGiftId } = await linkedSharedGift();
		await reserve(reserverActor, ownCopyGiftId);
		const thrown = await captureError(reserve(outsiderActor, secondGiftId));
		expect(thrown).toMatchObject({ status: 400 });
		expect(JSON.parse(errorMessage(thrown))).toMatchObject({
			code: SERVER_ERROR.NOT_ENOUGH_AVAILABLE,
		});
		await assignManager(ownCopyWishlist.id, SIBLING_ID);
		expect(
			carriesReservationState(
				await readListGift(siblingActor, ownCopyWishlist.shortId, ownCopyGiftId),
			),
		).toBe(false);
		await expectRejection(
			reserve(siblingActor, ownCopyGiftId),
			403,
			SERVER_ERROR.RECIPIENT_CANNOT_RESERVE_OWN_GIFTS,
		);
	});

	it('lets a správce unlink a row without its own reservation while another row is reserved', async () => {
		const { firstGiftId, secondGiftId, ownCopyGiftId } = await linkedSharedGift({
			gift: { quantity: 2 },
		});
		await reserve(reserverActor, secondGiftId);
		await executeOperation(managerActor, unlinkGiftOperation, { giftId: ownCopyGiftId });
		expect(await linkGroupIdOf(ownCopyGiftId)).toBeNull();
		expect(await linkGroupIdOf(firstGiftId)).not.toBeNull();
		expect(await linkGroupIdOf(secondGiftId)).toBe(await linkGroupIdOf(firstGiftId));
	});

	it('keeps a reserved row in the group, telling only správci it is reserved', async () => {
		const { ownCopyWishlist, ownCopyGiftId } = await linkedSharedGift({
			gift: { quantity: 2 },
		});
		await reserve(reserverActor, ownCopyGiftId);
		await expectRejection(
			executeOperation(managerActor, unlinkGiftOperation, { giftId: ownCopyGiftId }),
			400,
			SERVER_ERROR.SHARED_GIFT_UNLINK_RESERVED,
		);
		await expectRejection(
			executeOperation(recipientActor, unlinkGiftOperation, { giftId: ownCopyGiftId }),
			400,
			SERVER_ERROR.SHARED_GIFT_UNLINK_ASK_MANAGER,
		);
		await assignManager(ownCopyWishlist.id, SIBLING_ID);
		await expectRejection(
			executeOperation(siblingActor, unlinkGiftOperation, { giftId: ownCopyGiftId }),
			400,
			SERVER_ERROR.SHARED_GIFT_UNLINK_ASK_MANAGER,
		);
		expect(await linkGroupIdOf(ownCopyGiftId)).not.toBeNull();
	});

	it('tells a recipient to ask a správce on a shared list even with no reservation anywhere', async () => {
		const { ownCopyGiftId } = await linkedSharedGift();
		await expectRejection(
			executeOperation(recipientActor, unlinkGiftOperation, { giftId: ownCopyGiftId }),
			400,
			SERVER_ERROR.SHARED_GIFT_UNLINK_ASK_MANAGER,
		);
		expect(await linkGroupIdOf(ownCopyGiftId)).not.toBeNull();
	});

	it('tells a recipient to ask a správce even for an unreserved row on a draft list', async () => {
		const { ownCopyGiftId } = await linkedSharedGift({ ownCopy: { status: 'draft' } });
		await expectRejection(
			executeOperation(recipientActor, unlinkGiftOperation, { giftId: ownCopyGiftId }),
			400,
			SERVER_ERROR.SHARED_GIFT_UNLINK_ASK_MANAGER,
		);
		expect(await linkGroupIdOf(ownCopyGiftId)).not.toBeNull();
	});

	it('tells a recipient to ask a správce for a reserved row on a list reverted to draft', async () => {
		const { ownCopyWishlist, ownCopyGiftId } = await linkedSharedGift({
			gift: { quantity: 2 },
		});
		await reserve(reserverActor, ownCopyGiftId);
		await getDb()
			.update(wishlist)
			.set({ status: 'draft', sharedAt: null })
			.where(eq(wishlist.id, ownCopyWishlist.id));
		await expectRejection(
			executeOperation(recipientActor, unlinkGiftOperation, { giftId: ownCopyGiftId }),
			400,
			SERVER_ERROR.SHARED_GIFT_UNLINK_ASK_MANAGER,
		);
	});

	it('never unlinks a recipient’s last row, even when another recipient has several', async () => {
		const { secondGiftId } = await linkedSharedGift();
		await expectRejection(
			executeOperation(managerActor, unlinkGiftOperation, { giftId: secondGiftId }),
			400,
			SERVER_ERROR.SHARED_GIFT_CANNOT_UNLINK,
		);
	});

	it('takes a deleted draft list’s row out of the group, keeping the others grouped', async () => {
		const { firstGiftId, secondGiftId, ownCopyWishlist, ownCopyGiftId } =
			await linkedSharedGift({ ownCopy: { status: 'draft' } });
		await executeOperation(managerActor, deleteWishlistOperation, {
			wishlistId: ownCopyWishlist.id,
		});
		expect(await linkGroupIdOf(ownCopyGiftId)).toBeNull();
		expect(await linkGroupIdOf(firstGiftId)).not.toBeNull();
		expect(await linkGroupIdOf(secondGiftId)).toBe(await linkGroupIdOf(firstGiftId));
	});

	it('moves an unreserved shared gift to another list of its recipient, keeping the group whole', async () => {
		const { firstWishlist, firstGiftId, secondWishlist, secondGiftId } = await sharedPair();
		await getDb()
			.update(wishlist)
			.set({ kind: 'permanent', occasion: 'permanent' })
			.where(eq(wishlist.id, firstWishlist.id));
		const ownListWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const move = await executeOperation(managerActor, bulkCopyGiftsOperation, {
			sourceWishlistId: firstWishlist.id,
			destinationWishlistId: ownListWishlist.id,
			giftIds: [firstGiftId],
			removeUnreservedSources: true,
		});
		const movedGiftId = move.createdIds[0]!;
		expect(move.removedSourceIds).toEqual([firstGiftId]);
		expect(move.linkedIds).toEqual([movedGiftId]);
		expect((await readGift(firstGiftId)).deletedAt).not.toBeNull();
		expect(await linkGroupIdOf(firstGiftId)).toBeNull();
		const groupId = await linkGroupIdOf(secondGiftId);
		expect(groupId).not.toBeNull();
		expect(await linkGroupIdOf(movedGiftId)).toBe(groupId);
		const secondRow = await readListGift(managerActor, secondWishlist.shortId, secondGiftId);
		expect(secondRow.sharedWith.map((member) => member.giftId)).toEqual([movedGiftId]);
		expect(secondRow.linkedCopies).toEqual([]);
		const movedRow = await readListGift(managerActor, ownListWishlist.shortId, movedGiftId);
		expect(movedRow.sharedWith.map((member) => member.giftId)).toEqual([secondGiftId]);
		expect(movedRow.linkedCopies).toEqual([]);
	});

	it('links a copy to a list of a written-name recipient of the gift and refuses sharing to another', async () => {
		const accountWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
		const grandmotherWishlist = await recipientWishlist({ name: 'Babička' });
		const secondGrandmotherWishlist = await recipientWishlist({ name: ' Babička ' });
		const thirdGrandmotherWishlist = await recipientWishlist({ name: 'Babička' });
		const giftId = await createGiftFixture(accountWishlist.id);
		const shared = await executeOperation(managerActor, shareGiftsOperation, {
			giftIds: [giftId],
			wishlistIds: [grandmotherWishlist.id],
		});
		const copy = await executeOperation(managerActor, bulkCopyGiftsOperation, {
			sourceWishlistId: accountWishlist.id,
			destinationWishlistId: secondGrandmotherWishlist.id,
			giftIds: [giftId],
		});
		expect(copy.linkedIds).toEqual(copy.createdIds);
		const groupId = await linkGroupIdOf(giftId);
		expect(await linkGroupIdOf(shared.createdIds[0]!)).toBe(groupId);
		expect(await linkGroupIdOf(copy.createdIds[0]!)).toBe(groupId);
		await expectRejection(
			executeOperation(managerActor, shareGiftsOperation, {
				giftIds: [giftId],
				wishlistIds: [thirdGrandmotherWishlist.id],
			}),
			400,
			SERVER_ERROR.GIFT_SHARE_SAME_RECIPIENT,
		);
		const shareDestinations = await executeOperation(
			managerActor,
			readGiftShareDestinationsOperation,
			{ giftIds: [giftId] },
		);
		expect(shareDestinations.map((destination) => destination.id)).not.toContain(
			thirdGrandmotherWishlist.id,
		);
	});

	it('counts a liker of any row once across the group', async () => {
		const { firstWishlist, firstGiftId, ownCopyGiftId } = await linkedSharedGift();
		await executeOperation(likerActor, toggleGiftLikeOperation, { giftId: ownCopyGiftId });
		const unliked = await executeOperation(likerActor, toggleGiftLikeOperation, {
			giftId: firstGiftId,
		});
		expect(unliked).toEqual({ liked: false, likeCount: 0 });
		await executeOperation(likerActor, toggleGiftLikeOperation, { giftId: ownCopyGiftId });
		const firstRow = asVisitorGift(
			await readListGift(managerActor, firstWishlist.shortId, firstGiftId),
		);
		expect(firstRow.likeCount).toBe(1);
	});
});

async function storedLinkGroupKind(giftId: string) {
	const [group] = await getDb()
		.select({ kind: giftLinkGroup.kind })
		.from(giftLinkGroup)
		.where(eq(giftLinkGroup.id, (await linkGroupIdOf(giftId))!));
	return group?.kind;
}

describe.skipIf(!DB_READY)(
	'a group behaves by its recipients, not its stored kind (issue #754)',
	() => {
		it('treats linked copies shared later as a shared gift on every row', async () => {
			const sourceWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
			const copyWishlist = await recipientWishlist({ userId: RECIPIENT_ID });
			const siblingWishlist = await recipientWishlist({ userId: SIBLING_ID });
			const sourceGiftId = await createGiftFixture(sourceWishlist.id, { quantity: 2 });
			const copy = await executeOperation(managerActor, bulkCopyGiftsOperation, {
				sourceWishlistId: sourceWishlist.id,
				destinationWishlistId: copyWishlist.id,
				giftIds: [sourceGiftId],
			});
			const copyGiftId = copy.createdIds[0]!;
			const shared = await executeOperation(managerActor, shareGiftsOperation, {
				giftIds: [sourceGiftId],
				wishlistIds: [siblingWishlist.id],
			});
			const siblingGiftId = shared.createdIds[0]!;
			expect(await storedLinkGroupKind(sourceGiftId)).toBe(GIFT_LINK_GROUP_KIND.linkedCopies);

			await expectRejection(
				reserve(siblingActor, copyGiftId),
				403,
				SERVER_ERROR.RECIPIENT_CANNOT_RESERVE_OWN_GIFTS,
			);
			await expectRejection(
				executeOperation(siblingActor, toggleGiftLikeOperation, { giftId: copyGiftId }),
				403,
				SERVER_ERROR.RECIPIENT_CANNOT_LIKE_OWN_GIFTS,
			);
			await expectRejection(
				reserve(recipientActor, siblingGiftId),
				403,
				SERVER_ERROR.RECIPIENT_CANNOT_RESERVE_OWN_GIFTS,
			);
			await reserve(reserverActor, sourceGiftId);
			await assignManager(copyWishlist.id, SIBLING_ID);
			expect(
				carriesReservationState(
					await readListGift(siblingActor, copyWishlist.shortId, copyGiftId),
				),
			).toBe(false);
			await expectRejection(
				executeOperation(recipientActor, unlinkGiftOperation, { giftId: copyGiftId }),
				400,
				SERVER_ERROR.SHARED_GIFT_UNLINK_ASK_MANAGER,
			);
			await expectRejection(
				executeOperation(managerActor, unlinkGiftOperation, { giftId: siblingGiftId }),
				400,
				SERVER_ERROR.SHARED_GIFT_CANNOT_UNLINK,
			);
		});

		it('treats a shared gift left with one recipient as linked copies', async () => {
			const { firstWishlist, firstGiftId, secondGiftId, ownCopyWishlist, ownCopyGiftId } =
				await linkedSharedGift({ gift: { quantity: 2 } });
			await assignManager(firstWishlist.id, SIBLING_ID);
			await executeOperation(managerActor, deleteGiftOperation, { giftId: secondGiftId });
			expect(await storedLinkGroupKind(firstGiftId)).toBe(
				GIFT_LINK_GROUP_KIND.sharedAcrossRecipients,
			);

			await reserve(reserverActor, ownCopyGiftId);
			const siblingView = asVisitorGift(
				await readListGift(siblingActor, firstWishlist.shortId, firstGiftId),
			);
			expect(siblingView.reservedCount).toBe(1);
			expect(siblingView.sharedWith).toEqual([]);
			expect(siblingView.linkedCopies.map((linkedCopy) => linkedCopy.wishlistId)).toEqual([
				ownCopyWishlist.id,
			]);
			await reserve(siblingActor, firstGiftId);

			await executeOperation(recipientActor, unlinkGiftOperation, { giftId: ownCopyGiftId });
			expect(await linkGroupIdOf(ownCopyGiftId)).toBeNull();
			const [keptReservation] = await getDb()
				.select({ deletedAt: reservation.deletedAt })
				.from(reservation)
				.where(eq(reservation.giftId, ownCopyGiftId));
			expect(keptReservation?.deletedAt).toBeNull();
		});
	},
);

describe.skipIf(!DB_READY)(
	'a shared gift’s reservation state on other surfaces (issue #737)',
	() => {
		const longAgo = () => new Date(Date.now() - 24 * 60 * 60 * 1000);

		async function moderatedCounts(userId: string, wishlistId: string) {
			const overview = await getHomeOverview(userId);
			const item = overview.moderated.items.find((listed) => listed.id === wishlistId);
			return item === undefined ? undefined : [item.totalGifts, item.reservedGifts];
		}

		async function followedAvailableGifts(userId: string, wishlistId: string) {
			const overview = await getHomeOverview(userId);
			return overview.followed.items.find((listed) => listed.id === wishlistId)
				?.availableGifts;
		}

		async function follow(wishlistId: string, userId: string) {
			await getDb().insert(wishlistFollower).values({ wishlistId, userId });
		}

		it('counts a reservation on any row of the group in správce progress and follower availability', async () => {
			const { firstWishlist, secondGiftId } = await sharedPair();
			await follow(firstWishlist.id, LIKER_ID);
			await reserve(reserverActor, secondGiftId);
			expect(await moderatedCounts(MANAGER_ID, firstWishlist.id)).toEqual([1, 1]);
			expect(await followedAvailableGifts(LIKER_ID, firstWishlist.id)).toBe(0);
		});

		it('keeps the shared gift out of a recipient’s správce progress', async () => {
			const { firstWishlist, firstGiftId } = await sharedPair();
			await assignManager(firstWishlist.id, SIBLING_ID);
			const ordinaryGiftId = await createGiftFixture(firstWishlist.id);
			await reserve(reserverActor, firstGiftId);
			await reserve(reserverActor, ordinaryGiftId);
			expect(await moderatedCounts(SIBLING_ID, firstWishlist.id)).toEqual([2, 1]);
			expect(await moderatedCounts(MANAGER_ID, firstWishlist.id)).toEqual([2, 2]);
		});

		it('keeps the shared gift available to a recipient following another of its lists', async () => {
			const { firstWishlist, firstGiftId } = await sharedPair();
			await follow(firstWishlist.id, SIBLING_ID);
			await reserve(reserverActor, firstGiftId);
			expect(await followedAvailableGifts(SIBLING_ID, firstWishlist.id)).toBe(1);
		});

		it('leaves the shared gift out of a recipient’s release ledger and refuses their release', async () => {
			const { firstWishlist, firstGiftId } = await sharedPair({ gift: { quantity: 2 } });
			await assignManager(firstWishlist.id, SIBLING_ID);
			const ordinaryGiftId = await createGiftFixture(firstWishlist.id);
			await reserve(reserverActor, firstGiftId);
			await reserve(reserverActor, ordinaryGiftId);
			const [guestReservation] = await getDb()
				.insert(reservation)
				.values({ giftId: firstGiftId, userId: null, anonymousName: 'Host' })
				.returning({ id: reservation.id });

			const siblingLedger = await executeOperation(
				siblingActor,
				readReservationLedgerOperation,
				{
					wishlistShortId: firstWishlist.shortId,
				},
			);
			expect(Object.keys(siblingLedger.reservationsByGiftId)).toEqual([ordinaryGiftId]);
			const managerLedger = await executeOperation(
				managerActor,
				readReservationLedgerOperation,
				{
					wishlistShortId: firstWishlist.shortId,
				},
			);
			expect(managerLedger.reservationsByGiftId[firstGiftId]).toHaveLength(2);

			await expectRejection(
				executeOperation(siblingActor, unreserveGiftOperation, {
					reservationId: guestReservation!.id,
				}),
				404,
				SERVER_ERROR.RESERVATION_NOT_FOUND,
			);
			const [stillActive] = await getDb()
				.select({ deletedAt: reservation.deletedAt })
				.from(reservation)
				.where(eq(reservation.id, guestReservation!.id));
			expect(stillActive?.deletedAt).toBeNull();
		});

		it('lets a recipient managing another list revert it as if the shared gift were unreserved', async () => {
			const { firstWishlist, firstGiftId } = await sharedPair();
			await assignManager(firstWishlist.id, SIBLING_ID);
			const { reservationId } = await reserve(reserverActor, firstGiftId);
			const siblingView = await executeOperation(siblingActor, readWishlistOperation, {
				wishlistShortId: firstWishlist.shortId,
			});
			expect(siblingView.revertCapability).toBe(REVERT_CAPABILITY.clean);
			const managerView = await executeOperation(managerActor, readWishlistOperation, {
				wishlistShortId: firstWishlist.shortId,
			});
			expect(managerView.revertCapability).toBe(REVERT_CAPABILITY.reservedBlocked);

			await executeOperation(siblingActor, revertWishlistToDraftOperation, {
				wishlistId: firstWishlist.id,
			});
			// The reservation the recipient cannot see stays: it reserves the gift for every list.
			const [kept] = await getDb()
				.select({ deletedAt: reservation.deletedAt })
				.from(reservation)
				.where(eq(reservation.id, reservationId));
			expect(kept?.deletedAt).toBeNull();
			expect(notifiedUserIds(NOTIFICATION_TYPE.RESERVATION_CANCELLED)).toEqual([]);
		});

		it('refuses a recipient managing another list its removal past grace, reserved or not', async () => {
			const reserved = await sharedPair({ first: { sharedAt: longAgo() } });
			const unreserved = await sharedPair({ first: { sharedAt: longAgo() } });
			for (const pair of [reserved, unreserved]) {
				await getDb()
					.update(gift)
					.set({ createdAt: new Date(longAgo().getTime() - 60_000) })
					.where(eq(gift.id, pair.firstGiftId));
				await assignManager(pair.firstWishlist.id, SIBLING_ID);
			}
			await reserve(reserverActor, reserved.firstGiftId);
			for (const pair of [reserved, unreserved]) {
				await expectRejection(
					executeOperation(siblingActor, deleteGiftOperation, {
						giftId: pair.firstGiftId,
					}),
					403,
					SERVER_ERROR.CANNOT_DELETE_AFTER_SHARING,
				);
			}
		});

		it('keeps a shared gift a recipient moves out of a permanent list they manage, reserved or not', async () => {
			const { firstWishlist, firstGiftId, secondWishlist } = await sharedPair({
				first: { sharedAt: longAgo() },
				second: { sharedAt: longAgo() },
			});
			await getDb()
				.update(wishlist)
				.set({ kind: 'permanent', occasion: 'permanent' })
				.where(eq(wishlist.id, firstWishlist.id));
			const reservedGiftId = await createGiftFixture(firstWishlist.id);
			await executeOperation(managerActor, shareGiftsOperation, {
				giftIds: [reservedGiftId],
				wishlistIds: [secondWishlist.id],
			});
			await getDb()
				.update(gift)
				.set({ createdAt: longAgo() })
				.where(eq(gift.linkGroupId, (await linkGroupIdOf(firstGiftId))!));
			const ordinaryGiftId = await createGiftFixture(firstWishlist.id);
			await reserve(reserverActor, reservedGiftId);
			await assignManager(firstWishlist.id, SIBLING_ID);
			const destinationWishlist = await recipientWishlist({ name: 'Někdo jiný' });
			await assignManager(destinationWishlist.id, SIBLING_ID);

			const move = await executeOperation(siblingActor, bulkCopyGiftsOperation, {
				sourceWishlistId: firstWishlist.id,
				destinationWishlistId: destinationWishlist.id,
				giftIds: [firstGiftId, reservedGiftId, ordinaryGiftId],
				removeUnreservedSources: true,
			});
			expect(move.removedSourceIds).toEqual([ordinaryGiftId]);
			expect((await readGift(firstGiftId)).deletedAt).toBeNull();
			expect((await readGift(reservedGiftId)).deletedAt).toBeNull();
		});

		it('applies the grace of every list to a recipient removing it from their own list', async () => {
			const { firstGiftId, secondGiftId } = await sharedPair({
				second: { sharedAt: longAgo() },
			});
			await getDb()
				.update(gift)
				.set({ createdAt: longAgo() })
				.where(eq(gift.id, secondGiftId));
			await reserve(reserverActor, secondGiftId);
			await expectRejection(
				executeOperation(recipientActor, deleteGiftOperation, { giftId: firstGiftId }),
				403,
				SERVER_ERROR.CANNOT_DELETE_AFTER_SHARING,
			);
		});
	},
);
