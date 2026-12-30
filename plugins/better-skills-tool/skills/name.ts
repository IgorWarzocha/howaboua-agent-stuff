/** A skill's name as agents type it and as its folder is called. */
export const skillName = (title: string) =>
	title
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-|-$/gu, "") || "skill";
