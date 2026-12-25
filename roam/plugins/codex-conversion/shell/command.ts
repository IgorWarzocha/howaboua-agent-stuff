import {
	str,
	bool,
	num,
	opt,
	obj,
	checkValue,
	pathParts,
	type Context,
	type JsonObject,
} from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import {
	execParameters,
	stdinParameters,
	normalizeExecArguments,
	checkTermination,
} from "../shared/shell-contract.ts";

export const shellContracts = [
	{
		name: "exec_command",
		parameters: execParameters({ str, bool, num, opt, obj }),
	},
	{
		name: "write_stdin",
		parameters: stdinParameters({ str, bool, num, opt, obj }),
	},
];
export function parse(name: string, input: JsonObject) {
	const params =
		name === "exec_command" ? normalizeExecArguments(input) : input;
	const spec = shellContracts.find((tool) => tool.name === name);
	if (!spec) throw new Error("Unknown shell tool");
	const error = checkValue(spec.parameters, params);
	if (error !== undefined) throw new Error(name + ": " + error);
	if (name === "write_stdin") checkTermination(params);
	return params;
}

// Both login flags and PTYs need argv. A bare bash.exe can start WSL instead
// of Git Bash, even when Git for Windows is on the selected machine’s PATH.
const findWindowsBash = String.raw`
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
function BashPaths {
  foreach ($folder in "ProgramFiles", "ProgramFilesX86") {
    $root = [Environment]::GetFolderPath($folder)
    if ($root) { "$root\Git\bin\bash.exe" }
  }
  $sh = git.exe var GIT_SHELL_PATH 2>$null
  if ($LASTEXITCODE -eq 0 -and $sh -match '^(.*)/usr/bin/sh\.exe$') { "$($Matches[1])/bin/bash.exe" }
  foreach ($bash in Get-Command bash.exe -All) {
    $path = [IO.Path]::GetFullPath($bash.Source)
    if ($path -match '\\(System32|Sysnative|WindowsApps)\\') { continue }
    # A Scoop shim can point through a current junction that OpenSSH cannot traverse.
    if ($path -match '^(.*)\\shims\\bash\.exe$') {
      $app = "$($Matches[1])\apps\git"
      $version = (Get-Item -LiteralPath "$app\current").Target
      if ($version -and (Split-Path $version[0]) -eq $app) { "$($version[0])\bin\bash.exe" }
    }
    $path
  }
}
BashPaths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
`;

async function defaultShell(env: ExecutionEnv, context: Context) {
	if (pathParts(env.cwd)?.rules.system !== "windows") return "/bin/bash";
	// Connect before the lookup timeout starts, and search outside the project.
	const home = await env.absolutePath("~", context);
	if (!home.ok) throw new Error(home.error.message);
	let output = "";
	const result = await env.exec(
		[
			"powershell.exe",
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			findWindowsBash,
		],
		{
			cwd: home.value,
			timeout: 5,
			onOutput: (text, _ctx, info) => {
				if (info.stream === "stdout") output += text;
			},
		},
		context,
	);
	if (!result.ok) throw new Error(result.error.message);
	const shell = output.trim();
	if (
		result.value.exitCode !== 0 ||
		pathParts(shell)?.rules.system !== "windows"
	)
		throw new Error(
			"No Git Bash found on this machine. Set exec_command.shell to an executable path.",
		);
	return shell;
}

export async function command(
	input: JsonObject,
	env: ExecutionEnv,
	context: Context,
) {
	const shell =
		typeof input["shell"] === "string" &&
		input["shell"] &&
		!/(^|[/\\])fish$/i.test(input["shell"])
			? input["shell"]
			: await defaultShell(env, context);
	const cmd = String(input["cmd"]);
	const name = shell
		.split(/[/\\]/)
		.at(-1)
		?.replace(/\.exe$/i, "")
		.toLowerCase();
	if (name === "cmd") return [shell, "/d", "/s", "/c", cmd];
	if (name === "powershell" || name === "pwsh")
		return [shell, "-NoLogo", "-NoProfile", "-Command", cmd];
	return [shell, input["login"] === false ? "-c" : "-lc", cmd];
}
