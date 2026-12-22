export const ASK_DESCRIPTION = "Request user input or action";
export const ASK_USAGE = [
	'ask({prompts:[{title,body?,multiple?,choices?:[{label,description?}]}],delivery?:"wait"|"steer",handoff?:boolean})',
	"Default: wait. steer only while reversible work can continue",
	"Human action: handoff + wait. State action and completion signal",
	"Each review finding MUST go directly into its own prompt with disposition choices",
	"No choices → free text or default handoff options. Automatic Other/rephrase, blank → rephrase or follow up",
].join("\n");
