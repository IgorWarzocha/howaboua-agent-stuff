import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

async function run(
	command: string,
	args: string[],
	env = process.env,
): Promise<string> {
	const { stdout } = await exec(command, args, {
		env,
		windowsHide: true,
		timeout: 15_000,
	});
	return stdout;
}

function jobName(key: string): string {
	if (!/^[a-f0-9]+$/i.test(key)) throw new Error("Invalid reset scheduler key");
	return "pi-codex-reset-" + key;
}

// Stop timers, never the service that may itself be scheduling the next reset.
async function linuxTimers(name: string): Promise<string[]> {
	const prefix = name + "-";
	const units = await run("systemctl", [
		"--user",
		"list-units",
		"--plain",
		"--no-legend",
		"--no-pager",
		"--full",
		prefix + "*.timer",
	]);
	return units
		.split("\n")
		.map((line) => line.trim().split(/\s+/)[0] ?? "")
		.filter((unit) => unit.startsWith(prefix) && unit.endsWith(".timer"));
}

async function macRegistered(name: string): Promise<boolean> {
	const jobs = await run("launchctl", ["list"]);
	return jobs.split("\n").some((line) => line.trim().split(/\s+/)[2] === name);
}

function macDomain(): string {
	return "gui/" + process.getuid!();
}

function plistString(value: string): string {
	return (
		"<string>" +
		value
			.replaceAll("&", "&amp;")
			.replaceAll("<", "&lt;")
			.replaceAll(">", "&gt;") +
		"</string>"
	);
}

async function scheduleMac(
	name: string,
	instance: string,
	atMs: number,
	executable: string,
	args: string[],
): Promise<void> {
	// launchd has minute precision and no year field. Transfer the work to a
	// single-use job before unloading the calendar entry, which kills its shell.
	const date = new Date(Math.ceil(atMs / 60_000) * 60_000);
	const calendar = {
		Month: date.getMonth() + 1,
		Day: date.getDate(),
		Hour: date.getHours(),
		Minute: date.getMinutes(),
	};
	const domain = macDomain();
	const program = [
		"/bin/sh",
		"-c",
		'job=$1; shift; /bin/launchctl submit -l "$0" -- "$@"; /bin/launchctl bootout "$job"',
		instance,
		domain + "/" + name,
		executable,
		...args,
	];
	const plist = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<plist version="1.0"><dict>',
		"<key>Label</key>",
		plistString(name),
		"<key>ProgramArguments</key><array>",
		...program.map(plistString),
		"</array>",
		"<key>StartCalendarInterval</key><dict>",
		...Object.entries(calendar).map(
			([key, value]) =>
				"<key>" + key + "</key><integer>" + value + "</integer>",
		),
		"</dict></dict></plist>",
	].join("\n");
	const dir = await mkdtemp(join(tmpdir(), "pi-codex-reset-"));
	try {
		const path = join(dir, name + ".plist");
		await writeFile(path, plist, { mode: 0o600 });
		await run("launchctl", ["bootstrap", domain, path]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

function windowsArgument(value: string): string {
	return (
		'"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1") + '"'
	);
}

async function windowsTask(
	name: string,
	job?: "check" | { at: number; executable: string; args: string[] },
): Promise<boolean> {
	const lookup =
		"Get-ScheduledTask -TaskPath '\\' | Where-Object TaskName -eq $env:RESET_NAME";
	const check = job === "check";
	const task = check ? undefined : job;
	const script = check
		? [
				lookup +
					" | Where-Object State -eq 'Ready' | Get-ScheduledTaskInfo | Where-Object { $_.NextRunTime -gt (Get-Date) } | ForEach-Object { 'ready' }",
			]
		: job
			? [
					"$at = [DateTimeOffset]::FromUnixTimeSeconds([long]$env:RESET_AT).LocalDateTime",
					"$trigger = New-ScheduledTaskTrigger -Once -At $at",
					"$trigger.EndBoundary = $at.AddHours(1).ToString('s')",
					"$action = New-ScheduledTaskAction -Execute $env:RESET_EXECUTABLE -Argument $env:RESET_ARGS",
					"$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -DeleteExpiredTaskAfter (New-TimeSpan -Minutes 1)",
					"Register-ScheduledTask -TaskName $env:RESET_NAME -Trigger $trigger -Action $action -Settings $settings -Force | Out-Null",
				]
			: [lookup + " | Unregister-ScheduledTask -Confirm:$false"];
	const output = await run(
		"powershell.exe",
		[
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			"$ErrorActionPreference = 'Stop'; " + script.join("; "),
		],
		{
			...process.env,
			RESET_NAME: name,
			RESET_AT: task?.at.toString(),
			RESET_EXECUTABLE: task?.executable,
			RESET_ARGS: task?.args.map(windowsArgument).join(" ") || " ",
		},
	);
	return output.trim() === "ready";
}

export async function isSystemResetScheduled(key: string): Promise<boolean> {
	const name = jobName(key);
	switch (process.platform) {
		case "linux":
			return (await linuxTimers(name)).length > 0;
		case "darwin":
			return macRegistered(name);
		case "win32":
			return windowsTask(name, "check");
		default:
			return false;
	}
}

export async function cancelSystemReset(key: string): Promise<void> {
	const name = jobName(key);
	switch (process.platform) {
		case "linux": {
			const timers = await linuxTimers(name);
			if (timers.length) await run("systemctl", ["--user", "stop", ...timers]);
			return;
		}
		case "darwin":
			if (await macRegistered(name))
				await run("launchctl", ["bootout", macDomain() + "/" + name]);
			return;
		case "win32":
			await windowsTask(name);
			return;
		default:
			throw new Error(
				"System reset scheduling is unavailable on " + process.platform,
			);
	}
}

export async function scheduleSystemReset(
	key: string,
	atMs: number,
	executable: string,
	args: string[],
): Promise<void> {
	const name = jobName(key);
	const at = Math.ceil(atMs / 1000);
	if (!Number.isSafeInteger(at) || atMs <= Date.now())
		throw new Error("Reset schedule must be in the future");
	if (process.platform === "win32") {
		await windowsTask(name, { at, executable, args });
		return;
	}

	await cancelSystemReset(key);
	const instance = name + "-" + randomUUID();
	if (process.platform === "darwin") {
		await scheduleMac(name, instance, atMs, executable, args);
	} else {
		await run("systemd-run", [
			"--user",
			"--collect",
			"--unit=" + instance,
			"--on-calendar=@" + at,
			"--timer-property=AccuracySec=1s",
			"--timer-property=RemainAfterElapse=no",
			...(args.some((arg) => arg.includes("$"))
				? ["--expand-environment=no"]
				: []),
			"--",
			executable,
			...args,
		]);
	}
}
