import { readFile, stat } from "node:fs/promises";
import { resolvePatchPath } from "../../patch/paths.ts";
import {
	MAX_DIAGNOSTIC_FILE_BYTES,
	UNCLOSED_NUMBERED_HEADER,
	UNCLOSED_NUMBERED_HINT,
	ADD_FILE_HINT,
	nearbyLines,
} from "../../shared/patch-diagnostics.ts";

interface PatchCauseDiagnosis {
	cause: string;
	recovery: "retry" | "read" | undefined;
}

function hasAddFileLineWithoutPlus(patchText: string): boolean {
	let inAddSection = false;
	for (const rawLine of patchText.split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		if (trimmed.startsWith("*** Add File: ")) {
			inAddSection = true;
			continue;
		}
		if (
			trimmed === "*** End Patch" ||
			trimmed.startsWith("*** Update File: ") ||
			trimmed.startsWith("*** Delete File: ")
		) {
			inAddSection = false;
			continue;
		}
		if (inAddSection && !rawLine.startsWith("+")) return true;
	}
	return false;
}

function extractTargetPathFromCause(cause: string): string | undefined {
	const expected = /^Failed to find expected lines in (.+?):/.exec(cause);
	if (expected?.[1]) return expected[1];
	const context = /^Failed to find context '.+' in (.+)$/.exec(cause);
	if (context?.[1]) return context[1];
	return undefined;
}

async function readNearbyFileSnippet(
	cwd: string,
	patchPath: string,
	expectedLines: readonly string[],
): Promise<string | undefined> {
	try {
		const resolved = resolvePatchPath({ cwd, patchPath });
		const info = await stat(resolved);
		if (!info.isFile() || info.size > MAX_DIAGNOSTIC_FILE_BYTES)
			return undefined;
		const content = await readFile(resolved, "utf8");
		const fileLines = content.split(/\r?\n/);
		if (fileLines.length > 1 && fileLines.at(-1) === "") fileLines.pop();
		return nearbyLines(fileLines, expectedLines);
	} catch {
		return undefined;
	}
}

export async function diagnosePatchCause(options: {
	cwd: string;
	patchText: string;
	cause: string;
	failedPaths: readonly string[];
}): Promise<PatchCauseDiagnosis> {
	const { cwd, patchText, cause, failedPaths } = options;
	const lines = cause.startsWith("Failed to find expected lines")
		? cause.split("\n").slice(1)
		: undefined;
	while (lines && lines.at(-1) === "") lines.pop();
	const preview = lines?.find((line) => line.trim())?.trim();
	let summary = preview
		? cause.split("\n", 1)[0] + "\nExpected near: " + preview
		: cause;
	const marker = /^Failed to find context '(.+)' in (.+)$/.exec(cause)?.[1];
	if (marker && UNCLOSED_NUMBERED_HEADER.test(marker)) {
		return {
			cause: `${summary}\n${UNCLOSED_NUMBERED_HINT}`,
			recovery: undefined,
		};
	}
	if (
		cause.includes("is not a valid hunk header") &&
		hasAddFileLineWithoutPlus(patchText)
	) {
		return {
			cause: `${summary}\nHint: ${ADD_FILE_HINT}`,
			recovery: undefined,
		};
	}

	const expectedLines = lines ?? (marker ? [marker] : undefined);
	const targetPath = failedPaths[0] ?? extractTargetPathFromCause(cause);
	const snippet =
		expectedLines?.length && targetPath
			? await readNearbyFileSnippet(cwd, targetPath, expectedLines)
			: undefined;
	if (snippet) summary += "\n" + snippet;
	return {
		cause: summary,
		recovery: preview === undefined ? undefined : snippet ? "retry" : "read",
	};
}
