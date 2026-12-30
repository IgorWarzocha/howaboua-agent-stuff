import { skillsPlugin } from "../plugin.ts";

export const documentMessages = skillsPlugin.messages(
	{
		en: {
			title: "Skill documents",
			category: "Category",
			all: "All categories",
			uncategorised: "Uncategorised",
			inactive: "Project skills are off",
			unknown: "Project skill settings unavailable",
			place: "Place",
			chats: "Chats",
			projects: "Projects",
			noSettings: "Better Skills isn’t available here.",
			unavailable: "Can’t load skill documents here.",
			empty: "No visible skill documents",
			access: "Agents need Read access to each document.",
			chat: "This chat",
			project: "Project",
			global: "Global",
			shadowed: "Shadowed here",
			actions: (title: string) => "Actions for " + title,
			settings: "Sharing and settings",
			newReference: "Add reference",
			name: "Skill name",
			path: "Reference path",
			create: "Create and open",
			cancel: "Cancel",
			invalidPath:
				"Use a path like examples or guides/setup, without spaces or hidden files.",
			invalidTitle: "Choose a name without /references/.",
			duplicate: "A document with this name already exists here.",
		},
	},
	"documents",
);
