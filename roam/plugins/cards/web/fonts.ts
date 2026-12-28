// Roam's own font for the sealed page, which can't load files from here. Only what Roam's page has loaded itself.
let faces: Promise<string> | undefined;

export function fontFaces(family: string): Promise<string> {
	// Both discovering the rules and fetching their files can fail.
	faces ??= loadFaces(family).catch(() => "");
	return faces;
}

async function loadFaces(family: string): Promise<string> {
	const rules = await Promise.all(loadedRules(firstOf(family)).map(withFile));
	return rules.join("\n");
}

const bare = (name: string) => name.trim().replace(/^["']|["']$/g, "");
const firstOf = (family: string) => bare(family.split(",")[0] ?? "");

type Rule = {
	readonly text: string;
	readonly url: URL;
	readonly source: string;
};

function loadedRules(family: string): Rule[] {
	const loaded = new Set(
		[...document.fonts]
			.filter(({ status }) => status === "loaded")
			.map((face) => key(face.family, face.style, face.unicodeRange)),
	);
	const found: Rule[] = [];
	for (const sheet of document.styleSheets) {
		// Sheets from elsewhere can't be read, and Roam's font isn't in them.
		if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
		let rules: CSSRuleList;
		try {
			rules = sheet.cssRules;
		} catch {
			// A same-origin URL can redirect to a stylesheet we cannot read.
			continue;
		}
		for (const rule of rules) {
			if (!(rule instanceof CSSFontFaceRule)) continue;
			const { style } = rule;
			const name = style.getPropertyValue("font-family");
			const source = /url\(["']?([^"')]+)["']?\)/.exec(
				style.getPropertyValue("src"),
			);
			if (bare(name) !== family || !source?.[1]) continue;
			const own = key(
				name,
				style.getPropertyValue("font-style") || "normal",
				style.getPropertyValue("unicode-range") || "U+0-10FFFF",
			);
			if (!loaded.has(own)) continue;
			found.push({
				text: rule.cssText,
				url: new URL(source[1], sheet.href ?? location.href),
				source: source[1],
			});
		}
	}
	return found;
}

const key = (family: string, style: string, range: string) =>
	[bare(family), style, range.replace(/\s/g, "").toUpperCase()].join("|");

async function withFile({ source, text, url }: Rule): Promise<string> {
	const file = await (await fetch(url)).blob();
	const inside = await new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.addEventListener("load", () => resolve(String(reader.result)));
		reader.addEventListener("error", () =>
			reject(new Error("Unreadable font")),
		);
		reader.readAsDataURL(file);
	});
	return text.replace(source, inside);
}
