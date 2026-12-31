import { existsSync, readFileSync } from "node:fs";
import { topics } from "./contents.mjs";
import { layout, slugify } from "./templates.mjs";
import { icon } from "./icons.mjs";
import catalog from "./catalog.json";
import { published, checkedOn } from "./releases.mjs";
import { resolve } from "node:path";

const esc = Bun.escapeHTML;
const releaseDate = new Date(checkedOn).toLocaleDateString("en-GB", {
	timeZone: "UTC",
	dateStyle: "long",
});
const hosts = {
	pi: "Terminal",
	roam: "Pi Roam",
	apps: "Apps",
	mcp: "MCP",
	skills: "Skills",
	cursor: "Cursor",
};

function source(item, path, index) {
	const dir = resolve(import.meta.dir, "..", path);
	const [group] = path.split("/");
	if (!hosts[group] || !existsSync(dir))
		throw new Error("Unknown project: " + path);
	const file = dir + "/package.json";
	const manifest = existsSync(file)
		? JSON.parse(readFileSync(file, "utf8"))
		: null;
	const version = published(path);
	const title = item.title;
	const id = slugify(title) + (index ? "-" + group : "");
	const slug =
		"package-" + slugify(manifest?.name?.replace(/^@howaboua\//, "") || path);
	const description = item.summary;
	return {
		item,
		group,
		path,
		name: manifest?.name,
		manifest,
		version,
		slug,
		id,
		title,
		description,
		url: slug + ".html",
		host: hosts[group],
	};
}

export const packages = catalog
	.toSorted((a, b) => a.title.localeCompare(b.title, "en"))
	.flatMap((item) =>
		item.paths.map((path, index) => source(item, path, index)),
	);

export function releaseLabel({ host, version }) {
	return host + " · " + (version ? "Published " + esc(version) : "From source");
}

export function chapterVersions(slug, related, markdown) {
	const commands = new Set(markdown.match(/@howaboua\/[\w-]+/g) ?? []);
	const extras = {
		context: ["Agent Comms", "Codex Provider"],
		browser: ["Guardian"],
	};
	const rows = [];
	let label;
	for (const project of packages) {
		const { item } = project;
		const installed = commands.delete(project.name);
		if (installed && !project.version)
			throw new Error(slug + ": unpublished install " + project.name);
		if (
			!installed &&
			!related.includes(project) &&
			!extras[slug]?.includes(item.title)
		)
			continue;
		label = releaseLabel(project);
		rows.push(
			`<li><a href="${project.url}">${esc(item.title)}</a> · ${label}</li>`,
		);
	}
	if (commands.size)
		throw new Error(slug + ": unknown installs " + [...commands].join(", "));
	if (!rows.length) throw new Error("No projects for " + slug);
	return `<details class="versions"><summary>${rows.length === 1 ? label : "Tools and versions"}</summary>
	Published versions as of ${releaseDate}. Steps marked “In development” need the development version, even if the version numbers match.
	<ul>${rows.join("")}</ul></details>`;
}

export function directory() {
	const rows = packages.map((project) => {
		const { title, description, item, id, group, name, url } = project;
		if (item.chapter && !topics[item.chapter])
			throw new Error("Missing chapter for " + title);
		return `<a class="package-row" id="${id}" href="${url}" data-names="${esc(name ?? "")}" data-host="${group}">
			<span><strong>${esc(title)}</strong><span>${releaseLabel(project)}</span></span>
			<span>${esc(description)}</span>${icon("arrow")}</a>`;
	});
	const description =
		"Browse package documentation, installation commands and release history.";
	return layout({
		slug: "directory",
		title: "Tool directory",
		description,
		body: `
    <section class="directory">
    <h1>Tool directory</h1>
    <p>Published versions as of ${releaseDate}. Choose a tool for its guide, installation instructions and changelog.</p>
    <div class="filters" hidden>
      <label>${icon("search")}<input type="search" aria-label="Filter tools" placeholder="Filter tools"></label>
      <select aria-label="Filter by platform">
        <option value="">All platforms</option>
        ${Object.entries(hosts)
					.map(([value, title]) => `<option value="${value}">${title}</option>`)
					.join("")}
      </select>
      <span role="status"></span>
    </div>
    ${rows.join("")}
    </section>`,
	});
}
