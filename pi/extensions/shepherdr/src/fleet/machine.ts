import type { BackendConnection } from "../backend.js";
import type { CoreMachine } from "../core/machines.js";
export const LOCAL_MACHINE = "local";

import type { AgentMonitor } from "../monitor.js";
import type {
	MachineStatus,
	MonitoringIssue,
	SessionSnapshot,
} from "../types.js";

export interface MachineRuntime {
	client?: BackendConnection;
	connectionAttempt?: Promise<void>;
	coreId: string;
	coreMachine?: CoreMachine;
	contextRelayError?: string;
	local: boolean;
	localName?: string;
	monitor?: AgentMonitor;
	monitoringIssue?: MonitoringIssue;
	pending: unknown[];
	reason?: string;
	retryingSetup?: boolean;
	status: MachineStatus["status"];
}

export interface ConnectedMachine {
	prepareSharing: () => Promise<void>;
	client: BackendConnection;
	fallbackCwd: string;
	local: boolean;
	machine: string;
	label?: string;
	aliases?: readonly string[];
	catalogIds?: readonly string[];
	monitor: AgentMonitor;
	resolveDirectory?: (
		value: string | undefined,
		fallback: string,
	) => Promise<string>;
}

export interface MachineSnapshot extends MachineStatus {
	monitoredPaneIds?: ReadonlySet<string>;
	snapshot?: SessionSnapshot;
	snapshotError?: string;
}

export function errorMessage(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.length <= 500 ? message : `${message.slice(0, 499)}…`;
}

function machineName(runtime: MachineRuntime): string | undefined {
	if (runtime.local) return runtime.localName;
	const machine = runtime.coreMachine;
	return machine?.siblingCoreSocket ? `core:${machine.name}` : machine?.name;
}

function machineId(
	runtimes: ReadonlyMap<string, MachineRuntime>,
	selector: string,
): string | undefined {
	if (runtimes.has(selector)) return selector;
	if (runtimes.get(LOCAL_MACHINE)?.coreId === selector) return LOCAL_MACHINE;
}

export function machineLabel(
	runtimes: ReadonlyMap<string, MachineRuntime>,
	id: string,
	runtime: MachineRuntime,
): string | undefined {
	const label = machineName(runtime);
	const claimed = label && machineId(runtimes, label);
	// Do not advertise a label that routes to another machine by ID.
	if (claimed && claimed !== id) return undefined;
	return label;
}

/** Local alias and stable IDs win over Core names; never infer aliases. */
export function resolveMachine(
	runtimes: ReadonlyMap<string, MachineRuntime>,
	selector: string,
): string {
	const target = selector.trim();
	const byId = machineId(runtimes, target);
	if (byId) return byId;
	const matches = [...runtimes].filter(
		([, runtime]) => machineName(runtime) === target,
	);
	const match = matches[0];
	if (matches.length === 1 && match) return match[0];
	if (matches.length > 1)
		throw new Error(
			`Ambiguous machine ${JSON.stringify(target)}; use a machine ID: ${matches.map(([id]) => id).join(", ")}`,
		);
	const aliasMatches = [...runtimes].filter(
		([, runtime]) =>
			!runtime.local &&
			(runtime.coreMachine?.aliases?.includes(target) === true ||
				runtime.coreMachine?.catalogIds?.includes(target) === true),
	);
	const aliasMatch = aliasMatches[0];
	if (aliasMatches.length === 1 && aliasMatch) return aliasMatch[0];
	if (aliasMatches.length > 1)
		throw new Error(
			`Ambiguous machine alias ${JSON.stringify(target)}; use a machine ID: ${aliasMatches.map(([id]) => id).join(", ")}`,
		);
	throw new Error(
		`Unknown machine ${JSON.stringify(target)}; use list for machine labels and IDs`,
	);
}

/** Catalog names are metadata: renames must not replace stable connection owners. */
export function reloadCoreCatalog(
	runtimes: Map<string, MachineRuntime>,
	catalog: CoreMachine[],
	connect: (id: string) => void,
	onUnavailable?: (id: string, reason: string) => void,
): void {
	const ids = new Set(catalog.map((machine) => machine.id));
	for (const [id, runtime] of runtimes) {
		if (runtime.local || ids.has(id)) continue;
		runtime.monitor?.deactivate();
		runtime.client?.close();
		runtimes.delete(id);
	}
	for (const machine of catalog) {
		if (
			[...runtimes.values()].some(
				(runtime) => runtime.local && runtime.coreId === machine.id,
			)
		)
			continue;
		let runtime = runtimes.get(machine.id);
		if (runtime?.coreMachine) {
			// Live Core endpoints retain this object for address qualification.
			Object.assign(runtime.coreMachine, machine);
			if (!machine.aliases) delete runtime.coreMachine.aliases;
			if (!machine.catalogIds) delete runtime.coreMachine.catalogIds;
			if (!machine.reason) delete runtime.coreMachine.reason;
		} else if (runtime) runtime.coreMachine = machine;
		else {
			const preUnavailable =
				machine.backend === "rex" && machine.state === "unavailable";
			runtime = {
				coreId: machine.id,
				coreMachine: machine,
				local: false,
				pending: [],
				status: preUnavailable ? "unavailable" : "connecting",
				...(preUnavailable && machine.reason ? { reason: machine.reason } : {}),
			};
			runtimes.set(machine.id, runtime);
		}
		if (machine.backend === "rex" && machine.state === "unavailable") {
			const reason = machine.reason ?? "Rex host is unavailable";
			if (runtime.client) {
				onUnavailable?.(machine.id, reason);
			} else {
				runtime.status = "unavailable";
				runtime.reason = reason;
			}
		} else if (!runtime.client) {
			delete runtime.reason;
			connect(machine.id);
		}
	}
}
