import fs from "node:fs";
import path from "node:path";

function normalizeAtPrefix(inputPath: string): string {
	return inputPath.startsWith("@") ? inputPath.slice(1) : inputPath;
}

export function resolvePath(targetPath: string, baseDir: string): string {
	const cleaned = normalizeAtPrefix(targetPath);
	const absolute = path.isAbsolute(cleaned)
		? path.normalize(cleaned)
		: path.resolve(baseDir, cleaned);
	try {
		return fs.realpathSync.native?.(absolute) ?? fs.realpathSync(absolute);
	} catch {
		return absolute;
	}
}
