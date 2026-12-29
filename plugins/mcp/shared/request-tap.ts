// The transport under Pi's client, watched for what the client keeps to itself.
import type {
	JsonRpcMessage,
	McpTransport,
	McpTransportSendOptions,
} from "@earendil-works/pi-mcp";
import { isObject } from "./protocol.ts";

/** Stands in for `input_required`, which Pi's client would answer itself. */
export const HANDED_OVER = "input_handed_over";

/**
 * Pi's client gives no request ids out, but notifications of a stream name it by that id. It also answers a
 * server's questions while the call is open: a call the host carries on itself gets them as its result.
 */
export class RequestTap implements McpTransport {
	readonly inner: McpTransport;
	readonly #handedOver = new Set<string>();
	lastRequestId: string | number | undefined;
	#started: Promise<void> | undefined;

	constructor(inner: McpTransport) {
		this.inner = inner;
	}
	get sendsHeaders(): boolean {
		return this.inner.sendsHeaders === true;
	}
	start(): Promise<void> {
		return (this.#started ??= this.inner.start());
	}
	send(message: JsonRpcMessage, options?: McpTransportSendOptions) {
		if ("method" in message && "id" in message) this.lastRequestId = message.id;
		return this.inner.send(message, options);
	}
	close() {
		return this.inner.close();
	}
	/** Leaves the questions of the last request sent to the host. */
	handOver(): void {
		this.#handedOver.add(String(this.lastRequestId));
	}
	onMessage(listener: Parameters<McpTransport["onMessage"]>[0]) {
		return this.inner.onMessage((message) => {
			const answered =
				"id" in message &&
				!("method" in message) &&
				this.#handedOver.delete(String(message.id));
			listener(
				answered &&
					"result" in message &&
					isObject(message.result) &&
					message.result["resultType"] === "input_required"
					? {
							...message,
							result: { ...message.result, resultType: HANDED_OVER },
						}
					: message,
			);
		});
	}
	onError(listener: Parameters<McpTransport["onError"]>[0]) {
		return this.inner.onError(listener);
	}
	onClose(listener: Parameters<McpTransport["onClose"]>[0]) {
		return this.inner.onClose(listener);
	}
	setProtocolVersion(version: string) {
		this.inner.setProtocolVersion?.(version);
	}
}
