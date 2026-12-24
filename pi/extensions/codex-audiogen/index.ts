import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { AUDIOGEN_CODE_MODE_USAGE } from "./src/shared/contract.ts";
import { createAudiogenTool } from "./src/tool.ts";

const CODE_MODE_PACKAGE = "@howaboua/pi-codex-conversion";
const CODE_MODE_MODULE = CODE_MODE_PACKAGE + "/code-mode";

export { createAudiogenTool } from "./src/tool.ts";

export default async function audiogenExtension(
	pi: ExtensionAPI,
): Promise<void> {
	const tool = createAudiogenTool(pi);
	pi.registerTool(tool);
	const registration = await registerAudiogenInCodeMode(pi, tool);
	pi.on("session_shutdown", () => registration?.unregister());
}

async function registerAudiogenInCodeMode(
	pi: ExtensionAPI,
	tool: ReturnType<typeof createAudiogenTool>,
) {
	try {
		const { adaptToolForCodeMode, registerCodeModeExtensionTools } =
			await import("@howaboua/pi-codex-conversion/code-mode");
		return registerCodeModeExtensionTools(pi, () => [
			adaptToolForCodeMode(tool, {
				discovery: "empty",
				usage: AUDIOGEN_CODE_MODE_USAGE,
				promptMetadata: false,
				deferLoading: true,
			}),
		]);
	} catch (error) {
		if (isMissingCodeModeExtension(error)) return undefined;
		if (isOutdatedCodeModeExtension(error)) {
			throw new Error(
				"Update " +
					CODE_MODE_PACKAGE +
					" to 6.1.0 or newer to use Codex Audiogen with it",
				{ cause: error },
			);
		}
		throw error;
	}
}

function isMissingCodeModeExtension(error: unknown): boolean {
	if (
		!error ||
		typeof error !== "object" ||
		!("code" in error) ||
		!("message" in error) ||
		typeof error.message !== "string"
	) {
		return false;
	}
	if (
		error.code !== "ERR_MODULE_NOT_FOUND" &&
		error.code !== "MODULE_NOT_FOUND"
	) {
		return false;
	}
	const missing = error.message.match(
		/Cannot find (?:package|module) ['"]([^'"]+)['"]/,
	)?.[1];
	return missing === CODE_MODE_PACKAGE || missing === CODE_MODE_MODULE;
}

function isOutdatedCodeModeExtension(error: unknown): boolean {
	if (
		!error ||
		typeof error !== "object" ||
		!("code" in error) ||
		!("message" in error) ||
		typeof error.message !== "string"
	) {
		return false;
	}
	return (
		(error.code === "ERR_PACKAGE_PATH_NOT_EXPORTED" ||
			error.code === "ERR_UNSUPPORTED_DIR_IMPORT") &&
		(error.message.includes(CODE_MODE_MODULE) ||
			(error.message.includes("Package subpath './code-mode'") &&
				error.message.includes(CODE_MODE_PACKAGE)))
	);
}
