export const OTHER_OPTION_LABEL = "Other/rephrase";
export const HANDOFF_CHOICES = ["Done", "Could not complete"] as const;

type Choice = { label: string; description?: string };
type PromptInput = {
	title: string;
	body?: string;
	multiple?: boolean;
	choices?: Choice[];
};

export type Prompt = {
	title: string;
	body?: string;
	multiple: boolean;
	choices: Choice[];
};

// Host schemas check shape. Reject the whole batch rather than shifting the
// position of later answers or turning a malformed choice into a free reply.
export function preparePrompts({
	prompts,
	handoff = false,
	delivery = "wait",
}: {
	prompts?: PromptInput[];
	handoff?: boolean;
	delivery?: "wait" | "steer";
}):
	| { error: string }
	| { handoff: boolean; delivery: "wait" | "steer"; prompts: Prompt[] } {
	if (!prompts?.length) return { error: "Provide at least one prompt." };
	if (handoff && delivery === "steer")
		return { error: "Handoffs require wait delivery." };
	const prepared: Prompt[] = [];
	for (const [i, prompt] of prompts.entries()) {
		const title = prompt.title.trim();
		if (!title) return { error: `Prompt ${i + 1} needs a title.` };
		const body = prompt.body?.trim();
		const labels = new Set<string>();
		const choices: Choice[] = [];
		for (const choice of prompt.choices ?? []) {
			const label = choice.label.trim();
			if (!label || labels.has(label) || label === OTHER_OPTION_LABEL)
				return {
					error: `Prompt ${i + 1}: use distinct nonblank choice labels. Other/rephrase is automatic.`,
				};
			labels.add(label);
			const description = choice.description?.trim();
			choices.push({ label, ...(description ? { description } : {}) });
		}
		const defaults = handoff && choices.length === 0;
		prepared.push({
			title,
			...(body ? { body } : {}),
			multiple: !defaults && prompt.multiple === true,
			choices: defaults ? HANDOFF_CHOICES.map((label) => ({ label })) : choices,
		});
	}
	return { prompts: prepared, handoff, delivery };
}
