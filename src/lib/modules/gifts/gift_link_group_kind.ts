/**
 * What a link group was created as, stored for information only: behaviour derives from the
 * recipients of the group's wishlists (issue #754). Linked copies began as one recipient's copies
 * of a gift (issue #742), a shared gift as one gift on wishlists of different recipients (#737).
 */
export const GIFT_LINK_GROUP_KIND = {
	linkedCopies: 'linked_copies',
	sharedAcrossRecipients: 'shared_across_recipients',
} as const;

export type GiftLinkGroupKind = (typeof GIFT_LINK_GROUP_KIND)[keyof typeof GIFT_LINK_GROUP_KIND];
