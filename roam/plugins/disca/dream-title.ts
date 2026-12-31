/** Only the heading, never body text, travels into the waking conversation. */
export function dreamTitle(markdown: string) {
	const heading = markdown.match(/^# +(.+)$/m)?.[1] ?? "";
	return Array.from(heading.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim())
		.slice(0, 70)
		.join("");
}
