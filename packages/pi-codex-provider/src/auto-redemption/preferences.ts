import { watch } from "node:fs";
import { PROVIDER_CONFIG_BASENAME } from "../adapter/activation/config-contract.ts";
import { readLayeredProviderConfig } from "../adapter/activation/config-store.ts";

export function resetPreferences(dir: string) {
	const { autoRedeemResets: mode, redeemBeforeExpiryMinutes: minutes } =
		readLayeredProviderConfig({ cwd: dir, projectTrusted: false }).openai;
	return { mode, minutes };
}

// The settings writer replaces the file atomically. Watch its directory so
// changes from another Pi instance survive the first rename.
export function watchResetPreferences(dir: string, changed: () => void) {
	try {
		const watcher = watch(dir, { persistent: false }, (_, file) => {
			if (!file || file === PROVIDER_CONFIG_BASENAME) changed();
		});
		watcher.on("error", () => watcher.close());
		return () => watcher.close();
	} catch {
		// Local settings changes still notify the controller directly.
		return undefined;
	}
}
