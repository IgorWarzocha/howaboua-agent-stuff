import { setTimeout as delay } from "node:timers/promises";
import type { TerminalBackend } from "./backend.js";
import type { ExternalHarnessKind } from "./harness.js";
import type { StartedAgent } from "./launch-contract.js";

export function emptyAgyPrompt(screen: string) {
	return /(?:^|\n)> *(?:Auto mode: [^\n]*)?\n─+\n\? for shortcuts[^\n]*$/.test(
		screen,
	);
}

export function detectExternalStartupBlocker(
	harness: ExternalHarnessKind,
	screen: string,
	hostLabel: string,
	cwd: string,
): string | undefined {
	if (!screen) return undefined;
	if (harness === "agy") {
		if (
			/Do you trust the contents of this project\?/i.test(screen) ||
			/Yes, I trust this folder/i.test(screen)
		) {
			return (
				`AGY is blocked on the workspace trust prompt in ${cwd} on ${hostLabel}. ` +
				"Open `agy` in that directory once to trust it (or spawn in an already-trusted directory)."
			);
		}
		if (/\[Next\]\s*\n\s*↑\/↓ Navigate · enter Confirm/.test(screen)) {
			return (
				`AGY is blocked on its first-run onboarding prompt on ${hostLabel}. ` +
				"Open `agy` interactively once on that host to finish setup."
			);
		}
		return undefined;
	}
	if (
		/Trust this folder\?/i.test(screen) ||
		/Do you trust the files in this folder/i.test(screen) ||
		/Quick safety check:[\s\S]*trust/i.test(screen)
	) {
		return (
			`Claude is blocked on the workspace trust prompt in ${cwd} on ${hostLabel}. ` +
			"Open `claude` in that directory once to trust it (or spawn in an already-trusted directory)."
		);
	}
	if (
		/Sign in to Claude|Let's get started[\s\S]*Select login method/i.test(
			screen,
		)
	) {
		return (
			`Claude is blocked on its first-run login/onboarding prompt on ${hostLabel}. ` +
			"Open `claude` interactively once on that host to finish setup."
		);
	}
	return undefined;
}

export interface AgyPromptTarget {
	model: string;
	effort: string;
	cwd: string;
	hostLabel: string;
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function gatewayModelPattern(targetModel: string, bareModelId: string): string {
	const lowerTarget = targetModel.toLowerCase();
	if (lowerTarget.includes("/")) {
		return escapeRegExp(lowerTarget);
	}
	return `(?:[a-z0-9._-]+\\/)?${escapeRegExp(bareModelId)}`;
}

function matchesAgyModelMenu(
	screen: string,
	oauthFamily: string,
	effort: string,
	targetModel: string,
	bareModelId: string,
): boolean {
	const switchIdx = screen.lastIndexOf("Switch Model");
	if (switchIdx === -1) return false;
	const menu = screen.slice(switchIdx).toLowerCase();
	const compact = menu.replace(/\s+/g, " ");
	if (
		!targetModel.includes("/") &&
		compact.includes("> " + oauthFamily + " (current)") &&
		menu.endsWith(oauthFamily + " · " + effort)
	) {
		return true;
	}
	const modelPat = gatewayModelPattern(targetModel, bareModelId);
	const gatewaySelected = new RegExp(
		`>\\s*${modelPat}(?![a-z0-9._-])\\s*\\(current\\)`,
	);
	if (!gatewaySelected.test(compact)) return false;
	// Gateway mode may omit effort from the footer; if an effort badge is displayed, verify it matches.
	const effortFooter = menu.match(/·\s*(none|low|medium|high|xhigh|max)\s*$/);
	return !effortFooter || effortFooter[1] === effort;
}

function matchesAgyModelConfirmation(
	screen: string,
	oauthFamily: string,
	effort: string,
	targetModel: string,
	bareModelId: string,
): boolean {
	if (!emptyAgyPrompt(screen)) return false;
	const lower = screen.toLowerCase();
	if (
		!targetModel.includes("/") &&
		lower.includes("model set to " + oauthFamily + " (" + effort + ")")
	) {
		return true;
	}
	const modelPat = gatewayModelPattern(targetModel, bareModelId);
	const gatewaySet = new RegExp(
		`model set to\\s+${modelPat}(?![a-z0-9._-])(?:\\s*\\((none|low|medium|high|xhigh|max)\\))?`,
	);
	const match = gatewaySet.exec(lower);
	if (!match) return false;
	return !match[1] || match[1] === effort;
}

export async function prepareAgyPrompt(
	client: TerminalBackend,
	started: StartedAgent,
	target: AgyPromptTarget,
	linked: boolean,
	signal: AbortSignal,
) {
	const terminal = started.id;
	const session = started.cleanup?.sessionId;
	const timeout = AbortSignal.timeout(90_000);
	const ready = AbortSignal.any([signal, timeout]);
	const read = async () => {
		const { text } = await client.readTerminal(terminal, 0, ready, session);
		return text;
	};
	async function input(text: string, key?: "enter" | "esc") {
		await client.sendTerminalInput(
			terminal,
			key ? { kind: "key", key } : { kind: "paste", text },
			ready,
			session,
		);
	}
	async function waitFor(stage: string, matches: (screen: string) => boolean) {
		try {
			while (true) {
				const screen = (await read()).trimEnd();
				if (matches(screen)) return;
				const blocker = detectExternalStartupBlocker(
					"agy",
					screen,
					target.hostLabel,
					target.cwd,
				);
				if (blocker) throw new Error(blocker);
				await delay(300, undefined, { signal: ready });
			}
		} catch (error) {
			if (timeout.aborted)
				throw new Error(
					"AGY did not reach " + stage + " within 90s. No task sent.",
					{ cause: error },
				);
			throw error;
		}
	}
	// AGY can display the requested model in the footer even when it ignored --model.
	const slashIdx = target.model.lastIndexOf("/");
	const bareModelId = (
		slashIdx === -1 ? target.model : target.model.slice(slashIdx + 1)
	).toLowerCase();
	const familyToken = bareModelId.split("-").at(-1) ?? bareModelId;
	const oauthFamily = "gemini " + familyToken;
	const effort = target.effort.toLowerCase();
	const displayModel = `${target.model} (${effort})`;
	await waitFor("the empty prompt", emptyAgyPrompt);
	await input("/model");
	await waitFor("model selection for " + displayModel, (screen) =>
		matchesAgyModelMenu(screen, oauthFamily, effort, target.model, bareModelId),
	);
	await input("", "enter");
	await waitFor("confirmation of " + displayModel, (screen) =>
		matchesAgyModelConfirmation(
			screen,
			oauthFamily,
			effort,
			target.model,
			bareModelId,
		),
	);
	if (linked) {
		await input("/mcp");
		await waitFor("Agent Comms Board and Notes", (screen) => {
			const menu = screen.slice(screen.lastIndexOf("MCP Servers"));
			const tools = menu.match(
				/✓\s+agent-comms_agent_comms\s+Tools:\s*([\w, \n]+)/,
			)?.[1];
			return !!tools && /\bboard\b/.test(tools) && /\bnotes\b/.test(tools);
		});
		await input("", "esc");
		await waitFor("the empty prompt after MCP setup", emptyAgyPrompt);
	}
	return (prompt: string) => input(prompt);
}
