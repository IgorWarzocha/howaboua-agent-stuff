import { resolve as resolveNativePath } from "node:path";
import {
	claimPatchSource,
	sourcePathsForDuplicateGuard,
} from "../../shared/patch-guard.ts";
import { parsePatchActions } from "../../patch/parser.ts";
import {
	ExecutePatchError,
	type ExecutePatchFailure,
	type ExecutePatchResult,
	type ParsedPatchAction,
} from "../../patch/types.ts";
import { getBundledToolBinaryPath } from "../native/binary.ts";
import { parseSingleJsonLine, runBundledTool } from "../native/runner.ts";

interface RustApplyPatchJson {
	status: "success" | "failure";
	error?: string | null | undefined;
	exact?: boolean | undefined;
	result: ExecutePatchResult;
}

function parseRustApplyPatchJson(
	stdout: string,
	stderr: string,
): RustApplyPatchJson {
	const parsed = parseSingleJsonLine<RustApplyPatchJson>(
		stdout,
		"apply_patch",
		stderr,
	);
	if (!parsed || typeof parsed !== "object" || !parsed.result) {
		throw new Error("apply_patch failed due to an internal tool error");
	}
	return parsed;
}

function inferPatchFailures(
	cwd: string,
	patchText: string,
	result: ExecutePatchResult,
	errorMessage: string,
	parsedActions?: readonly ParsedPatchAction[] | undefined,
): ExecutePatchFailure[] {
	let actions: readonly ParsedPatchAction[];
	if (parsedActions) {
		actions = parsedActions;
	} else {
		try {
			actions = parsePatchActions({ text: patchText });
		} catch {
			return [];
		}
	}
	const applied = new Set([
		...result.changedFiles,
		...result.createdFiles,
		...result.deletedFiles,
		...result.movedFiles,
	]);
	const remaining = actions.filter((action) => {
		const resolved = resolveNativePath(cwd, action.path);
		const resolvedMove = action.movePath
			? resolveNativePath(cwd, action.movePath)
			: undefined;
		return (
			!applied.has(action.path) &&
			!applied.has(resolved) &&
			(!action.movePath || !applied.has(action.movePath)) &&
			(!resolvedMove || !applied.has(resolvedMove))
		);
	});
	const mentioned = remaining.find(
		(action) =>
			errorMessage.includes(action.path) ||
			errorMessage.includes(resolveNativePath(cwd, action.path)) ||
			(action.movePath && errorMessage.includes(action.movePath)),
	);
	const target = mentioned ?? remaining[0];
	return target ? [{ action: target, message: errorMessage }] : [];
}

function collapseDuplicatedError(message: string): string {
	const separator = ": ";
	const halfLength = (message.length - separator.length) / 2;
	if (!Number.isInteger(halfLength) || halfLength <= 0) return message;
	const first = message.slice(0, halfLength);
	return message.slice(halfLength, halfLength + separator.length) ===
		separator && message.slice(halfLength + separator.length) === first
		? first
		: message;
}

function windowsAsciiPathIdentity(path: string): string {
	return path.replace(/[A-Z]/g, (character) => character.toLowerCase());
}

function assertUniqueResolvedSourcePaths(cwd: string, patchText: string): void {
	const sourcePaths = sourcePathsForDuplicateGuard(patchText);
	if (!sourcePaths) return;
	const seen = new Set<string>();
	for (const sourcePath of sourcePaths) {
		const resolvedPath = resolveNativePath(cwd, sourcePath);
		const identity =
			process.platform === "win32"
				? windowsAsciiPathIdentity(resolvedPath)
				: resolvedPath;
		claimPatchSource(seen, resolvedPath, identity);
	}
}

export async function executePatchWithRust({
	cwd,
	patchText,
	signal,
	customRustBinariesDir,
	parsedActions,
}: {
	cwd: string;
	patchText: string;
	signal?: AbortSignal | undefined;
	customRustBinariesDir?: string | undefined;
	parsedActions?: readonly ParsedPatchAction[] | undefined;
}): Promise<ExecutePatchResult> {
	const binary = getBundledToolBinaryPath(
		"apply_patch",
		{},
		customRustBinariesDir,
	);
	if (!binary) {
		throw new Error(
			`apply_patch is unavailable on ${process.platform}-${process.arch}. Ask the user to repair the installation.`,
		);
	}
	assertUniqueResolvedSourcePaths(cwd, patchText);
	const child = await runBundledTool({
		binary,
		args: [],
		stdin: patchText,
		cwd,
		env: { ...process.env, PI_APPLY_PATCH_JSON: "1" },
		signal,
		label: "apply_patch",
	});
	const parsed = parseRustApplyPatchJson(child.stdout, child.stderr);
	if (parsed.status === "success" && child.status === 0) {
		return parsed.result;
	}

	const result = parsed.result ?? {
		changedFiles: [],
		createdFiles: [],
		deletedFiles: [],
		movedFiles: [],
		fuzz: 0,
	};
	const errorMessage = collapseDuplicatedError(
		parsed.error ?? child.stderr ?? "apply_patch failed",
	);
	const failures = inferPatchFailures(
		cwd,
		patchText,
		result,
		errorMessage,
		parsedActions,
	);
	throw new ExecutePatchError(errorMessage, result, failures);
}
