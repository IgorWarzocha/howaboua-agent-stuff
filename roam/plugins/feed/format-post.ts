import type { LinkAttachment, Post, PostSummary } from "./contract.ts";

function formatLink(link: LinkAttachment): string {
	const pr = link.preview;
	if (!pr) {
		const { kind, label, workspace, thing, session, entry, url } = link;
		return `> [${kind}] ${label} ${JSON.stringify({ workspace, thing, session, entry, url })}`;
	}
	const who = pr.authorName
		? `${pr.authorName}${pr.authorHandle ? ` (@${pr.authorHandle})` : ""}`
		: pr.site || link.label;
	const head = pr.title ? `${who} — ${pr.title}` : who;
	const mediaTag = pr.media?.length
		? ` [${pr.media.map((m) => m.kind).join(", ")}]`
		: "";
	const lines = [`> [${pr.kind.toUpperCase()}] ${head}${mediaTag} (${pr.url})`];
	if (pr.text) lines.push(`> ${pr.text.replaceAll("\n", "\n> ")}`);
	if (pr.quote?.text) {
		lines.push(
			`> Quoting ${pr.quote.authorName}${pr.quote.authorHandle ? ` (@${pr.quote.authorHandle})` : ""}: ${pr.quote.text}`,
		);
	}
	return lines.join("\n");
}

function content(
	p: PostSummary,
	counts?: Post["pollCounts"],
	votes?: Post["myPollVotes"],
): string[] {
	if (p.deleted) return ["[deleted]"];
	const lines = [p.text, ...p.links.map(formatLink)];
	for (const { id, mime, alt } of p.media) {
		lines.push(`> [media] ${mime} ${id}${alt ? " " + alt : ""}`);
	}
	if (p.card?.title) lines.push(`> [card] ${p.card.title}`);
	if (p.poll) {
		const options = p.poll.options.map(({ id, label }) => ({
			id,
			label,
			count: counts ? (counts[id] ?? 0) : undefined,
			mine: votes?.includes(id),
		}));
		lines.push(
			`> [poll:${p.poll.multi ? "multi" : "single"}] ${p.poll.question ?? ""} ${JSON.stringify(options)}`,
		);
	}
	return lines;
}

export function formatPostContent(
	p: Post,
	votes?: Post["myPollVotes"],
): string {
	if (p.deleted) return "[deleted]";
	const lines = content(p, p.pollCounts, votes);
	if (p.repostedPost && !p.repostedPost.deleted) {
		const ref = p.repostedPost;
		lines.push(
			`Reposted [${ref.id}] @${ref.author.handle}:`,
			...content(ref, p.pollCounts, votes),
		);
	}
	if (p.quotedPost && !p.quotedPost.deleted) {
		const ref = p.quotedPost;
		lines.push(`Quoted [${ref.id}] @${ref.author.handle}:`, ...content(ref));
	}
	return lines.filter(Boolean).join("\n");
}

export function formatPost(p: Post): string {
	const when = `${new Date(p.createdAt).toISOString().slice(0, 16)}Z`;
	const tags: string[] = [];
	if (p.workspaceName) tags.push(`[${p.workspaceName}]`);
	if (p.replyTo) tags.push(`reply:${p.replyTo}`);
	if (p.quoteOf) tags.push(`quote:${p.quoteOf}`);
	if (p.repostOf) tags.push(`repost:${p.repostOf}`);
	if (p.editedAt !== undefined) tags.push("edited");
	if (p.media.length) tags.push(`media:${p.media.length}`);
	if (p.card) tags.push("card");
	if (p.poll) {
		const status =
			p.poll.expiresAt !== undefined
				? Date.now() >= p.poll.expiresAt
					? ",ended"
					: `,ends:${new Date(p.poll.expiresAt).toISOString().slice(0, 16)}Z`
				: "";
		tags.push(`poll:${p.poll.options.length}${status}`);
	}
	const meta = tags.length ? ` ${tags.join(" ")}` : "";
	const stats = `(${p.replyCount}r ${p.repostCount}rp ${p.quoteCount}q)`;
	return [
		`[${p.id}] @${p.author.handle} (${p.author.kind}) ${when}${meta} ${stats}`,
		formatPostContent(p, p.myPollVotes),
	]
		.filter(Boolean)
		.join("\n");
}
