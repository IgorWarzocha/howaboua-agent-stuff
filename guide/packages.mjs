import { packages, releaseLabel } from "./directory.mjs";
import { layout, navItem, repo } from "./templates.mjs";
import { icon } from "./icons.mjs";
import { installation } from "./install.mjs";
import { topics } from "./contents.mjs";
import { packageDocuments } from "./package-docs.mjs";
import { packageChanges, legacyChangelogs } from "./changelogs.mjs";

const esc = Bun.escapeHTML;

export function localPackageLinks(html, urls) {
	return html.replace(
		/href="https:\/\/github\.com\/IgorWarzocha\/howaboua-agent-stuff\/tree\/dev\/([^"#]+)(#[^"]*)?"/g,
		(link, path, hash = "") => {
			const url = urls.get(path.replace(/\/$/, ""));
			return url ? `href="${url}${hash}"` : link;
		},
	);
}

function sidebar(project) {
	const peers = packages.filter((p) => p.group === project.group);
	return `<nav class="chapters" aria-label="Tools">
	<h2>${project.host}</h2>
	${peers.map((p) => navItem(p.url, esc(p.title), p === project)).join("")}</nav>`;
}

function outline(html) {
	const anchors = [];
	for (const [, id, title] of html.matchAll(
		/<h2 id="([^"]+)">([\s\S]*?)<\/h2>/g,
	)) {
		anchors.push(`<a href="#${id}">${title.replace(/<[^>]*>/g, "")}</a>`);
	}
	return `<nav class="outline" aria-label="On this page">
	${anchors.length ? "<h2>On this page</h2>" + anchors.join("") : ""}</nav>`;
}

function header(project, section) {
	const { url, slug, title, item, path } = project;
	const siblings = packages.filter((p) => p.item === item && p !== project);
	const other = siblings
		.map((p) => `<a href="${p.url}">${p.host} version ${icon("arrow")}</a>`)
		.join("");
	const walkthrough = item.chapter
		? `<a href="${item.chapter}.html">${topics[item.chapter]} ${icon("arrow")}</a>`
		: "";
	const tabs = [
		[url, "Guide"],
		[slug + "-main.html", "Changelog"],
		[slug + "-dev.html", "In development"],
	];
	return `<div class="package-meta"><a href="directory.html">Directory</a> / ${releaseLabel(project)}
	<a class="source" href="${repo}/tree/dev/${path}" title="View source on GitHub" aria-label="View source on GitHub">${icon("out")}</a></div>
	<h1>${esc(title)}</h1>
	<div class="package-related">${walkthrough}${other}</div>
	<nav class="package-tabs" aria-label="Tool pages">${tabs.map(([href, label]) => navItem(href, label, section === label)).join("")}</nav>`;
}

function pagesFor(project, notes, urls, chapterUrls) {
	const { slug, url } = project;
	const { docs, references } = packageDocuments(project, urls);
	for (const ref of references) {
		chapterUrls.set(ref.path, ref.url);
		chapterUrls.set(ref.path.replace(/\/README\.md$/, ""), ref.url);
	}
	return [
		{ url, title: "Guide", html: docs },
		{
			url: slug + "-main.html",
			title: "Changelog",
			empty: !project.version && !notes.main,
			install: project.version ? installation(project, false) : "",
			html: project.version
				? notes.main || "<p>No release notes yet.</p>"
				: `<p>This tool isn't on npm. <a href="${slug}-dev.html">See development install options</a>.</p>${notes.main}`,
		},
		{
			url: slug + "-dev.html",
			title: "In development",
			install: installation(project, true),
			html: notes.dev || "<p>No development notes yet.</p>",
		},
		...references,
	];
}

export function packagePages(pages, search, plain) {
	const changes = packageChanges();
	const urls = new Map(packages.map((project) => [project.path, project.url]));
	const chapterUrls = new Map(urls);
	for (const project of packages) {
		const { title, host, description, name, path } = project;
		const nav = sidebar(project);
		for (const page of pagesFor(
			project,
			changes.get(path),
			urls,
			chapterUrls,
		)) {
			const { url, html } = page;
			if (pages.has(url)) throw new Error("Duplicate package URL " + url);
			const guide = url === project.url;
			const label = guide ? title : title + " · " + page.title;
			const reference = url.startsWith(project.slug + "-ref-");
			if (!page.empty)
				search.push({
					title: label,
					section: guide
						? host + " · Guide"
						: reference
							? host + " · Reference"
							: host,
					text: [
						name,
						guide ? description : "",
						plain(html).slice(0, guide ? 2500 : 800),
					].join(" "),
					url,
				});
			pages.set(
				url,
				layout({
					slug: url.slice(0, -5),
					title: label + " · " + host,
					description,
					body: `<div class="reader package">
				${nav}
				<article id="chapter" tabindex="-1">
				${header(project, reference ? "Guide" : page.title)}
				${page.install ?? ""}
				${reference ? `<h2 class="reference-title">${esc(page.title)}</h2>` : ""}
				<div class="prose">${html}</div>
				</article>
				${outline(html)}</div>`,
				}),
			);
		}
	}
	legacyChangelogs(pages, urls);
	return chapterUrls;
}
