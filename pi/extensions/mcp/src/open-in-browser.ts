import { spawn } from "node:child_process";

/** Opens a web page in the person's browser. Resolves false when nothing could open it. */
export function openInBrowser(url: string): Promise<boolean> {
	const [command, args]: [string, string[]] =
		process.platform === "darwin"
			? ["open", [url]]
			: process.platform === "win32"
				? ["rundll32", ["url.dll,FileProtocolHandler", url]]
				: ["xdg-open", [url]];
	return new Promise((resolve) => {
		const child = spawn(command, args, { detached: true, stdio: "ignore" });
		child.once("error", () => resolve(false));
		child.once("spawn", () => {
			child.unref();
			resolve(true);
		});
	});
}
