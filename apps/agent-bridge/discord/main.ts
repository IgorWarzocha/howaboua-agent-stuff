import { existsSync } from "node:fs";
import { createBridge } from "./app.ts";
import { openDatabase } from "./registry.ts";
import { loadSettings, SettingsError } from "./settings.ts";

async function main() {
	if (!process.argv.includes("--supervised") && existsSync(".env"))
		process.loadEnvFile(".env");
	const settings = loadSettings();
	const db = openDatabase(settings.databasePath);
	try {
		const bridge = createBridge(settings, db);
		try {
			await bridge.start();
			await new Promise<void>((resolve) => {
				process.once("SIGTERM", resolve);
				process.once("SIGINT", resolve);
			});
		} finally {
			await bridge.stop();
		}
	} finally {
		db.close();
	}
}

main().catch((error) => {
	console.error(
		error instanceof SettingsError
			? error.message
			: "Discord bridge startup or shutdown failed. Check configuration, database access and ports.",
	);
	process.exitCode = 1;
});
