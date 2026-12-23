import { NativeAudio } from "../../../voice-core/native-audio.ts";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function audioHelperPath(): string {
	if (
		!["linux", "darwin", "win32"].includes(process.platform) ||
		!["x64", "arm64"].includes(process.arch)
	)
		throw new Error(
			`Local audio is not supported on ${process.platform}-${process.arch}`,
		);
	const path = fileURLToPath(
		new URL(
			`./bin/${process.platform}-${process.arch}/grok-audio${process.platform === "win32" ? ".exe" : ""}`,
			import.meta.url,
		),
	);
	if (!existsSync(path))
		throw new Error(
			`Audio helper missing for ${process.platform}-${process.arch}. Reinstall the package or build it with bun run build:grok-audio-helper`,
		);
	return path;
}

export function createNativeAudio(devices?: {
	microphone?: string;
	speaker?: string;
}) {
	return new NativeAudio(audioHelperPath, devices);
}
