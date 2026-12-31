import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { repo, site, slugify } from "./templates.mjs";

const root = resolve(import.meta.dir, "..");
const raw = repo.replace("github.com", "raw.githubusercontent.com") + "/dev/";

const wire = [
	"Codex Wire is a library for Pi extension authors. You don't need to install it in Pi. [Codex Provider](../codex-provider) and [Pi Codex Conversion](../codex-conversion) already include it as a dependency.",
	"## Use it in an extension",
	"To pass developer instructions to a model or coordinate how Pi shortens a long conversation, add the library to your extension project:",
	"```sh\nnpm install @howaboua/pi-codex-wire\n```",
	"Import the part you need, such as `@howaboua/pi-codex-wire/developer-delivery` for instructions or `@howaboua/pi-codex-wire/compaction` for context management. The [package manifest](./package.json) lists the entry points. Each comes with TypeScript declarations.",
].join("\n\n");

function destination(value, path, urls, reference, image = false) {
	if (value.startsWith("#")) return value;
	if (value.startsWith(site)) return value.slice(site.length) || "index.html";
	// Some READMEs use absolute GitHub links so they also work on npm.
	let relative = value;
	if (value.startsWith(repo + "/")) {
		const match = value
			.slice(repo.length)
			.match(/^\/(?:tree|blob)\/(?:main|dev)(\/.*)$/);
		if (!match) return value;
		relative = match[1];
	}
	const target = new URL(relative, "https://source.invalid/" + path + "/");
	if (target.origin !== "https://source.invalid") return value;
	const file = target.pathname.slice(1).replace(/\/$/, "");
	const page = urls.get(file) ?? urls.get(file.replace(/\/README\.md$/, ""));
	const suffix = target.search + target.hash;
	if (page && !image) return page + suffix;
	const info = statSync(resolve(root, decodeURIComponent(file)));
	if (image) return raw + file + suffix;
	if (reference) {
		const doc = info.isDirectory() ? file + "/README.md" : file;
		if (doc.endsWith(".md") && existsSync(resolve(root, doc))) {
			const url = reference(doc);
			if (url) return url + suffix;
		}
	}
	return (
		repo + (info.isDirectory() ? "/tree/dev/" : "/blob/dev/") + file + suffix
	);
}

function render(markdown, path, urls, reference) {
	const html = Bun.markdown.html(markdown, { headings: { ids: true } });
	let heading;
	return new HTMLRewriter()
		.on("h1", { element: (el) => el.remove() })
		.on("h2, h3, h4", {
			element(el) {
				heading = el.getAttribute("id");
			},
		})
		.on("a[href]", {
			element(el) {
				const href = el.getAttribute("href");
				el.setAttribute("href", destination(href, path, urls, reference));
			},
		})
		.on("img[src]", {
			element(el) {
				el.setAttribute(
					"src",
					destination(el.getAttribute("src"), path, urls, null, true),
				);
			},
		})
		.on("table", {
			element(el) {
				const name = heading
					? 'aria-labelledby="' + Bun.escapeHTML(heading) + '"'
					: 'aria-label="Reference table"';
				el.before(
					'<div class="table-wrapper" tabindex="0" role="region" ' + name + ">",
					{ html: true },
				);
				el.after("</div>", { html: true });
			},
		})
		.transform(html);
}

function guideSource({ path, slug, group, description }) {
	if (path === "pi/extensions/codex-wire") return wire;
	const markdown = readFileSync(resolve(root, path, "README.md"), "utf8")
		.replace("[dev ZIP]", "[development version (ZIP)]")
		.replace(
			"install or switch Bots to the same dev folder",
			"use the development version of Bots from the same folder",
		);
	if (group === "cursor") {
		// Keep the skill lists, not the instructions for submitting plugins to Cursor.
		const skills = markdown.match(/^## Skills\n[\s\S]*?(?=^## Install$)/m)?.[0];
		if (!skills) throw new Error("Missing Cursor skills in " + path);
		return [
			description,
			"## Install",
			`[Install the local plugin](${site}${slug}-dev.html) and reload Cursor.`,
			skills.replace(/^Cursor discovers .*\n/m, ""),
		].join("\n\n");
	}
	if (path === "roam/plugins/vault")
		return markdown
			.replace(/^[\s\S]*?(?=^## Install$)/m, description + "\n\n")
			.replace(
				/^No separate LSP binary.*$/m,
				"Vault finds the Roam documents you can access. You don't need a separate database.",
			)
			.replace(
				/^Vault keeps a stateful[\s\S]*?(?=^## Settings$)/m,
				"[See how Vault performs with 500 and 2,000 notes](./docs/benchmarks.md).\n\n",
			)
			.replace(/^- To rebuild .*$/m, "");
	if (path === "pi/extensions/pulses")
		return markdown.replace(
			/^This is a private,[\s\S]*?(?=^## Define a routine$)/m,
			`## Install\n\n[Install the development version](${site}${slug}-dev.html) in terminal Pi. You can write routines straight away. To run them, connect a worker service such as [Shepherdr](../shepherdr) with Herdr. Restart Pi after installation.\n\n`,
		);
	return markdown;
}

export function packageDocuments(project, urls) {
	const references = new Map();
	const { path, slug } = project;
	const markdown = guideSource(project);
	let docs = render(markdown, path, urls, (file) => {
		if (!file.startsWith(path + "/")) return;
		if (file === path + "/CHANGELOG.md") return slug + "-main.html";
		if (file.endsWith("-CHANGELOG.md")) return;
		const relative = file
			.slice(path.length + 1)
			.replace(/(\/README)?\.md$/, "");
		const url = slug + "-ref-" + slugify(relative) + ".html";
		references.set(file, url);
		return url;
	});
	// Keep links to the old installation heading working.
	if (path === "pi/extensions/pulses")
		docs = docs.replace('id="install"', 'id="run-from-a-checkout"');

	const links = new Map(urls);
	for (const [path, url] of references) {
		links.set(path, url);
		if (path.endsWith("/README.md")) links.set(dirname(path), url);
	}
	const pages = Array.from(references, ([path, url]) => {
		const markdown = readFileSync(resolve(root, path), "utf8").replace(
			/^---\n[\s\S]*?\n---\n/,
			"",
		);
		const title =
			markdown.match(/^# (.+)$/m)?.[1] ??
			(basename(path) === "SKILL.md"
				? "Agent setup instructions"
				: basename(path, ".md"));
		const html = render(markdown, dirname(path), links);
		return { path, url, title, html };
	});
	return { docs, references: pages };
}
