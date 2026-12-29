// Safe Obsidian-flavored Markdown renderer with clickable [[wikilinks]], live ![[embeds]], ^block-ids, #tags, callouts, tables, and task lists.
import { Fragment, type ReactNode, useEffect, useMemo, useState } from "react";
import type { EmbedResult, OutgoingLink } from "../contract.ts";
import { parseFrontmatter } from "../markdown.ts";
import styles from "./vault.module.css";

export function slugifyAnchor(text: string): string {
	return (
		text
			.toLowerCase()
			.replace(/[^a-z0-9\s-]/g, "")
			.trim()
			.replace(/\s+/g, "-") || "section"
	);
}

export type EmbedResolver = (
	targetRaw: string,
	subpath: string,
	subpathKind: "none" | "heading" | "block",
	fromNoteId?: string,
) => Promise<EmbedResult>;

type OpenLinkHandler = (
	targetRaw: string,
	targetId: string | null,
	subpath?: string,
	fromNoteId?: string,
) => void;

interface MarkdownViewProps {
	readonly revision?: number;
	readonly content: string;
	readonly outgoing?: readonly OutgoingLink[];
	readonly onOpenLink?: OpenLinkHandler;
	readonly onSelectTag?: (tag: string) => void;
	readonly resolveEmbed?: EmbedResolver;
	readonly embedDepth?: number;
}

type Block =
	| { kind: "heading"; level: number; text: string; slug: string }
	| { kind: "code"; lang: string; code: string }
	| { kind: "callout"; variant: string; title: string; lines: string[] }
	| { kind: "blockquote"; lines: string[] }
	| { kind: "hr" }
	| {
			kind: "list";
			ordered: boolean;
			items: { text: string; checked?: boolean }[];
	  }
	| { kind: "table"; headers: string[]; rows: string[][] }
	| {
			kind: "embed";
			raw: string;
			target: string;
			subpath: string;
			subpathKind: "none" | "heading" | "block";
	  }
	| { kind: "paragraph"; text: string };

function parseBlocks(body: string): Block[] {
	const lines = body.split("\n");
	const blocks: Block[] = [];
	const seenSlugs = new Map<string, number>();
	let i = 0;

	const makeSlug = (text: string) => {
		const base =
			text
				.toLowerCase()
				.replace(/[^a-z0-9\s-]/g, "")
				.trim()
				.replace(/\s+/g, "-") || "section";
		const count = seenSlugs.get(base) ?? 0;
		seenSlugs.set(base, count + 1);
		return count === 0 ? base : `${base}-${count}`;
	};

	while (i < lines.length) {
		const line = lines[i] ?? "";
		if (!line.trim()) {
			i++;
			continue;
		}

		// Fenced code block
		const fence = /^(`{3,}|~{3,})\s*([^\s]*)/.exec(line.trim());
		if (fence) {
			const marker = fence[1]![0]!;
			const lang = fence[2] ?? "";
			const codeLines: string[] = [];
			i++;
			while (
				i < lines.length &&
				!lines[i]!.trim().startsWith(marker.repeat(3))
			) {
				codeLines.push(lines[i]!);
				i++;
			}
			if (i < lines.length) i++;
			blocks.push({ kind: "code", lang, code: codeLines.join("\n") });
			continue;
		}

		// Heading
		const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
		if (heading) {
			const text = heading[2]!.trim();
			blocks.push({
				kind: "heading",
				level: heading[1]!.length,
				text,
				slug: makeSlug(text),
			});
			i++;
			continue;
		}

		// Horizontal rule
		if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
			blocks.push({ kind: "hr" });
			i++;
			continue;
		}

		// Standalone Obsidian transclusion embed: ![[Target]], ![[Target#Heading]], ![[Target#^block]]
		const embedMatch = /^!\[\[([^\]\n]+)\]\]\s*$/.exec(line.trim());
		if (embedMatch) {
			const inner = embedMatch[1]!.trim();
			const pipeIdx = inner.indexOf("|");
			const left = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
			const hashIdx = left.indexOf("#");
			const target = (hashIdx >= 0 ? left.slice(0, hashIdx) : left).trim();
			const rawSub = hashIdx >= 0 ? left.slice(hashIdx + 1).trim() : "";
			const subpathKind: "none" | "heading" | "block" =
				rawSub.startsWith("^") && rawSub.length > 1
					? "block"
					: rawSub
						? "heading"
						: "none";
			const subpath = subpathKind === "block" ? rawSub.slice(1) : rawSub;
			blocks.push({ kind: "embed", raw: inner, target, subpath, subpathKind });
			i++;
			continue;
		}

		// Callout or blockquote
		if (line.trimStart().startsWith(">")) {
			const quoteLines: string[] = [];
			while (i < lines.length && (lines[i] ?? "").trimStart().startsWith(">")) {
				quoteLines.push(lines[i]!.replace(/^\s*>\s?/, ""));
				i++;
			}
			const first = quoteLines[0] ?? "";
			const callout = /^\[!([A-Za-z]+)\]\s*(.*)$/.exec(first.trim());
			if (callout) {
				const variant = callout[1]!.toLowerCase();
				const title = callout[2]?.trim() || callout[1]!.toUpperCase();
				blocks.push({
					kind: "callout",
					variant,
					title,
					lines: quoteLines.slice(1),
				});
			} else {
				blocks.push({ kind: "blockquote", lines: quoteLines });
			}
			continue;
		}

		// Markdown table
		if (
			line.includes("|") &&
			i + 1 < lines.length &&
			/^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]!)
		) {
			const splitRow = (raw: string) =>
				raw
					.trim()
					.replace(/^\||\|$/g, "")
					.split("|")
					.map((c) => c.trim());
			const headers = splitRow(line);
			i += 2;
			const rows: string[][] = [];
			while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) {
				rows.push(splitRow(lines[i]!));
				i++;
			}
			blocks.push({ kind: "table", headers, rows });
			continue;
		}

		// Unordered or ordered list
		const ulMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
		const olMatch = /^\s*\d+\.\s+(.*)$/.exec(line);
		if (ulMatch || olMatch) {
			const ordered = Boolean(olMatch);
			const items: { text: string; checked?: boolean }[] = [];
			while (i < lines.length) {
				const m = ordered
					? /^\s*\d+\.\s+(.*)$/.exec(lines[i]!)
					: /^\s*[-*+]\s+(.*)$/.exec(lines[i]!);
				if (!m) break;
				const rawItem = m[1]!;
				const task = /^\[([ xX])\]\s+(.*)$/.exec(rawItem);
				if (task) {
					items.push({
						text: task[2]!,
						checked: task[1]!.toLowerCase() === "x",
					});
				} else {
					items.push({ text: rawItem });
				}
				i++;
			}
			blocks.push({ kind: "list", ordered, items });
			continue;
		}

		// Paragraph
		const paraLines: string[] = [line];
		i++;
		while (
			i < lines.length &&
			lines[i]!.trim() &&
			!/^(#{1,6}\s|```|~~~|>|\s*[-*+]\s|\s*\d+\.\s|!\[\[[^\]\n]+\]\]\s*$|(\*{3,}|-{3,}|_{3,})\s*$)/.test(
				lines[i]!,
			)
		) {
			paraLines.push(lines[i]!);
			i++;
		}
		blocks.push({ kind: "paragraph", text: paraLines.join("\n") });
	}

	return blocks;
}

const INLINE_TOKEN =
	/(!?\[\[[^\]\n]+\]\]|`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]\n]+\]\([^)\s]+\)|(?:^|(?<=[\s([{-]))#[A-Za-z][A-Za-z0-9/_-]{0,63}\b)/g;

function renderInline(
	text: string,
	resolvedMap: ReadonlyMap<string, OutgoingLink>,
	onOpenLink?: OpenLinkHandler,
	onSelectTag?: (tag: string) => void,
): ReactNode[] {
	const nodes: ReactNode[] = [];
	let lastIndex = 0;
	let key = 0;

	for (const match of text.matchAll(INLINE_TOKEN)) {
		const index = match.index ?? 0;
		const token = match[0]!;
		if (index > lastIndex) {
			nodes.push(text.slice(lastIndex, index));
		}

		if (token.startsWith("[[") || token.startsWith("![[")) {
			const inner = token
				.replace(/^!?\[\[/, "")
				.replace(/\]\]$/, "")
				.trim();
			const pipeIdx = inner.indexOf("|");
			const targetPart = (
				pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner
			).trim();
			const alias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : undefined;
			const hashIdx = targetPart.indexOf("#");
			const target = (
				hashIdx >= 0 ? targetPart.slice(0, hashIdx) : targetPart
			).trim();
			const subpathRaw =
				hashIdx >= 0 ? targetPart.slice(hashIdx + 1).trim() : "";
			const subpath = subpathRaw || undefined;
			if (!target && !subpath) {
				nodes.push(token);
				lastIndex = index + token.length;
				continue;
			}
			const isSameNote = !target && Boolean(subpath);
			const linkInfo = target
				? resolvedMap.get(target.toLowerCase())
				: undefined;
			const resolved = isSameNote || (linkInfo?.resolved ?? false);
			const display = alias
				? alias
				: isSameNote
					? `#${subpath}`
					: subpath
						? `${linkInfo?.targetTitle || target}#${subpath}`
						: linkInfo?.targetTitle || target;
			const title = isSameNote
				? `Jump to #${subpath}`
				: resolved
					? `${linkInfo?.targetPath ?? target}${subpath ? `#${subpath}` : ""}`
					: `Create "${target}"`;
			nodes.push(
				<button
					className={
						resolved ? styles["wikiLink"] : styles["wikiLinkUnresolved"]
					}
					key={key++}
					onClick={() =>
						onOpenLink?.(
							target,
							isSameNote ? null : (linkInfo?.targetId ?? null),
							subpath,
						)
					}
					title={title}
					type="button"
				>
					{display}
				</button>,
			);
		} else if (token.startsWith("`")) {
			nodes.push(
				<code className={styles["inlineCode"]} key={key++}>
					{token.slice(1, -1)}
				</code>,
			);
		} else if (token.startsWith("**")) {
			nodes.push(
				<strong key={key++}>
					{renderInline(
						token.slice(2, -2),
						resolvedMap,
						onOpenLink,
						onSelectTag,
					)}
				</strong>,
			);
		} else if (token.startsWith("~~")) {
			nodes.push(<del key={key++}>{token.slice(2, -2)}</del>);
		} else if (token.startsWith("*")) {
			nodes.push(
				<em key={key++}>
					{renderInline(
						token.slice(1, -1),
						resolvedMap,
						onOpenLink,
						onSelectTag,
					)}
				</em>,
			);
		} else if (token.startsWith("[")) {
			const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
			if (m) {
				const label = m[1]!;
				const href = m[2]!;
				if (/^(https?:|mailto:)/i.test(href)) {
					nodes.push(
						<a
							className={styles["externalLink"]}
							href={href}
							key={key++}
							rel="noreferrer noopener"
							target="_blank"
						>
							{label}
						</a>,
					);
				} else if (/\.(md|markdown|txt)(#.*)?$/i.test(href)) {
					const hashIdx = href.indexOf("#");
					const target = (hashIdx >= 0 ? href.slice(0, hashIdx) : href).trim();
					const subpath =
						hashIdx >= 0
							? href.slice(hashIdx + 1).trim() || undefined
							: undefined;
					const linkInfo = resolvedMap.get(target.toLowerCase());
					const resolved = linkInfo?.resolved ?? false;
					nodes.push(
						<button
							className={
								resolved ? styles["wikiLink"] : styles["wikiLinkUnresolved"]
							}
							key={key++}
							onClick={() =>
								onOpenLink?.(target, linkInfo?.targetId ?? null, subpath)
							}
							type="button"
						>
							{label}
						</button>,
					);
				} else {
					nodes.push(token);
				}
			}
		} else if (token.startsWith("#")) {
			const tag = token.slice(1).toLowerCase();
			nodes.push(
				<button
					className={styles["inlineTag"]}
					key={key++}
					onClick={() => onSelectTag?.(tag)}
					type="button"
				>
					#{tag}
				</button>,
			);
		} else {
			nodes.push(token);
		}
		lastIndex = index + token.length;
	}

	if (lastIndex < text.length) {
		nodes.push(text.slice(lastIndex));
	}
	return nodes;
}

function EmbedCard({
	revision,
	target,
	subpath,
	subpathKind,
	raw,
	resolveEmbed,
	onOpenLink,
	onSelectTag,
	embedDepth,
}: {
	readonly target: string;
	readonly subpath: string;
	readonly subpathKind: "none" | "heading" | "block";
	readonly raw: string;
	readonly resolveEmbed?: EmbedResolver;
	readonly revision: number;
	readonly onOpenLink?: OpenLinkHandler;
	readonly onSelectTag?: (tag: string) => void;
	readonly embedDepth: number;
}) {
	const [result, setResult] = useState<EmbedResult | null>(null);
	const embeddedNoteId = result?.noteId ?? undefined;

	useEffect(() => {
		if (!resolveEmbed || embedDepth >= 2) return;
		let cancelled = false;
		void resolveEmbed(target, subpath, subpathKind)
			.then((res) => {
				if (!cancelled) setResult(res);
			})
			.catch(() => {
				if (!cancelled) {
					setResult({
						found: false,
						noteId: null,
						title: raw,
						path: null,
						spaceName: null,
						markdown: "",
					});
				}
			});
		return () => {
			cancelled = true;
		};
	}, [embedDepth, raw, resolveEmbed, revision, subpath, subpathKind, target]);

	// Nested embeds & links resolve relative to the embedded note rather than the outer note.
	const nestedResolveEmbed = useMemo<EmbedResolver | undefined>(() => {
		if (!resolveEmbed) return undefined;
		return (t, s, k, fromId) => resolveEmbed(t, s, k, fromId ?? embeddedNoteId);
	}, [embeddedNoteId, resolveEmbed]);

	const nestedOpenLink = useMemo<OpenLinkHandler | undefined>(() => {
		if (!onOpenLink) return undefined;
		return (t, id, sub, fromId) =>
			onOpenLink(t, id, sub, fromId ?? embeddedNoteId);
	}, [embeddedNoteId, onOpenLink]);

	if (!resolveEmbed || embedDepth >= 2) {
		return (
			<button
				className={styles["wikiLink"]}
				onClick={() => onOpenLink?.(target, null, subpath || undefined)}
				type="button"
			>
				![[{raw}]]
			</button>
		);
	}

	return (
		<aside className={styles["embedCard"]}>
			<div className={styles["embedHeader"]}>
				<button
					className={styles["embedTitleBtn"]}
					onClick={() =>
						onOpenLink?.(target, result?.noteId ?? null, subpath || undefined)
					}
					type="button"
				>
					{result?.title || raw}
				</button>
				{result?.spaceName ? (
					<span className={styles["embedMeta"]}>{result.spaceName}</span>
				) : null}
			</div>
			<div className={styles["embedBody"]}>
				{result === null ? (
					<span className={styles["mutedLine"]}>Loading embed…</span>
				) : result.found ? (
					<MarkdownView
						revision={revision}
						content={result.markdown}
						embedDepth={embedDepth + 1}
						{...(nestedOpenLink ? { onOpenLink: nestedOpenLink } : {})}
						{...(onSelectTag ? { onSelectTag } : {})}
						{...(nestedResolveEmbed
							? { resolveEmbed: nestedResolveEmbed }
							: {})}
					/>
				) : (
					<span className={styles["mutedLine"]}>
						Embedded target not found: {raw}
					</span>
				)}
			</div>
		</aside>
	);
}

function renderWithBlockAnchor(
	text: string,
	resolvedMap: ReadonlyMap<string, OutgoingLink>,
	onOpenLink?: OpenLinkHandler,
	onSelectTag?: (tag: string) => void,
): ReactNode {
	const m = /\s+\^([A-Za-z0-9_-]+)\s*$/.exec(text);
	if (!m) {
		return renderInline(text, resolvedMap, onOpenLink, onSelectTag);
	}
	const body = text.slice(0, m.index);
	const blockId = m[1]!;
	const blockKey = blockId.toLowerCase();
	return (
		<>
			{renderInline(body, resolvedMap, onOpenLink, onSelectTag)}{" "}
			<span
				className={styles["blockAnchorBadge"]}
				data-vault-block={blockKey}
				id={`block-${blockKey}`}
			>
				^{blockId}
			</span>
		</>
	);
}

export function MarkdownView({
	revision = 0,
	content,
	outgoing,
	onOpenLink,
	onSelectTag,
	resolveEmbed,
	embedDepth = 0,
}: MarkdownViewProps) {
	const { blocks, resolvedMap } = useMemo(() => {
		const fm = parseFrontmatter(content);
		const map = new Map<string, OutgoingLink>();
		for (const link of outgoing ?? []) {
			map.set(link.targetRaw.toLowerCase(), link);
		}
		return { blocks: parseBlocks(fm.body), resolvedMap: map };
	}, [content, outgoing]);

	return (
		<div className={styles["markdownBody"]}>
			{blocks.map((block, idx) => {
				switch (block.kind) {
					case "heading": {
						const contentNode = renderInline(
							block.text,
							resolvedMap,
							onOpenLink,
							onSelectTag,
						);
						if (block.level === 1) {
							return (
								<h1 id={block.slug} key={idx}>
									{contentNode}
								</h1>
							);
						}
						if (block.level === 2) {
							return (
								<h2 id={block.slug} key={idx}>
									{contentNode}
								</h2>
							);
						}
						if (block.level === 3) {
							return (
								<h3 id={block.slug} key={idx}>
									{contentNode}
								</h3>
							);
						}
						return (
							<h4 id={block.slug} key={idx}>
								{contentNode}
							</h4>
						);
					}
					case "code":
						return (
							<pre className={styles["codeBlock"]} key={idx}>
								{block.lang ? (
									<span className={styles["codeLang"]}>{block.lang}</span>
								) : null}
								<code>{block.code}</code>
							</pre>
						);
					case "callout":
						return (
							<aside
								className={styles["callout"]}
								data-callout={block.variant}
								key={idx}
							>
								<div className={styles["calloutTitle"]}>{block.title}</div>
								<div className={styles["calloutBody"]}>
									{block.lines.map((l, li) => (
										<p key={li}>
											{renderInline(l, resolvedMap, onOpenLink, onSelectTag)}
										</p>
									))}
								</div>
							</aside>
						);
					case "blockquote":
						return (
							<blockquote className={styles["blockquote"]} key={idx}>
								{block.lines.map((l, li) => (
									<p key={li}>
										{renderInline(l, resolvedMap, onOpenLink, onSelectTag)}
									</p>
								))}
							</blockquote>
						);
					case "hr":
						return <hr className={styles["hr"]} key={idx} />;
					case "embed":
						return (
							<EmbedCard
								revision={revision}
								embedDepth={embedDepth}
								key={`${block.raw}-${idx}`}
								{...(onOpenLink ? { onOpenLink } : {})}
								{...(onSelectTag ? { onSelectTag } : {})}
								raw={block.raw}
								{...(resolveEmbed ? { resolveEmbed } : {})}
								subpath={block.subpath}
								subpathKind={block.subpathKind}
								target={block.target}
							/>
						);
					case "list": {
						const ListTag = block.ordered ? "ol" : "ul";
						return (
							<ListTag className={styles["mdList"]} key={idx}>
								{block.items.map((item, li) => (
									<li key={li}>
										{item.checked !== undefined ? (
											<input
												checked={item.checked}
												className={styles["taskBox"]}
												readOnly
												type="checkbox"
											/>
										) : null}
										<span>
											{renderWithBlockAnchor(
												item.text,
												resolvedMap,
												onOpenLink,
												onSelectTag,
											)}
										</span>
									</li>
								))}
							</ListTag>
						);
					}
					case "table":
						return (
							<div className={styles["tableWrap"]} key={idx}>
								<table className={styles["mdTable"]}>
									<thead>
										<tr>
											{block.headers.map((h, hi) => (
												<th key={hi}>
													{renderInline(
														h,
														resolvedMap,
														onOpenLink,
														onSelectTag,
													)}
												</th>
											))}
										</tr>
									</thead>
									<tbody>
										{block.rows.map((row, ri) => (
											<tr key={ri}>
												{row.map((cell, ci) => (
													<td key={ci}>
														{renderInline(
															cell,
															resolvedMap,
															onOpenLink,
															onSelectTag,
														)}
													</td>
												))}
											</tr>
										))}
									</tbody>
								</table>
							</div>
						);
					case "paragraph": {
						const parts = block.text.split("\n");
						return (
							<p key={idx}>
								{parts.map((part, pi) => (
									<Fragment key={pi}>
										{pi > 0 ? <br /> : null}
										{renderWithBlockAnchor(
											part,
											resolvedMap,
											onOpenLink,
											onSelectTag,
										)}
									</Fragment>
								))}
							</p>
						);
					}
				}
			})}
		</div>
	);
}
