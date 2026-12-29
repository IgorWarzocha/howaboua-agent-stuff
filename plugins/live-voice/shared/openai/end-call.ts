export const END_CALL_TOOL = {
	type: "function",
	name: "end_call",
	description:
		"Hang up after playback; invoke only after speaking requested answer. MUST NOT wait for unrelated work",
	parameters: { type: "object", properties: {}, additionalProperties: false },
};
