import {
	cpSync,
	existsSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { packagePages, localPackageLinks } from "./packages.mjs";
import { topics } from "./contents.mjs";
import { home, article, figure, site } from "./templates.mjs";
import { directory, chapterVersions, packages } from "./directory.mjs";

const root = import.meta.dir;
process.chdir(resolve(root, ".."));
const dist = join(root, "dist");
const images = new Map();
for (const name of readdirSync(join(root, "public/images"))) {
	const path = join(root, "public/images", name);
	images.set(
		name.replace(/\.webp$/, ""),
		await new Bun.Image(Bun.file(path)).metadata(),
	);
}

function plain(html) {
	return html
		.replace(/<[^>]+>/g, " ")
		.replaceAll("&amp;", "&")
		.replaceAll("&#39;", "'")
		.replaceAll("&quot;", '"')
		.replace(/\s+/g, " ")
		.trim();
}

const search = [];
function chapter(slug, urls) {
	const source = readFileSync(join(root, "chapters", slug + ".md"), "utf8");
	const [, title, body] = source.match(/^# (.+)\n\n([\s\S]+)/);
	const html = localPackageLinks(
		Bun.markdown.html(body, { headings: { ids: true } }),
		urls,
	).replace(
		/<p><img src="images\/([\w-]+)\.webp" alt="([^"]*)" \/><\/p>/g,
		(_, file, alt) => {
			if (!images.has(file)) throw new Error("Missing image: " + file);
			return figure({
				file,
				alt: plain(alt),
				caption: alt,
				...images.get(file),
			});
		},
	);
	const description = plain(html.split("</p>")[0]);
	const url = slug + ".html";
	search.push({ title, section: topics[slug], text: description, url });
	const headings = [];
	for (const [, id, label, section] of html.matchAll(
		/<h2 id="([^"]+)">(.+?)<\/h2>([\s\S]*?)(?=<h2 |$)/g,
	)) {
		headings.push({ id, label });
		search.push({
			title: plain(label),
			section: topics[slug],
			text: plain(section),
			url: url + "#" + id,
		});
	}
	if (!headings.length) throw new Error("No sections found for " + slug);
	const related = packages.filter(({ item }) => item.chapter === slug);
	const versions = chapterVersions(slug, related, source);
	return article({
		slug,
		title,
		description,
		html,
		headings,
		related,
		versions,
	});
}

const pages = new Map([["index.html", home(images)]]);
const packageSearch = [];
const chapterUrls = packagePages(pages, packageSearch, plain);
for (const slug of Object.keys(topics))
	pages.set(slug + ".html", chapter(slug, chapterUrls));
pages.set("directory.html", directory());
search.push(...packageSearch);

for (const [path, html] of pages) {
	const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
	if (new Set(ids).size !== ids.length)
		throw new Error("Duplicate id on " + path);
	for (const [, href] of html.matchAll(/href="([^"]*)"/g)) {
		if (
			href.startsWith("https:") ||
			(href !== "./" && existsSync(join(root, "public", href)))
		)
			continue;
		const [location, hash] = href.split("#");
		const [file] = location.split("?");
		const target = pages.get(file === "./" ? "index.html" : file || path);
		if (!target || (hash && !target.includes(` id="${hash}"`)))
			throw new Error(`${path}: broken link to ${href}`);
	}
}

rmSync(dist, { force: true, recursive: true });
cpSync(join(root, "public"), dist, { recursive: true });
for (const [path, html] of pages)
	writeFileSync(join(dist, path), html.replace(/[\t ]+$/gm, ""));
writeFileSync(join(dist, "search.json"), JSON.stringify(search));
const urls = [...pages.keys()].map(
	(path) => site + (path === "index.html" ? "" : path),
);
writeFileSync(
	join(dist, "sitemap.xml"),
	`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url><loc>${url}</loc></url>`).join("\n")}
</urlset>\n`,
);
writeFileSync(
	join(dist, "404.html"),
	`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Page not found · Howaboua Agent Stuff</title>
<link rel="stylesheet" href="${site}base.css">
<link rel="stylesheet" href="${site}reading.css">
</head><body><main class="wrap"><section class="directory">
<h1>Page not found</h1>
<p class="lede">This link may be out of date. <a href="${site}#guides">Browse the guides</a> or <a href="${site}directory.html">find a tool in the directory</a>.</p>
</section></main></body></html>\n`,
);
console.log(
	`Built ${pages.size} pages and ${search.length} search entries in guide/dist.`,
);
