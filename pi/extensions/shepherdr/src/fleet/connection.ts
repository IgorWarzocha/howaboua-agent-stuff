import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { BackendConnection } from "../backend.js";
import { CoreConnection } from "../core/backend.js";
import type { AgentMonitor } from "../monitor.js";
import { RexConnection } from "../rex/backend.js";
import { isProvisionalRexCatalogId } from "../rex/hosts.js";
import { errorMessage, type MachineRuntime } from "./machine.js";

interface ConnectionEvents {
	isCurrent(): boolean;
	refresh(): void;
	createMonitor(machineId: string, client: BackendConnection): AgentMonitor;
	needsContextRelay(machineId: string): boolean;
	prepareContextRelay(
		machineId: string,
		client: BackendConnection,
	): Promise<void>;
	disconnected(machineId: string, reason: string): void;
	onPromoted?(catalogIds: readonly string[], verifiedHostId: string): void;
}

/** Owns remote connection attachment, stale-attempt cleanup and degraded-monitor acceptance. */
export async function attachRemoteMachine(
	runtimes: Map<string, MachineRuntime>,
	name: string,
	runtime: MachineRuntime,
	ctx: ExtensionContext,
	notifyConnected: boolean,
	events: ConnectionEvents,
): Promise<void> {
	let machineId = name;
	if (
		!runtime.coreMachine ||
		runtime.local ||
		runtime.status === "connected" ||
		!events.isCurrent() ||
		runtimes.get(machineId) !== runtime
	) {
		return;
	}
	runtime.status = "connecting";
	delete runtime.reason;
	events.refresh();
	let attached = false;
	let client: BackendConnection | undefined;
	try {
		client =
			runtime.coreMachine.backend === "rex"
				? new RexConnection(null, runtime.coreMachine)
				: new CoreConnection(
						runtime.coreMachine.siblingCoreSocket,
						runtime.coreMachine,
						(message) => {
							if (events.isCurrent() && runtime.client === client)
								ctx.ui.notify(
									`${runtime.coreMachine?.name}: ${message}`,
									"warning",
								);
						},
						(error) => {
							if (
								events.isCurrent() &&
								runtimes.get(machineId) === runtime &&
								runtime.client === client
							)
								events.disconnected(machineId, errorMessage(error));
						},
					);
		if (!events.isCurrent() || runtimes.get(machineId) !== runtime) {
			client.close();
			return;
		}
		const identity = await client.machineIdentity();
		if (!events.isCurrent() || runtimes.get(machineId) !== runtime) {
			client.close();
			return;
		}
		if (client.kind === "rex") {
			const duplicate = [...runtimes.entries()].find(
				([id, other]) =>
					other !== runtime &&
					(id === identity.session || other.coreId === identity.session),
			);
			if (duplicate) {
				throw new Error(
					`Rex host ${JSON.stringify(runtime.coreMachine.name)} shares host_id ${identity.session} with ${duplicate[0]}; refresh machines to deduplicate.`,
				);
			}
			runtime.coreId = identity.session;
			// Atomically promote a provisional host:<uuid> catalogue key to the verified host_id
			// before activating the monitor or allowing dispatch.
			if (
				isProvisionalRexCatalogId(machineId) &&
				identity.session !== machineId
			) {
				const catalogIds = [
					...new Set([...(runtime.coreMachine.catalogIds ?? []), machineId]),
				].sort();
				runtimes.delete(machineId);
				runtime.coreMachine.id = identity.session;
				runtime.coreMachine.session = identity.session;
				runtime.coreMachine.catalogIds = catalogIds;
				machineId = identity.session;
				runtimes.set(machineId, runtime);
				events.onPromoted?.(catalogIds, identity.session);
			}
		}
		const pending = runtime.monitor?.list() ?? runtime.pending;
		const monitor = events.createMonitor(machineId, client);
		runtime.client = client;
		runtime.monitor = monitor;
		attached = true;
		await monitor.activate(ctx, pending);
		if (
			!events.isCurrent() ||
			runtimes.get(machineId) !== runtime ||
			runtime.client !== client ||
			runtime.monitor !== monitor
		) {
			monitor.deactivate();
			client.close();
			return;
		}
		runtime.pending = [];
		runtime.status = "connected";
		runtime.coreMachine.state = "online";
		delete runtime.coreMachine.reason;
		// Late connections must see optional sharing owners that finished startup.
		if (
			events.needsContextRelay(machineId) &&
			client.piPeer?.supportsContextRelay
		)
			await events.prepareContextRelay(machineId, client).catch(() => {});
		if (!events.isCurrent() || runtime.client !== client) return;
		events.refresh();
		if (notifyConnected)
			ctx.ui.notify(`Connected to ${runtime.coreMachine.name}`, "info");
	} catch (error) {
		if (
			events.isCurrent() &&
			runtimes.get(machineId) === runtime &&
			runtime.client === client &&
			runtime.monitor &&
			runtime.monitoringIssue?.state === "degraded"
		) {
			runtime.pending = [];
			runtime.status = "connected";
			events.refresh();
			return;
		}
		client?.close();
		if (!events.isCurrent()) return;
		if (
			runtimes.get(machineId) !== runtime ||
			(attached && runtime.client !== client)
		) {
			return;
		}
		events.disconnected(machineId, errorMessage(error));
	}
}
