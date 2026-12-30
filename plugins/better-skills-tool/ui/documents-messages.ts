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
			empty: "No skill documents visible to you here.",
			access:
				"You can see these documents. The agent needs Read access to each skill and each reference separately.",
			chat: "This chat",
			project: "Project",
			global: "Global",
			shadowed: (selector: string) => "Shadowed here · " + selector,
			actions: (title: string) => "Actions for " + title,
			settings: "Sharing and settings",
			newSkill: "New skill here",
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
