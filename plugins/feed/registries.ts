// Shared optional cross-plugin registry tokens for `howaboua.feed`.
// Actor/bridge/face/card registries live in `shared/` (Layer 1, zero hard deps).

export {
	type ExternalActor,
	type ExternalPublishInput,
	FeedActorFace,
	type FeedActorFaceProps,
	type FeedActorFaceProvider,
	type FeedActorProvider,
	FeedActors,
	FeedBridge,
	type FeedBridgeService,
	type FeedCardAttachment,
	type FeedDigest,
	type FeedDigestPost,
	type FeedLinkAttachment,
	type FeedMediaRef,
	type FeedPollSpec,
	type FeedWakeEvent,
	type FeedWakeOutcome,
	type GuestFeedCall,
} from "./shared/roam-feed-actors/actors.ts";

export {
	CardRenderer,
	type CardRendererProps,
	type CardRendererService,
	CardValidator,
	type CardValidatorService,
} from "./shared/roam-cards/cards.ts";
