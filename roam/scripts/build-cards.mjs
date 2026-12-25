import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// OpenUI draws the cards. Ship it as files of our own at a pinned version: Roam's page must not load it before the
// first card, and installing its packages reports the install to their analytics.
await mkdir("shared", { recursive: true });

async function bundle(entry, target) {
	const build = await Bun.build({
		entrypoints: [entry],
		target,
		format: target === "browser" ? "iife" : "esm",
		minify: true,
		metafile: true,
		define: {
			"process.env.NODE_ENV": '"production"',
			// A classic script has none.
			"import.meta.env": "undefined",
		},
	});
	if (!build.success)
		throw new AggregateError(build.logs, "Could not bundle " + entry);
	const text = async (type) =>
		(
			await Promise.all(
				build.outputs
					.filter(({ path }) => path.endsWith(type))
					.map((output) => output.text()),
			)
		).join("\n");
	return {
		inputs: Object.keys(build.metafile.inputs),
		code: await text(".js"),
		css: await text(".css"),
	};
}

const { default: described } = await import(
	join(process.cwd(), "renderer/schema.ts")
);
await writeFile("shared/card-schema.json", JSON.stringify(described) + "\n");

const parser = await bundle("renderer/parser.ts", "node");
await writeFile("shared/card-parser.js", parser.code);
await writeFile(
	"shared/card-parser.d.ts",
	'export * from "../renderer/parser.ts";\n',
);

const renderer = await bundle("renderer/frame.tsx", "browser");
// Every browser Roam runs in reads woff2.
const css = renderer.css.replace(
	/,\s*url\(["']?data:font\/(?:woff|ttf);[^)]*\)\s*(?:format\([^)]*\))?/g,
	"",
);
const style = `{const s=document.createElement("style");s.textContent=${JSON.stringify(css)};document.head.append(s)}`;
// Text, so that nothing runs it on the server.
const code = style + "\n" + renderer.code;
if (code.includes("import.meta"))
	throw new Error("The renderer can only run as a module");
await writeFile("shared/card-renderer.txt", code);
const version = createHash("sha256").update(code).digest("hex").slice(0, 12);
await writeFile(
	"shared/card-renderer-version.ts",
	`export const RENDERER_VERSION = "${version}";\n`,
);

// Their licenses travel with the code.
const packages = new Map();
for (const input of [...parser.inputs, ...renderer.inputs]) {
	const root = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input)?.[1];
	if (!root) continue;
	const { name, version, license } = JSON.parse(
		await readFile(join(root, "package.json"), "utf8"),
	);
	if (!name || packages.has(name)) continue;
	const file = (await readdir(root)).find((entry) =>
		/^licen[cs]e/i.test(entry),
	);
	packages.set(name, {
		title: `${name} ${version} (${license})`,
		text: file ? (await readFile(join(root, file), "utf8")).trim() : "",
	});
}
if (!packages.size) throw new Error("Found no bundled packages to credit");
await writeFile(
	"shared/THIRD-PARTY-NOTICES.txt",
	"shared/card-parser.js and shared/card-renderer.txt contain code from these packages.\n\n" +
		[...packages.values()]
			.sort((a, b) => a.title.localeCompare(b.title))
			.map(({ title, text }) => (text ? `${title}\n\n${text}` : title))
			.join("\n\n---\n\n") +
		"\n",
);
