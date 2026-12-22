// The value forms of mcp.json (`${NAME}`, `$NAME`, `!command`), which Pi resolves but doesn't export.
import { execSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const COMMAND_TIMEOUT_MS = 10_000;

/** A header or environment value of mcp.json. `what` names it in the error of a missing one. */
function configValue(config: string, what: string): string {
	if (config.startsWith("!")) {
		try {
			const output = execSync(config.slice(1), {
				encoding: "utf8",
				timeout: COMMAND_TIMEOUT_MS,
				stdio: ["ignore", "pipe", "ignore"],
			}).trim();
			if (output) return output;
		} catch {
			// Reported below, without the output it may have printed.
		}
		throw new Error(`The command for ${what} gave no value`);
	}
	return config.replaceAll(
		/\$(?:([$!])|\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g,
		(_match, escaped?: string, braced?: string, bare?: string) => {
			if (escaped) return escaped;
			const name = braced ?? bare ?? "";
			const value = process.env[name];
			if (!value)
				throw new Error(`${what} needs the environment variable ${name}`);
			return value;
		},
	);
}

export function configValues(
	values: Readonly<Record<string, string>> | undefined,
	what: string,
): Record<string, string> {
	return Object.fromEntries(
		Object.entries(values ?? {}).map(([name, value]) => [
			name,
			configValue(value, `${what} ${name}`),
		]),
	);
}

export function expandHome(path: string): string {
	if (path === "~") return homedir();
	return path.startsWith("~/") ||
		(process.platform === "win32" && path.startsWith("~\\"))
		? join(homedir(), path.slice(2))
		: path;
}
