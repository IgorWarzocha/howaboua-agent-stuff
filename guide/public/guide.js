function setupTopics() {
	const filters = document.querySelector(".platforms");
	if (!filters) return;
	const groups = document.querySelectorAll(".groups section");
	const buttons = filters.querySelectorAll("button");
	for (const button of buttons) {
		button.onclick = () => {
			for (const option of buttons)
				option.setAttribute("aria-pressed", String(button === option));
			for (const group of groups) {
				for (const link of group.querySelectorAll("a")) {
					link.hidden =
						Boolean(button.value) &&
						!link.dataset.platforms.split(" ").includes(button.value);
				}
				group.hidden = !group.querySelector("a:not([hidden])");
			}
		};
	}
	filters.hidden = false;
}

function setupGallery() {
	const controls = document.querySelector(".controls");
	if (!controls) return;
	const slides = document.querySelectorAll(".slide");
	let index = 0;
	function move(step) {
		slides[index].hidden = true;
		index = (index + step + slides.length) % slides.length;
		slides[index].hidden = false;
		controls.querySelector("span").textContent =
			`${index + 1} / ${slides.length}`;
	}
	controls.querySelector(".prev").onclick = () => move(-1);
	controls.querySelector(".next").onclick = () => move(1);
	controls.hidden = false;
}

function setupImages() {
	const viewer = document.querySelector("#viewer");
	for (const link of document.querySelectorAll(".capture")) {
		const image = link.querySelector("img");
		if (
			Number(image.getAttribute("height")) > Number(image.getAttribute("width"))
		)
			image.classList.add("portrait");
		link.addEventListener("click", (event) => {
			if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
				return;
			event.preventDefault();
			viewer.querySelector("div").replaceChildren(image.cloneNode());
			viewer.querySelector("a").href = link.href;
			viewer.showModal();
		});
	}
}

function setupCopy() {
	const template = document.querySelector("#copy");
	for (const block of document.querySelectorAll("pre, .prose blockquote")) {
		const value = block.textContent.trim();
		const button = template.content.firstElementChild.cloneNode(true);
		const label = block.closest(".install")
			? "Copy install command"
			: block.matches("blockquote")
				? "Copy prompt"
				: "Copy code";
		button.setAttribute("aria-label", label);
		button.title = label;
		const status = button.querySelector("span");
		let timer;
		button.addEventListener("click", async () => {
			try {
				await navigator.clipboard.writeText(value);
				status.textContent = "Copied";
				button.classList.add("done");
			} catch {
				status.textContent = "Select the text to copy";
			}
			clearTimeout(timer);
			timer = setTimeout(() => {
				status.textContent = "";
				button.classList.remove("done");
			}, 1800);
		});
		block.classList.add("copyable");
		block.append(button);
	}
}

function setupDirectory() {
	const filters = document.querySelector(".filters");
	if (!filters) return;
	const input = filters.querySelector("input");
	const select = filters.querySelector("select");
	const platform = new URLSearchParams(location.search).get("platform");
	if (
		platform &&
		[...select.options].some((option) => option.value === platform)
	)
		select.value = platform;
	const tools = Array.from(
		document.querySelectorAll(".package-row"),
		(element) => ({
			element,
			text: (element.textContent + " " + element.dataset.names).toLowerCase(),
		}),
	);
	function filter() {
		const terms = input.value.toLowerCase().trim().split(/\s+/);
		let n = 0;
		for (const { element, text } of tools) {
			element.hidden =
				(select.value && element.dataset.host !== select.value) ||
				!terms.every((t) => text.includes(t));
			if (!element.hidden) n++;
		}
		filters.querySelector("[role=status]").textContent =
			n + " tool" + (n === 1 ? "" : "s");
	}
	filters.hidden = false;
	filters.addEventListener("input", filter);
	filter();
}

// Old directory and changelog bookmarks now open the package itself.
function followBookmark() {
	const target = document.getElementById(location.hash.slice(1));
	if (target?.matches(".package-row, .legacy a[id]"))
		location.replace(target.href);
}
window.addEventListener("hashchange", followBookmark);
followBookmark();

function setupSearch() {
	const trigger = document.querySelector(".search-toggle");
	const dialog = document.querySelector("#search");
	const input = dialog.querySelector("input");
	const results = dialog.querySelector(".results");
	let index;
	function render() {
		if (!index) return;
		const query = input.value.trim().toLowerCase();
		const terms = query.split(/\s+/);
		const matches = [];
		for (const page of index) {
			if (!query && page.url.includes("#")) continue;
			const name = page.title.toLowerCase();
			const topic = page.section.toLowerCase();
			const text = (name + " " + topic + " " + page.text).toLowerCase();
			if (!terms.every((t) => text.includes(t))) continue;
			const score =
				(name === query ? 8 : 0) +
				(name.includes(query) ? 4 : 0) +
				(topic.includes(query) ? 2 : 0) +
				(page.url.includes("#") ? 0 : 1);
			matches.push({ page, score });
		}
		matches.sort((a, b) => b.score - a.score);
		results.replaceChildren();
		for (const { page } of matches.slice(0, 16)) {
			const a = document.createElement("a");
			a.href = page.url;
			a.textContent = page.title;
			const hint = document.createElement("small");
			hint.textContent = page.section;
			a.append(hint);
			results.append(a);
		}
		if (!matches.length)
			results.textContent = "No matches. Try a tool name or a shorter phrase.";
		results.scrollTop = 0;
	}
	async function open() {
		dialog.showModal();
		input.select();
		if (!index) {
			results.textContent = "Searching…";
			try {
				const response = await fetch("search.json");
				if (!response.ok) throw new Error("Search unavailable");
				index = await response.json();
			} catch {
				results.textContent =
					"Search is unavailable. Browse Guides or Directory instead.";
				return;
			}
		}
		render();
	}
	trigger.hidden = false;
	trigger.addEventListener("click", () => void open());
	results.addEventListener("click", (event) => {
		if (event.target.closest("a")) dialog.close();
	});
	input.addEventListener("input", render);
	input.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			results.querySelector("a")?.click();
		}
	});
	dialog.addEventListener("keydown", (event) => {
		if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
		event.preventDefault();
		const links = [input, ...results.querySelectorAll("a")];
		const delta = event.key === "ArrowDown" ? 1 : -1;
		links[
			(links.indexOf(document.activeElement) + delta + links.length) %
				links.length
		].focus();
	});
	document.addEventListener("keydown", (event) => {
		if (
			document.querySelector("dialog[open]") ||
			event.target.matches("input, select, textarea") ||
			event.altKey
		)
			return;
		if (
			event.key === "/" ||
			((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")
		) {
			event.preventDefault();
			void open();
		}
	});
}

function setupNavigation(chapters) {
	const trigger = document.querySelector(".jump");
	const dialog = document.querySelector("#jump");
	const outline = document.querySelector(".outline");
	trigger.hidden = false;
	trigger.onclick = () => {
		dialog.replaceChildren(
			dialog.querySelector("form"),
			outline.cloneNode(true),
			chapters.cloneNode(true),
		);
		dialog.showModal();
		dialog.scrollTop = 0;
	};
	dialog.addEventListener("click", (event) => {
		if (event.target.closest("a")) dialog.close();
	});
}

function setupReading() {
	const current = document.querySelector(".chapters [aria-current]");
	if (!current) return;
	const nav = current.parentElement;
	setupNavigation(nav);
	nav.scrollTop = current.offsetTop - nav.clientHeight / 2;
	const links = [...document.querySelectorAll(".outline a")];
	const headings = links.map((link) =>
		document.getElementById(decodeURIComponent(link.hash.slice(1))),
	);
	const bar = document.querySelector(".masthead");
	function update() {
		const top = bar.offsetHeight + 50;
		const atEnd =
			window.scrollY + window.innerHeight >=
			document.documentElement.scrollHeight - 1;
		const active = atEnd
			? headings.length - 1
			: headings.findLastIndex(
					(heading) => heading.getBoundingClientRect().top <= top,
				);
		for (const [i, link] of links.entries()) {
			if (i === active) link.setAttribute("aria-current", "location");
			else link.removeAttribute("aria-current");
		}
	}
	window.addEventListener("scroll", update, { passive: true });
	update();
}

setupTopics();
setupGallery();
setupImages();
setupCopy();
setupDirectory();
setupSearch();
setupReading();
