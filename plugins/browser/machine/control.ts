import { pageInfo } from "../shared/cdp/pages.ts";
import type { CdpChannel } from "../shared/cdp/transport.ts";
import { asRecord, asString } from "../shared/cdp/types.ts";
import type { BrowserMachine } from "./machine.ts";

export type CdpTarget = {
	readonly id: string;
	readonly title: string;
	readonly url: string;
	readonly type: string;
	readonly openerId?: string;
	readonly webSocketDebuggerUrl?: string;
};

export type ConnectOptions = {
	/** Left out: the browser itself. */
	target?: CdpTarget | undefined;
	/** Whose commands may run beside whose. Browsers with a port don't care. */
	role: "agent" | "viewer" | "watcher";
	receive(text: string): void;
	closed(): void;
};

/** How we reach a running browser. */
export interface BrowserControl {
	/** Whether tabs keep sending pictures while nobody has them on screen. */
	readonly liveView: boolean;
	targets(signal: AbortSignal): Promise<CdpTarget[]>;
	close(id: string, signal: AbortSignal): Promise<void>;
	connect(options: ConnectOptions, signal: AbortSignal): Promise<CdpChannel>;
}

export function pageTarget(value: unknown, idKey: "id" | "targetId") {
	const record = asRecord(value, "CDP target");
	if (record["type"] !== "page") return [];
	const { targetId, title, url, openerId } = pageInfo(record, idKey);
	const socket = record["webSocketDebuggerUrl"];
	const target: CdpTarget = {
		id: targetId,
		...(openerId && { openerId }),
		title,
		url,
		type: "page",
		...(typeof socket === "string" && { webSocketDebuggerUrl: socket }),
	};
	return [target];
}

/** A browser that listens on a debugging port. */
export function portControl(
	machine: BrowserMachine,
	url: string,
): BrowserControl {
	async function ask(path: string, signal: AbortSignal) {
		const response = await machine.fetch(url + path, {
			signal,
			redirect: "error",
		});
		if (!response.ok)
			throw new Error("CDP " + path + " failed: HTTP " + response.status);
		return response;
	}
	return {
		liveView: true,
		async targets(signal) {
			const all: unknown = await (await ask("/json/list", signal)).json();
			if (!Array.isArray(all)) throw new Error("Invalid CDP target list");
			return all.flatMap((item) => pageTarget(item, "id"));
		},
		async close(id, signal) {
			await ask("/json/close/" + encodeURIComponent(id), signal);
		},
		async connect({ target, receive, closed }, signal) {
			const socket = target
				? target.webSocketDebuggerUrl
				: asRecord(
						await (await ask("/json/version", signal)).json(),
						"CDP discovery",
					)["webSocketDebuggerUrl"];
			return machine.connect(
				asString(socket, "CDP WebSocket endpoint"),
				signal,
				receive,
				closed,
			);
		},
	};
}
