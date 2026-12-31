export function isRexSelected(env: NodeJS.ProcessEnv = process.env): boolean {
	return Boolean(env["REX_BLOCK"]) && !env["HC_TERMINAL_SOCKET"];
}

export function rexBlockId(
	env: NodeJS.ProcessEnv = process.env,
): string | undefined {
	return isRexSelected(env) ? env["REX_BLOCK"] : undefined;
}

export function hasCoreEnv(env: NodeJS.ProcessEnv = process.env): boolean {
	return Boolean(env["HC_TERMINAL_ID"] && env["HC_TERMINAL_SOCKET"]);
}

export function controllerTerminalId(
	env: NodeJS.ProcessEnv = process.env,
): string | undefined {
	if (env["HC_TERMINAL_SOCKET"]) return env["HC_TERMINAL_ID"];
	return env["REX_BLOCK"];
}
