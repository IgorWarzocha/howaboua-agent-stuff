import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

// The published provider normally resolves its OAuth flow by URL at runtime.
// Chord needs a self-contained server facet. Link only the released Google
// flow statically, not pi-ai's all-provider lazy OAuth entry point.
const ultraOAuth = {
	name: "google-ultra-oauth",
	setup(builder) {
		// pi-ai uses the SDK's enums here. Its Node entry also pulls in a
		// dynamic crypto import that Chord cannot evaluate. OAuth stays on Node.
		builder.onResolve({ filter: /^@google[/]genai$/ }, ({ resolveDir }) => ({
			path: Bun.resolveSync("@google/genai/web", resolveDir),
		}));
		builder.onResolve(
			{ filter: /\/auth\/oauth\/load\.js$/ },
			({ path, resolveDir }) => ({
				path: join(resolveDir, path),
				namespace: "ultra-loader",
			}),
		);
		builder.onLoad({ filter: /.*/, namespace: "ultra-loader" }, ({ path }) => ({
			loader: "js",
			resolveDir: dirname(path),
			contents:
				'import { createGoogleAiUltraOAuth } from "./google-ai-ultra.js"; export const loadGoogleAiUltraOAuth = async client => createGoogleAiUltraOAuth(client);',
		}));
	},
};

// Chord provides the Roam SDK at runtime, not pi-ai's provider-specific
// modules. Keep the server's OAuth flows out of the worker bundle.
for (const name of ["ultra", "transport"]) {
	const build = await Bun.build({
		entrypoints: [join(process.cwd(), name + ".ts")],
		target: "node",
		plugins: name === "ultra" ? [ultraOAuth] : [],
		minify: { whitespace: true },
	});
	if (!build.success || build.outputs.length !== 1)
		throw new AggregateError(build.logs, "Could not bundle Google " + name);
	await writeFile("shared/" + name + ".js", await build.outputs[0].text());
	await writeFile(
		"shared/" + name + ".d.ts",
		'export * from "../' + name + '.ts";\n',
	);
}
