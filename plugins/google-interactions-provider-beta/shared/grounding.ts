export type Link = { url: string; label: string };
type GroundingLinks = { sources: Link[]; suggestions: Link[] };

export type PublishGroundingLinks = (links: GroundingLinks) => void;

export const emptyLinks = (): GroundingLinks => ({
	sources: [],
	suggestions: [],
});
export const sourceLimit = 9;
export const suggestionLimit = 5;

export function collectGroundingLinks() {
	const links = emptyLinks();
	return {
		links,
		addCitations(value: unknown) {
			if (!Array.isArray(value)) return;
			for (const annotation of value) {
				const fields = object(annotation);
				if (fields?.["type"] !== "url_citation") continue;
				const url = webUrl(fields["url"]);
				if (!url) continue;
				const label = cleanLabel(fields["title"]) || url.hostname;
				appendLink(links.sources, { url: url.href, label }, sourceLimit + 1);
			}
		},
		addSuggestions(value: unknown) {
			if (!Array.isArray(value)) return;
			for (const result of value) {
				const html = object(result)?.["search_suggestions"];
				if (typeof html !== "string") continue;
				// Google's suggestion carousel emits linked chips. Only render their text and
				// direct Google Search destinations; never inject the returned HTML.
				for (const anchor of html.matchAll(
					/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>(.*?)<\/a>/gis,
				)) {
					const url = webUrl(decodeEntities(anchor[2] ?? ""));
					if (
						url?.origin !== "https://www.google.com" ||
						url.pathname !== "/search"
					)
						continue;
					const label = cleanLabel(
						decodeEntities((anchor[3] ?? "").replace(/<[^>]*>/g, "")),
					);
					if (label)
						appendLink(
							links.suggestions,
							{ url: url.href, label },
							suggestionLimit,
						);
				}
			}
		},
	};
}

export function appendLink(links: Link[], link: Link, limit: number) {
	if (links.length < limit && !links.some(({ url }) => url === link.url))
		links.push(link);
}

function object(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function webUrl(value: unknown) {
	if (
		typeof value !== "string" ||
		value.length > 4096 ||
		/[\p{Cc}\p{Cf}]/u.test(value)
	)
		return;
	const url = URL.parse(value);
	if (
		url &&
		(url.protocol === "https:" || url.protocol === "http:") &&
		!url.username &&
		!url.password
	)
		return url;
}

function cleanLabel(value: unknown) {
	return typeof value === "string"
		? value
				.replace(/[\p{Cc}\p{Cf}]+/gu, " ")
				.replace(/\s+/g, " ")
				.trim()
				.slice(0, 120)
		: "";
}

function decodeEntities(text: string) {
	return text.replace(/&(?:amp|quot|apos|lt|gt|#39);/g, (entity) => {
		switch (entity) {
			case "&amp;":
				return "&";
			case "&quot;":
				return '"';
			case "&apos;":
			case "&#39;":
				return "'";
			case "&lt;":
				return "<";
			case "&gt;":
				return ">";
			default:
				return entity;
		}
	});
}
