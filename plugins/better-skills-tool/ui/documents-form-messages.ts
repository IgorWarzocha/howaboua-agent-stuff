import { skillsPlugin } from "../plugin.ts";

export const formMessages = skillsPlugin.messages(
	{
		en: {
			newSkill: "New skill",
			scope: "Scope",
			choose: "Choose a place",
			here: "Here",
			project: "Project",
			global: "Global",
			category: "Category (optional)",
			save: "Save category",
			clear: "Remove category",
			reservedCategory:
				"Choose another category. Roam and external are source filters.",
			invalidCategory:
				"Use up to 64 lowercase letters or digits, with single hyphens between words.",
			invalidTitle: "Enter the category in the Category field instead.",
			tooLong: (max: number) =>
				"The full document name can have up to " + max + " characters.",
			instructions: "Instructions (Markdown)",
		},
	},
	"documents-form",
);
