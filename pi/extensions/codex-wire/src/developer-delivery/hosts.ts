import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { createDeveloperMessageBroker } from "./broker.js";
import {
	CUSTOM_DEVELOPER_MESSAGE_CHANNEL,
	DEVELOPER_MESSAGE_CHANNEL,
} from "./contract.js";

const HOST_DISCOVERY = "pi-codex:developer-delivery-hosts:v1";
const HOST_PRIORITY = { provider: 0, toolkit: 1, legacy: 2 };

interface DeveloperMessageHost {
	kind: keyof typeof HOST_PRIORITY;
	isActive(ctx: ExtensionContext): boolean;
}

function discoverHosts(pi: ExtensionAPI): DeveloperMessageHost[] {
	const hosts: DeveloperMessageHost[] = [];
	pi.events.emit(HOST_DISCOVERY, {
		protocol: 1,
		accept: (host: DeveloperMessageHost) => hosts.push(host),
	});
	return hosts;
}

// Equal priority preserves the Pi event bus's registration order.
function getElectedHostFrom(
	hosts: readonly DeveloperMessageHost[],
): DeveloperMessageHost | undefined {
	let elected: DeveloperMessageHost | undefined;
	for (const host of hosts) {
		if (!elected || HOST_PRIORITY[host.kind] < HOST_PRIORITY[elected.kind])
			elected = host;
	}
	return elected;
}

function getElectedHost(pi: ExtensionAPI): DeveloperMessageHost | undefined {
	return getElectedHostFrom(discoverHosts(pi));
}

function isHostActive(
	hosts: readonly DeveloperMessageHost[],
	host: DeveloperMessageHost,
	ctx: ExtensionContext,
): boolean {
	return (
		(host.kind === "legacy" || host.isActive(ctx)) &&
		hosts.every(
			(candidate) => candidate.kind !== "legacy" || candidate.isActive(ctx),
		)
	);
}

function getDeliveryHost(
	pi: ExtensionAPI,
	ctx: ExtensionContext | undefined,
): DeveloperMessageHost | undefined {
	const hosts = discoverHosts(pi);
	if (ctx) {
		let active: DeveloperMessageHost | undefined;
		for (const host of hosts) {
			if (!isHostActive(hosts, host, ctx)) continue;
			if (!active || HOST_PRIORITY[host.kind] < HOST_PRIORITY[active.kind])
				active = host;
		}
		if (active) return active;
	}
	return getElectedHostFrom(hosts);
}

export function hasProviderDeveloperMessageHost(pi: ExtensionAPI): boolean {
	return discoverHosts(pi).some((host) => host.kind === "provider");
}

export function registerDeveloperMessageHost(
	pi: ExtensionAPI,
	host: DeveloperMessageHost,
): () => void {
	const identity = { ...host };
	const broker = createDeveloperMessageBroker(pi, {
		ownsRestore: () => getElectedHost(pi) === identity,
		ownsDelivery: (ctx) => getDeliveryHost(pi, ctx) === identity,
		isActive: (ctx) => isHostActive(discoverHosts(pi), identity, ctx),
	});
	const unregister = [
		pi.events.on(HOST_DISCOVERY, (request) => {
			if (
				request &&
				typeof request === "object" &&
				"protocol" in request &&
				request.protocol === 1 &&
				"accept" in request &&
				typeof request.accept === "function"
			)
				request.accept(identity);
		}),
		pi.events.on(DEVELOPER_MESSAGE_CHANNEL, broker.deliver),
		pi.events.on(CUSTOM_DEVELOPER_MESSAGE_CHANNEL, broker.deliver),
	];
	const dispose = () => {
		broker.dispose();
		for (const off of unregister.splice(0)) off();
	};
	pi.on("session_start", broker.start);
	pi.on("agent_settled", (_event, ctx) => broker.settle(ctx));
	pi.on("session_shutdown", dispose);
	return dispose;
}
