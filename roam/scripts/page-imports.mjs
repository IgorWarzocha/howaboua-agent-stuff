import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// Elanor and React exist only on the page. A server or worker facet that reaches them
// passes the types and Roam's plugin check, then fails to build on `pi-roam apply`.
const PAGE_ONLY = /^(?:@earendil-works\/elanor-|react(?:-dom)?(?:\/|$))/;
const IMPORT_RE =
	/(?:^|\n)\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\bfrom\s*)?["']([^"']+)["']/g;

/** Chains of files from a server or worker facet to a page-only import. */
export function pageImports(folder) {
	const found = [];
	const seen = new Set();
	const visit = (path, chain) => {
		if (seen.has(path) || !existsSync(path)) return;
		seen.add(path);
		const here = [...chain, path.slice(folder.length + 1)];
		for (const [, name] of readFileSync(path, "utf8").matchAll(IMPORT_RE)) {
			if (PAGE_ONLY.test(name)) found.push([...here, name].join(" -> "));
			else if (/^\..*\.tsx?$/.test(name))
				visit(resolve(dirname(path), name), here);
		}
	};
	for (const facet of ["server.ts", "worker.ts"])
		visit(resolve(folder, facet), []);
	return found;
}
