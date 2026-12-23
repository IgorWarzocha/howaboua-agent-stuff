export const ASK_DESCRIPTION = "Request user input or action";
export function voicePrompt(handoff: boolean) {
	return handoff
		? "The user needs to complete an action before the active work can continue. Please announce this briefly in your natural voice."
		: "User input is required before the active work can continue. Please announce this briefly in your natural voice.";
}

export const ASK_USAGE = [
	'ask({prompts:[{title,body?,multiple?,choices?:[{label,description?}]}],delivery?:"wait"|"steer",handoff?:boolean})',
	"Default: wait. steer only while reversible work can continue",
	"Human action: handoff + wait. State action and completion signal",
	"Each review finding MUST go directly into its own prompt with disposition choices",
	"No choices → free text or default handoff options. Automatic Other/rephrase, blank → rephrase or follow up",
].join("\n");
