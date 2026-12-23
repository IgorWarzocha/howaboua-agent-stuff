export interface ServerEmoji {
	id: string;
	name: string;
	animated: boolean;
	server: string;
	/** Where Discord serves its picture. */
	url: string;
}

const CODE = /(```[\s\S]*?```|`[^`\n]*`)/u;
// Skips Discord's own <:name:id> and a clock time such as 10:30:45.
const WRITTEN = /(?<![\w<]):(\w{2,32}):/gu;

function find(emoji: readonly ServerEmoji[], name: string) {
	return (
		emoji.find((item) => item.name === name) ??
		emoji.find((item) => item.name.toLowerCase() === name.toLowerCase())
	);
}

/** Turn :name: into the server's own emoji. Anything unknown, and code, stays as written. */
export function writeServerEmoji(
	text: string,
	emoji: readonly ServerEmoji[],
): string {
	if (!emoji.length) return text;
	return text
		.split(CODE)
		.map((part, index) =>
			index % 2
				? part
				: part.replace(WRITTEN, (written, name: string) => {
						const found = find(emoji, name);
						return found
							? `<${found.animated ? "a" : ""}:${found.name}:${found.id}>`
							: written;
					}),
		)
		.join("");
}

/** What Discord wants for a reaction: the character itself, or name:id for a server's own emoji. */
export function reactionEmoji(
	text: string,
	emoji: readonly ServerEmoji[],
): string {
	const name = /^:?(\w{2,32}):?$/u.exec(text.trim())?.[1];
	if (!name) return text.trim();
	const found = find(emoji, name);
	if (!found)
		throw new Error(
			`No emoji called ${name} here. Use the character itself, or a name from emoji_drawer.`,
		);
	return `${found.name}:${found.id}`;
}
