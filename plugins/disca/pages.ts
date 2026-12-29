import { DISCA_PAGES, type DiscaPage, type DiscaPages } from "./contract.ts";
import { STARTER } from "./shared/starter.ts";
import type { ResidentPages } from "./shared/roam-resident/page-contract.ts";

export const PAGE_TITLES: Readonly<Record<DiscaPage, string>> = {
	identity: "Identity",
	workingRules: "Working Rules",
	members: "Members",
	curious: "Curious",
	emoji: "Emoji",
	wakeWords: "Wake Words",
};

const STARTER_WORKING_RULES = `# Working rules

Operating habits, reminders and home notes you keep for yourself. Owner-locked Hard Rules always take precedence.
`;

export const hasPages = (pages: DiscaPages): boolean => Boolean(pages.identity);

export const starterHardRules = (name: string): string =>
	(STARTER["DISCA-RULES.md"] ?? "").replaceAll("{{name}}", name);

export function starterPageMarkdown(page: DiscaPage, name: string): string {
	switch (page) {
		case "identity":
			return (STARTER["DISCA.md"] ?? `# ${name}\n`).replaceAll(
				"{{name}}",
				name,
			);
		case "workingRules":
			return STARTER_WORKING_RULES;
		case "members":
			return STARTER["vault/members/index.md"] ?? "# Members\n";
		case "curious":
			return STARTER["vault/curious/index.md"] ?? "# Curious\n";
		case "emoji":
			return STARTER["vault/emoji.md"] ?? "# Emoji\n";
		case "wakeWords":
			return (
				STARTER["vault/wake-words.txt"] ??
				"# Ways people call on you, one per line.\n"
			);
	}
}

export function formatPageDirectory(
	pages: DiscaPages,
	listed?: ResidentPages,
): string {
	const links = new Set(Object.values(listed ?? {}));
	const lines = DISCA_PAGES.filter(
		(page) => pages[page] && !links.has(pages[page]),
	).map((page) => `- ${PAGE_TITLES[page]}: \`${pages[page]}\``);
	return [
		"Your Roam Pages (read/edit with `pi__markdown_documents__document__read`, `edit`, `write`; Hard Rules are owner-locked in Settings):",
		...lines,
	].join("\n");
}
