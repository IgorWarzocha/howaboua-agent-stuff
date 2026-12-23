/** The order people read them in. What each means: .pi/skills/pi-stuff-changesets/SKILL.md */
export const labels = ["BREAKING", "FEATURES", "FIXES"];
const heading = new RegExp(`^\\*\\*(${labels.join("|")})\\*\\*$`);

/** Splits a note into its labelled bullets. `other` is text without a label. */
export function parseNote(body) {
	const groups = Object.fromEntries(labels.map((label) => [label, []]));
	const other = [];
	let current = other;
	for (const line of body.trim().split("\n")) {
		const label = heading.exec(line.trim())?.[1];
		if (label) current = groups[label];
		else if (current === other || line.startsWith("- ")) current.push(line);
		else if (current.length > 0) current[current.length - 1] += "\n" + line;
	}
	for (const label of labels)
		groups[label] = groups[label].map((item) => item.slice(2).trim());
	return { groups, other: other.join("\n").trim() };
}

export function renderNote({ groups, other = "" }) {
	return [
		other,
		...labels
			.filter((label) => groups[label]?.length)
			.map(
				(label) =>
					`**${label}**\n\n${groups[label].map((item) => `- ${item}`).join("\n")}`,
			),
	]
		.filter(Boolean)
		.join("\n\n");
}

/** One note from several, each label once. */
export function mergeNotes(bodies) {
	const notes = [...new Set(bodies)].map(parseNote);
	return renderNote({
		groups: Object.fromEntries(
			labels.map((label) => [
				label,
				[...new Set(notes.flatMap(({ groups }) => groups[label]))],
			]),
		),
		other: [...new Set(notes.map(({ other }) => other).filter(Boolean))].join(
			"\n\n",
		),
	});
}

/** Why a note can't be released as it is, or undefined. */
export function noteProblem(body) {
	const { groups, other } = parseNote(body);
	if (/^\*\*First release\.\*\* /.test(other)) return undefined;
	if (other) return "has text without a label";
	if (!labels.some((label) => groups[label].length > 0)) return "is empty";
	return undefined;
}
