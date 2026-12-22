import type {
	ExtensionAPI,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { isObject } from "./shared/protocol.ts";
import { EVENTS_TOOL, SKILLS_TOOL, TASKS_TOOL } from "./shared/tool-copy.ts";

const PACKAGE = "@howaboua/pi-codex-conversion";

/** PCC's Code Mode lists the tools too, where it is installed. */
export async function joinCodeMode(
	pi: ExtensionAPI,
	current: () => readonly ToolDefinition[],
): Promise<() => void> {
	const usages: Readonly<Record<string, string>> = Object.fromEntries(
		[SKILLS_TOOL, EVENTS_TOOL, TASKS_TOOL].map(({ name, usage }) => [
			name,
			usage,
		]),
	);
	try {
		const { adaptToolForCodeMode, registerCodeModeExtensionTools } =
			await import("@howaboua/pi-codex-conversion/code-mode");
		const registration = registerCodeModeExtensionTools(pi, () =>
			current().map((tool) =>
				adaptToolForCodeMode(tool, {
					usage: usages[tool.name] ?? tool.name,
					blocking: (input) =>
						tool.name === TASKS_TOOL.name &&
						isObject(input) &&
						input["action"] === "wait",
				}),
			),
		);
		pi.on("session_shutdown", () => registration.unregister());
		return () => registration.refresh();
	} catch (error) {
		if (
			!(error instanceof Error) ||
			!("code" in error) ||
			!["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(
				String(error.code),
			) ||
			!error.message.includes(PACKAGE)
		)
			throw error;
		return () => {};
	}
}
