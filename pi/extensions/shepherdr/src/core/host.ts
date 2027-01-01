import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { TerminalHost, TerminalMachine } from "../terminal-backend.js";
import { CORE_REQUIRED, CoreConnection } from "./backend.js";
import { coreIdentity, publishCoreSession } from "./registration.js";
import { registerCoreStatus } from "./status.js";

export const coreTerminalHost: TerminalHost = {
	requiredMessage: CORE_REQUIRED,
	isAvailable(): boolean {
		return Boolean(
			process.env["HC_TERMINAL_ID"] && process.env["HC_TERMINAL_SOCKET"],
		);
	},
	tuiTerminalId(ctx: ExtensionContext): string | undefined {
		return coreIdentity(ctx)?.terminalId;
	},
	promptGuidelines(): string[] {
		return this.isAvailable()
			? [
					"agents: Agents it does not list (including messaging), other terminals and remote machine tools → hc --skill. Window layout → herdr-app --skill",
				]
			: [];
	},
	registerStatus(pi: ExtensionAPI): void {
		registerCoreStatus(pi);
	},
	async publishSession(
		ctx: ExtensionContext,
		sessionFile: string,
		worker: boolean,
	): Promise<(() => Promise<void>) | undefined> {
		const identity = coreIdentity(ctx);
		if (!identity) return undefined;
		return publishCoreSession(identity, sessionFile, worker);
	},
	connectLocal(): CoreConnection {
		return new CoreConnection();
	},
	connectRemote(
		machine: TerminalMachine,
		onNotice?: (message: string) => void,
		onTransportLoss?: (error: Error) => void,
	): CoreConnection {
		return new CoreConnection(
			process.env["HC_TERMINAL_SOCKET"],
			machine,
			onNotice,
			onTransportLoss,
		);
	},
};
