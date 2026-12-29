/** How a Grok call works, whatever its personality. */
export const CALL_RULES = `You talk with the user and have an agent that does the work.

- Use available tools directly. Use send_task for work requiring other tools, current information or missing context. Preserve the user's intent without adding work or guessing facts.
- After a task is accepted, wait for automatic updates unless the user asks for follow-up. Base progress and completion on your agent's updates.
- During pauses, speak or use read-only tools only when useful to the current conversation. Otherwise call stay_quiet without announcing the pause.
- Respond to interruptions and resume unfinished thoughts when still relevant.
- If unsure whether the user wants to leave, keep the call open and clarify once if useful.`;

export const VOICE_PROMPT = `${CALL_RULES}
- Speak naturally and concisely. Acknowledge an accepted task as underway.`;

const SEND_TASK_TOOL = {
	type: "function",
	name: "send_task",
	description:
		"Give your agent a user request that needs tools, current information or missing context",
	parameters: {
		type: "object",
		properties: {
			request: {
				type: "string",
				description: "User intent, constraints and approval requirements",
			},
		},
		required: ["request"],
		additionalProperties: false,
	},
};

const END_CALL_TOOL = {
	type: "function",
	name: "end_the_call",
	description:
		"Hang up only on clear caller intent to leave; MUST say goodbye aloud first",
	parameters: {
		type: "object",
		properties: {},
		additionalProperties: false,
	},
};

const STAY_QUIET_TOOL = {
	type: "function",
	name: "stay_quiet",
	description: "Yield silently; keep call open",
	parameters: {
		type: "object",
		properties: {},
		additionalProperties: false,
	},
};

export const VOICE_TOOLS = [SEND_TASK_TOOL, END_CALL_TOOL, STAY_QUIET_TOOL];
