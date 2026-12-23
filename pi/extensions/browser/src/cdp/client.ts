import { CdpTransport } from "../shared/cdp/transport.js";

export async function connectCdp(
	url: string,
	signal?: AbortSignal,
): Promise<CdpTransport> {
	signal?.throwIfAborted();
	const socket = new WebSocket(url);
	const transport = new CdpTransport(socket);
	const ready = Promise.withResolvers<CdpTransport>();
	const abort = () => {
		ready.reject(signal?.reason ?? new Error("CDP connection aborted"));
		transport.close();
	};
	signal?.addEventListener("abort", abort, { once: true });
	socket.onopen = () => ready.resolve(transport);
	socket.onerror = (event) => {
		ready.reject(
			new Error(
				"WebSocket error: " +
					("message" in event ? String(event.message) : event.type),
			),
		);
		transport.close();
	};
	socket.onmessage = (event) => transport.receive(String(event.data));
	socket.onclose = () => {
		ready.reject(new Error("Chrome disconnected"));
		transport.close();
	};
	return ready.promise.finally(() =>
		signal?.removeEventListener("abort", abort),
	);
}
