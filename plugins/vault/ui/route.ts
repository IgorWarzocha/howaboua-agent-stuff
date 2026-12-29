import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export type VaultRoute =
	| { readonly kind: "graph" }
	| { readonly kind: "note"; readonly noteId: string }
	| { readonly kind: "settings" };

const GRAPH_ROUTE: VaultRoute = { kind: "graph" };
export const SETTINGS_ROUTE: VaultRoute = { kind: "settings" };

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

export const vaultRoute: RouteShape<VaultRoute> = {
	parse(segments) {
		if (segments.length === 0) return { value: GRAPH_ROUTE, inner: [] };
		const [head, second, ...rest] = segments;
		switch (head) {
			case "~graph":
				return { value: GRAPH_ROUTE, inner: segments.slice(1) };
			case "~settings":
				return { value: SETTINGS_ROUTE, inner: segments.slice(1) };
			case "~note": {
				const noteId = second ? safeDecode(second) : undefined;
				return noteId
					? { value: { kind: "note", noteId }, inner: rest }
					: undefined;
			}
			default:
				return undefined;
		}
	},
	format(value) {
		switch (value.kind) {
			case "graph":
				return ["~graph"];
			case "settings":
				return ["~settings"];
			case "note":
				return ["~note", safeEncode(value.noteId)];
		}
	},
};
