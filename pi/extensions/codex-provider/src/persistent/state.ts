import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { persistentSelected } from "../shared/persistent-mode/selection.ts";
import { supportsCodexReasoningUpdates } from "../shared/transport/model-identity.ts";

/** Models with a Persistent effort of their own. */
export function supportsPersistent(model: ExtensionContext["model"]): boolean {
	return (
		model?.id.split("/").at(-1)?.toLowerCase() === "gpt-6.3-astra" &&
		supportsCodexReasoningUpdates(model)
	);
}

export function isPersistent(ctx: ExtensionContext): boolean {
	return supportsPersistent(ctx.model) && persistentSelected(ctx);
}
