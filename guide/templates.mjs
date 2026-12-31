import { gallery, platforms, sections, topics } from "./contents.mjs";
import { icon } from "./icons.mjs";

export const repo = "https://github.com/IgorWarzocha/howaboua-agent-stuff";
export const site = "https://igorwarzocha.github.io/howaboua-agent-stuff/";
const esc = Bun.escapeHTML;

export function slugify(value) {
	return value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/-$/, "");
}

export function navItem(url, label, current) {
	return `<a href="${url}" ${current ? 'aria-current="page"' : ""}>${label}</a>`;
}

export function layout({ slug, title, description, body }) {
	const url = site + (slug === "index" ? "" : slug + ".html");
	const isPackage = slug.startsWith("package-");
	const reader = isPackage || topics[slug];
	const jumpLabel = isPackage ? "Sections and tools" : "Sections and chapters";
	const page =
		slug === "index"
			? "Howaboua Agent Stuff · User guide"
			: title + " · Howaboua Agent Stuff";
	const brand = [..."Howaboua"].map((c) => `<span>${c}</span>`).join("");
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta property="og:url" content="${url}">
<meta property="og:type" content="website">
<meta property="og:image" content="${site}preview.png">
<meta property="og:image:alt" content="Howaboua Agent Stuff user guide">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:title" content="${esc(page)}">
<meta property="og:description" content="${esc(description)}">
<meta name="theme-color" content="#1b2119">
<link rel="icon" href="favicon.svg">
<link rel="preload" href="fonts/gabarito.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="base.css">
<link rel="stylesheet" href="${slug === "index" ? "home" : "reading"}.css">
${isPackage ? '<link rel="stylesheet" href="package.css">' : ""}
<script defer src="guide.js"></script>
</head>
<body>
<a class="skip" href="#${reader ? "chapter" : "main"}">Skip to content</a>
<header class="masthead">
<nav class="wrap" aria-label="Main">
  <a href="./" class="brand" aria-label="Howaboua Agent Stuff home"><span class="word">${brand}</span><span class="suffix">User guide</span></a>
  ${navItem("./#guides", "Guides", slug === "index")}
  ${reader ? `<button class="jump square" title="${jumpLabel}" aria-label="${jumpLabel}" aria-haspopup="dialog" hidden>${icon("list")}</button>` : ""}
  ${navItem("directory.html", "Directory", slug === "directory")}
  <button type="button" class="search-toggle" title="Search the guide (/)" aria-label="Search the guide" hidden>${icon("search")}<span>Search</span><kbd>/</kbd></button>
  <a class="github" href="${repo}" aria-label="GitHub repository" title="GitHub repository">GitHub ${icon("out")}</a>
</nav>
</header>
<main class="wrap" id="main" tabindex="-1">${body}</main>
${reader ? `<dialog id="jump" aria-label="${jumpLabel}" closedby="any"><form method="dialog"><button class="square" title="Close navigation" aria-label="Close navigation" autofocus>${icon("close")}</button></form></dialog>` : ""}
<footer class="wrap">
  <a class="pet-link" href="pet.html" title="Meet Clawa"><img alt="Clawa" width="46" height="43" src="images/clawa.webp" loading="lazy"></a>
  <a href="https://howaboua.dev">Howaboua</a>
  <a href="${repo}/tree/dev">Source code</a>
  <a href="${repo}/issues">Report an issue ${icon("out")}</a>
</footer>
<dialog id="search" aria-label="Search guides and tools" closedby="any">
  <form method="dialog">${icon("search")}<input type="search" placeholder="Search guides and tools" aria-label="Search guides and tools" autocomplete="off" autofocus>
  <button type="submit" class="square" aria-label="Close search" title="Close search">${icon("close")}</button></form>
  <div class="results"></div>
</dialog>
<dialog id="viewer" aria-label="Screenshot" closedby="any">
  <form method="dialog"><a href="#viewer" class="square" title="Open full-size image" aria-label="Open full-size image in a new tab" target="_blank" rel="noopener">${icon("out")}</a><button type="submit" class="square" aria-label="Close image" title="Close image" autofocus>${icon("close")}</button></form>
  <div></div>
</dialog>
<template id="copy"><button type="button" class="square copy-button" title="Copy" aria-label="Copy">${icon("copy")}${icon("check")}<span role="status"></span></button></template>
</body></html>`;
}

export function figure({ file, alt, caption, width, height, eager = false }) {
	const src = "images/" + file + ".webp";
	return `<figure>
    <a class="capture" href="${src}" title="Enlarge image" aria-label="Enlarge: ${esc(alt)}">
      <img src="${src}" alt="${esc(alt)}" width="${width}" height="${height}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'}>
      ${icon("zoom")}
    </a>
    ${caption ? `<figcaption>${caption}</figcaption>` : ""}
  </figure>`;
}

function showcase(images) {
	const slides = gallery.map(
		(item, i) => `<div class="slide" ${i ? "hidden" : ""}>
    ${figure({ ...item, ...images.get(item.file), eager: i === 0 })}
    <a href="${item.slug}.html">${item.title} ${icon("arrow")}</a>
  </div>`,
	);
	return `<section class="showcase" aria-label="Screenshots">
    <div aria-live="polite">${slides.join("")}</div>
    <div class="controls" hidden>
      <button type="button" class="square prev" aria-label="Previous screenshot" title="Previous screenshot">${icon("arrow")}</button>
      <span>1 / ${slides.length}</span>
      <button type="button" class="square next" aria-label="Next screenshot" title="Next screenshot">${icon("arrow")}</button>
    </div>
  </section>`;
}

export function home(images) {
	const description =
		"Plugins for Pi Roam, extensions for Pi in the terminal and tools for working with agents across chats and machines.";
	return layout({
		slug: "index",
		description,
		body: `
  <div class="intro">
    <div>
      <h1>Agent Stuff<span>.</span></h1>
      <p class="lede">${description}</p>
      <div class="starts">
        <a href="roam.html">${icon("roam")} Start with Pi Roam</a>
        <a href="terminal.html">${icon("terminal")} Start in the terminal</a>
      </div>
    </div>
    ${showcase(images)}
  </div>
  <section id="guides" aria-labelledby="guide-title">
    <div class="section-heading">
      <h2 id="guide-title">Guides</h2>
      <div class="platforms" role="group" aria-label="Filter guides" hidden>
        <button type="button" aria-pressed="true" value="">All</button>
        <button type="button" aria-pressed="false" value="roam">Pi Roam</button>
        <button type="button" aria-pressed="false" value="terminal">Terminal</button>
        <button type="button" aria-pressed="false" value="other">Other apps</button>
      </div>
      <a href="directory.html">Browse all tools ${icon("arrow")}</a>
    </div>
    <div class="groups">${sections
			.map(
				(group) => `
      <section>
        <h3>${icon(group.icon)}${group.name}</h3>
        ${Object.entries(group.topics)
					.map(
						([slug, title]) =>
							`<a data-platforms="${platforms(slug)}" href="${slug}.html">${title}${icon("arrow")}</a>`,
					)
					.join("")}
      </section>`,
			)
			.join("")}
    </div>
  </section>`,
	});
}

function contents(slug) {
	return `<nav class="chapters" aria-label="Chapters">${sections
		.map(
			(group) => `
    <h2>${group.name}</h2>
    ${Object.entries(group.topics)
			.map(([id, label]) => navItem(id + ".html", label, id === slug))
			.join("")}
  `,
		)
		.join("")}</nav>`;
}

export function article({
	slug,
	title,
	description,
	html,
	headings,
	related,
	versions,
}) {
	const ids = Object.keys(topics);
	const i = ids.indexOf(slug);
	const next = ids[i + 1],
		prev = ids[i - 1];
	return layout({
		slug,
		title,
		description,
		body: `
  <div class="reader">
    ${contents(slug)}
    <article id="chapter" tabindex="-1">
      <h1>${esc(title)}</h1>
      ${versions}
      <div class="prose">${html}</div>
      ${
				related.length
					? `<section class="related">
        <h2>Tools in this guide</h2>
        ${related.map((item) => `<a href="${item.url}">${esc(item.title)} · ${item.host} ${icon("arrow")}</a>`).join("")}
      </section>`
					: ""
			}
      <nav class="pager" aria-label="Adjacent guides">
        ${prev ? `<a rel="prev" href="${prev}.html">${icon("arrow")}${topics[prev]}</a>` : ""}
        ${next ? `<a rel="next" href="${next}.html">${topics[next]}${icon("arrow")}</a>` : ""}
      </nav>
    </article>
    <nav class="outline" aria-label="On this page"><h2>On this page</h2>
      ${headings.map(({ id, label }) => `<a href="#${id}">${label}</a>`).join("")}
    </nav>
  </div>`,
	});
}
