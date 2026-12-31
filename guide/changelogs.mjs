import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { layout, repo, slugify } from "./templates.mjs";
import { mergeNotes } from "../scripts/release-note-groups.mjs";
import { indexWorkspaces } from "../scripts/workspace-dirs.mjs";
import catalog from "./catalog.json";

const esc = Bun.escapeHTML;
const { allWorkspaces } = indexWorkspaces(resolve(import.meta.dir, ".."));
const packageId = (name) => slugify(name.replace(/^@howaboua\//, ""));

function devChanges() {
	const entries = new Map();
	for (const file of readdirSync(".changeset").sort()) {
		if (!file.endsWith(".md") || file === "README.md") continue;
		const path = ".changeset/" + file;
		const text = readFileSync(path, "utf8").replaceAll("\r\n", "\n");
		const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
		if (!match) throw new Error("Invalid changeset: " + path);
		for (const name of Object.keys(Bun.YAML.parse(match[1]))) {
			const previous = entries.get(name);
			const body = previous ? mergeNotes([previous.body, match[2]]) : match[2];
			entries.set(name, { body, path });
		}
	}
	return entries;
}

// Read all release histories in one process, without fetching blobs in offline gates.
function mainChanges(paths) {
	const entries = new Map();
	const env = { ...process.env, GIT_NO_LAZY_FETCH: "1" };
	const ref = "refs/remotes/origin/main";
	const mainRoot = process.env.GUIDE_MAIN_ROOT;
	if (
		mainRoot ||
		!Bun.which("git") ||
		!Bun.spawnSync(["git", "rev-parse", "--verify", ref], { env }).success
	) {
		for (const path of paths) {
			const file = resolve(mainRoot ?? ".", path, "CHANGELOG.md");
			if (existsSync(file)) entries.set(path, readFileSync(file, "utf8"));
		}
		if (mainRoot && !entries.size)
			throw new Error("Missing main changelogs in " + mainRoot);
		return entries;
	}
	const input = paths
		.map((path) => ref + ":" + path + "/CHANGELOG.md\n")
		.join("");
	const result = Bun.spawnSync(["git", "cat-file", "--batch"], {
		env,
		stdin: Buffer.from(input),
	});
	if (!result.success) throw new Error(result.stderr.toString());
	// Git frames each blob with a header, byte count and trailing newline.
	const bytes = result.stdout;
	let offset = 0;
	for (const path of paths) {
		const end = bytes.indexOf(10, offset);
		const header = bytes.toString("utf8", offset, end);
		offset = end + 1;
		if (header.endsWith(" missing")) continue;
		const match = header.match(/^[\da-f]+ blob (\d+)$/);
		if (!match) throw new Error("Invalid changelog blob for " + path);
		const size = Number(match[1]);
		entries.set(path, bytes.toString("utf8", offset, offset + size));
		offset += size + 1;
	}
	return entries;
}

function notes(markdown, source) {
	const base = repo + "/blob/" + source;
	return Bun.markdown
		.html(markdown)
		.replace(
			/<p><strong>(FEATURES|CHANGES|FIXES|BREAKING)<\/strong><\/p>/g,
			(_, category) =>
				"<h3>" +
				{
					FEATURES: "New features",
					CHANGES: "Changes",
					FIXES: "Fixes",
					BREAKING: "Breaking changes",
				}[category] +
				"</h3>",
		)
		.replace(/<a href="([^"]*)"/g, (_, href) => {
			const url = new URL(href.replaceAll("&amp;", "&"), base);
			if (url.protocol === "http:") url.protocol = "https:";
			if (url.protocol !== "https:")
				throw new Error("Invalid changelog link in " + source + ": " + href);
			return `<a href="${esc(url.href)}"`;
		});
}

function history(path, markdown) {
	const source = "main/" + path + "/CHANGELOG.md";
	const sections = markdown.replaceAll("\r\n", "\n").split(/^## +/m).slice(1);
	// New packages have a title-only changelog until the first release.
	if (!sections.length && markdown.replace(/^# .*/, "").trim())
		throw new Error("Missing release heading: " + source);
	return sections
		.map((section, index) => {
			const [heading, ...lines] = section.split("\n");
			const version = esc(heading.trim().replace(/^\[|\]$/g, ""));
			const body = notes(lines.join("\n"), source);
			return index === 0
				? `<h2>${version}</h2>${body}`
				: `<details class="release"><summary>${version}</summary>${body}</details>`;
		})
		.join("\n");
}

export function packageChanges() {
	const paths = catalog.flatMap((item) => item.paths);
	const dev = devChanges();
	const main = mainChanges(paths);
	return new Map(
		paths.map((path) => {
			const name = allWorkspaces.get(path)?.pkg.name;
			const pending = dev.get(name);
			return [
				path,
				{
					dev: pending ? notes(pending.body, "dev/" + pending.path) : "",
					main: main.has(path) ? history(path, main.get(path)) : "",
				},
			];
		}),
	);
}

export function legacyChangelogs(pages, urls) {
	for (const branch of ["dev", "main"]) {
		const slug = branch === "dev" ? "changelog" : "changelog-main";
		const title = branch === "dev" ? "In development" : "Changelogs";
		const links = [];
		for (const item of catalog)
			for (const path of item.paths) {
				const url = urls.get(path);
				const name = allWorkspaces.get(path)?.pkg.name;
				if (!name) continue;
				const href = url.replace(/\.html$/, "-" + branch + ".html");
				links.push(
					`<li><a id="${packageId(name)}" href="${esc(href)}">${esc(item.title)}${item.paths.length > 1 ? (path.startsWith("roam/") ? " · Pi Roam" : " · Terminal") : ""}</a></li>`,
				);
			}
		pages.set(
			slug + ".html",
			layout({
				slug,
				title,
				description: title,
				body: `<section class="directory prose legacy"><h1>${title}</h1><ul>${links.sort().join("")}</ul></section>`,
			}),
		);
	}
}
