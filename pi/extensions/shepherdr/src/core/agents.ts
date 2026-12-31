import type { TerminalBackend } from "../backend.js";
import type { PaneInfo } from "../types.js";

export async function resolvePiAgent(
	client: TerminalBackend,
	target: string,
): Promise<PaneInfo> {
	const agent = await client.getAgent(target);
	if (agent.agent === "agy" || agent.agent === "claude")
		throw new Error(
			`External worker ${agent.terminal_id} has no active assignment in this branch; use read with source "visible" or "recent".`,
		);
	if (agent.agent !== "pi")
		throw new Error(
			`No supported agent session at ${target}. For any other agent, use ${client.helpCommand}.`,
		);
	return agent;
}

export function sessionPath(
	agent: Pick<PaneInfo, "agent_session">,
): string | undefined {
	return agent.agent_session?.kind === "path"
		? agent.agent_session.value
		: undefined;
}
