// Texts people read in howaboua.imagegen.

import { imagegenPlugin } from "./plugin.ts";

export const messages = imagegenPlugin.messages({
	en: {
		image: "Image",
		read: "Read",
		download: "Download",
		fit: "Fit",
		zoomIn: "Zoom in",
		zoomOut: "Zoom out",
		exporting: "Exporting image",
		exported: "Exported image",
		openImage: "Open image",
		failed: "Could not display this image.",
		generating: "Generating images",
		created: "Generated images",
		help: "Checked image options",
		checking: "Checking image options",
		kindTitle: "Imagegen",
		tickUse: "Use",
		tickConfigure: "Configure",
		enabled: "Enable imagegen",
		enabledLine:
			"Generate and edit images from prompts, local files, or recent conversation images.",
		access: "Access",
		accessLine:
			"Choose who pays for images: your ChatGPT subscription or your OpenAI API account. Imagegen never switches between them.",
		accessCodex: "Codex OAuth",
		accessOpenai: "OpenAI API",
		codexModel: "Codex model alias",
		codexModelPlaceholder: "gpt-image-2.5",
		codexModelLine: "Leave blank for gpt-image-2.5.",
		model: "Model",
		modelFlare: "gpt-image-2.6-flare",
		modelSunburst: "gpt-image-2.6-sunburst",
		quality: "Quality",
		complexity: "Complexity",
		complexityLine:
			"Planning effort. High is the API default; lower values favour speed.",
		qualityAuto: "auto",
		qualityLow: "low",
		qualityMedium: "medium",
		qualityHigh: "high",
		qualityXhigh: "xhigh",
		qualityMax: "max",
		complexityLow: "low",
		complexityMedium: "medium",
		complexityHigh: "high",
		codexNote:
			"Codex OAuth generates and edits PNG images through your Codex provider. Describe size and aspect ratio in the prompt.",
	},
});
