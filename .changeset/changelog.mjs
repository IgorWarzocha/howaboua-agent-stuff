import githubChangelog from "@changesets/changelog-github";

import { heading } from "../scripts/release-note-groups.mjs";

export default {
	...githubChangelog,
	async getReleaseLine(changeset, type, options) {
		const rendered = await githubChangelog.getReleaseLine(
			changeset,
			type,
			options,
		);
		const first = rendered.trimStart().split("\n", 1)[0];
		if (
			!first.startsWith("- - ") &&
			!heading.test(first.replace(/^- /, "").trimEnd())
		)
			return rendered;
		// These summaries already own their bullets; remove Changesets' outer list.
		return rendered.replace(/^(\s*)- /, "$1").replace(/^ {2}/gm, "");
	},
};
