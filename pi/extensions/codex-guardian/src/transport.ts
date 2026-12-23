import { HttpsProxyAgent } from "https-proxy-agent";
import { getProxyForUrl } from "proxy-from-env";
import WebSocket from "ws";

const MAX_RESPONSE_BYTES = 1024 * 1024;

/** One validated request. Only a failed upgrade can fall back; never replay a sent review. */
export async function sendReview(
	request: Request,
	body: string,
): Promise<Response> {
	const { signal } = request;
	signal.throwIfAborted();
	const url = new URL(request.url);
	const proxy = getProxyForUrl(request.url);
	const agent = proxy ? new HttpsProxyAgent(proxy, { signal }) : undefined;
	url.protocol = "wss:";
	const headers = new Headers(request.headers);
	for (const name of [
		"accept",
		"content-type",
		"content-length",
		"content-encoding",
	])
		headers.delete(name);
	headers.set("OpenAI-Beta", "responses_websockets=2026-02-06");
	headers.set("x-responsesapi-include-timing-metrics", "true");
	const socket = new WebSocket(url, {
		headers: Object.fromEntries(headers),
		agent,
		followRedirects: false,
		handshakeTimeout: 5000,
		maxPayload: MAX_RESPONSE_BYTES,
	});
	const result = Promise.withResolvers<Response | undefined>();
	let sent = false;
	let bytes = 0;
	const events: string[] = [];
	const abort = () => result.reject(signal.reason);
	signal.addEventListener("abort", abort, { once: true });
	socket.once("unexpected-response", (_request, response) => {
		const status = response.statusCode ?? 502;
		response.destroy();
		if (status === 426 || status >= 500) result.resolve(undefined);
		else result.resolve(new Response(null, { status }));
	});
	const disconnected = () => {
		if (sent)
			result.reject(new Error("Guardian disconnected before completion"));
		else result.resolve(undefined);
	};
	socket.on("error", disconnected);
	socket.once("close", disconnected);
	socket.once("open", () => {
		if (signal.aborted) return;
		sent = true;
		try {
			socket.send(
				JSON.stringify({ type: "response.create", ...JSON.parse(body) }),
			);
		} catch (error) {
			result.reject(error);
		}
	});
	// Feed Pi's Responses decoder the same events on either transport. Bound the
	// entire reply and require a terminal event before exposing any verdict.
	socket.on("message", (data, binary) => {
		try {
			if (
				!sent ||
				binary ||
				!Buffer.isBuffer(data) ||
				(bytes += data.length) > MAX_RESPONSE_BYTES
			)
				throw new Error("Invalid Guardian frame");
			const event = JSON.parse(data.toString("utf8"));
			if (typeof event?.type !== "string")
				throw new Error("Invalid Guardian event");
			events.push("data: " + JSON.stringify(event) + "\n\n");
			if (
				[
					"response.completed",
					"response.done",
					"response.failed",
					"response.incomplete",
					"error",
				].includes(event.type)
			)
				result.resolve(
					new Response(events.join(""), {
						headers: { "content-type": "text/event-stream" },
					}),
				);
		} catch (error) {
			result.reject(error);
		}
	});
	let response;
	try {
		response = await result.promise;
	} finally {
		signal.removeEventListener("abort", abort);
		socket.terminate();
		agent?.destroy();
	}
	signal.throwIfAborted();
	return response ?? fetch(request);
}
