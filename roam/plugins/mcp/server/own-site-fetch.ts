import type { Fetch } from "./link-source.ts";

const MAX_REDIRECTS = 5;

/**
 * Follows redirects only within the server's own site. A plain fetch would send a header with a key along to wherever
 * the server points.
 */
export const ownSiteFetch =
	(fetch: Fetch): Fetch =>
	async (input, init) => {
		let url = new URL(input instanceof Request ? input.url : input);
		let request = init;
		for (let count = 0; ; count++) {
			const response = await fetch(url, { ...request, redirect: "manual" });
			const location = response.headers.get("location");
			if (response.status < 300 || response.status > 399 || !location)
				return response;
			await response.body?.cancel();
			const next = new URL(location, url);
			if (next.origin !== url.origin)
				throw new Error(`The server redirects to another site, ${next.origin}`);
			if (count === MAX_REDIRECTS) throw new Error("Too many redirects");
			// As every client does: only 307 and 308 keep a request with a body as it is.
			if (response.status < 307 && request?.method === "POST") {
				const { body: _body, ...rest } = request;
				request = { ...rest, method: "GET" };
			}
			url = next;
		}
	};

export const hasValues = (values: object) => Object.keys(values).length > 0;
