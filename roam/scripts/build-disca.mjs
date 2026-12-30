import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Rich cards come from two packages Roam can't load from a checkout: one only
// has ES module exports. Ship them as one file. discord.js stays a dependency.
const build = await Bun.build({
	entrypoints: ["discord/delivery/card-renderer.ts"],
	target: "node",
	external: ["discord.js"],
	minify: { whitespace: true },
	metafile: true,
});
if (!build.success || build.outputs.length !== 1)
	throw new AggregateError(build.logs, "Could not bundle the card renderer");
await mkdir("shared", { recursive: true });
// The bundle only requires Node's own modules this way. Roam refuses import.meta,
// and `createRequire("file:///")` throws (ERR_INVALID_ARG_VALUE): an empty path is
// no location. `process.cwd()` is absolute in a checkout and in a facet.
const code = (await build.outputs[0].text()).replaceAll(
	"import.meta.url",
	'process.cwd() + "/"',
);
if (/import\.meta|__dirname|__filename/.test(code))
	throw new Error("The card renderer still reads its own location");
await writeFile("shared/card-renderer.js", code);
await writeFile(
	"shared/card-renderer.d.ts",
	'export * from "../discord/delivery/card-renderer.ts";\n',
);

// Their licenses travel with the code.
const packages = new Map();
for (const input of Object.keys(build.metafile.inputs)) {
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
	"shared/card-renderer.js contains code from these packages.\n\n" +
		[...packages.values()]
			.sort((a, b) => a.title.localeCompare(b.title))
			.map(({ title, text }) => (text ? `${title}\n\n${text}` : title))
			.join("\n\n---\n\n") +
		"\n",
);
