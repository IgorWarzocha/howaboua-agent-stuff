import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export type FeedRoute =
	| { readonly kind: "home" }
	| { readonly kind: "notifications" }
	| { readonly kind: "explore" }
	| { readonly kind: "bookmarks" }
	| { readonly kind: "post"; readonly postId: string }
	| { readonly kind: "profile"; readonly actorId: string }
	| { readonly kind: "tag"; readonly tag: string }
	| { readonly kind: "settings" };

const HOME_ROUTE: FeedRoute = { kind: "home" };
export const SETTINGS_ROUTE: FeedRoute = { kind: "settings" };

const safeDecode = (segment: string): string | undefined => {
	try {
		const decoded = decodeURIComponent(segment);
		return decoded.length > 0 && decoded !== "." && decoded !== ".."
			? decoded
			: undefined;
	} catch {
		return undefined;
	}
};

const safeEncode = (value: string): string => encodeURIComponent(value);

export const feedRoute: RouteShape<FeedRoute> = {
	parse(segments) {
		if (segments.length === 0) return { value: HOME_ROUTE, inner: [] };
		const [head, second, ...rest] = segments;
		switch (head) {
			case "~home":
				return { value: HOME_ROUTE, inner: segments.slice(1) };
			case "~notifications":
				return { value: { kind: "notifications" }, inner: segments.slice(1) };
			case "~explore":
				return { value: { kind: "explore" }, inner: segments.slice(1) };
			case "~bookmarks":
				return { value: { kind: "bookmarks" }, inner: segments.slice(1) };
			case "~settings":
				return { value: SETTINGS_ROUTE, inner: segments.slice(1) };
			case "~post": {
				const postId = second ? safeDecode(second) : undefined;
				return postId
					? { value: { kind: "post", postId }, inner: rest }
					: undefined;
			}
			case "~profile": {
				const actorId = second ? safeDecode(second) : undefined;
				return actorId
					? { value: { kind: "profile", actorId }, inner: rest }
					: undefined;
			}
			case "~tag": {
				const tag = second ? safeDecode(second) : undefined;
				return tag ? { value: { kind: "tag", tag }, inner: rest } : undefined;
			}
			default:
				return undefined;
		}
	},
	format(value) {
		switch (value.kind) {
			case "home":
				return ["~home"];
			case "notifications":
				return ["~notifications"];
			case "explore":
				return ["~explore"];
			case "bookmarks":
				return ["~bookmarks"];
			case "settings":
				return ["~settings"];
			case "post":
				return ["~post", safeEncode(value.postId)];
			case "profile":
				return ["~profile", safeEncode(value.actorId)];
			case "tag":
				return ["~tag", safeEncode(value.tag)];
		}
	},
};
