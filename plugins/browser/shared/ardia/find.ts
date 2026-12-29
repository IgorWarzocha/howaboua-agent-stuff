/** Ardia is the default browser, but there is no way in yet. */
export class ArdiaCommandMissingError extends Error {}

/** Runs a program on the machine the browser is on. */
export type RunOnMachine = (
	argv: string[],
	signal?: AbortSignal,
) => Promise<{ code: number; output: string }>;

// Omarchy puts an entry of its own in front of the browser people chose.
const FIND = String.raw`
unset BROWSER
PATH="$PATH:/usr/local/bin:/usr/bin:/bin:$HOME/.local/bin:$HOME/.local/share/omarchy/bin"
id=$(xdg-settings get default-web-browser 2>/dev/null)
[ "$id" = omarchy-browser.desktop ] && id=$(omarchy-cmd-default-browser 2>/dev/null)
case "$id" in ardia*.desktop) ;; *) exit 3 ;; esac
command -v ardia >/dev/null || exit 3
[ -n "$XDG_DATA_HOME" ] || XDG_DATA_HOME="$HOME/.local/share"
for root in "$XDG_DATA_HOME/ardia/cli" "$XDG_DATA_HOME/ardia-gpui/ProgramsV3/cli"; do
	command="$root/current/bin/ardia"
	[ -x "$command" ] && printf %s "$command" && exit 0
done
exit 4
`;

// The browser outlives us, and needs the desktop's environment rather than ours.
const OPEN = String.raw`
PATH="$PATH:/usr/local/bin:/usr/bin:/bin:$HOME/.local/bin"
browser=$(command -v ardia) || exit 1
systemd-run --user --collect --quiet -- "$browser" 2>/dev/null && exit 0
setsid -f "$browser" >/dev/null 2>&1
`;

/**
 * Where Ardia keeps its command, when Ardia is this machine's default browser.
 * Ardia remembers who it allowed by this program, so nothing may sit between.
 */
export async function findArdia(
	run: RunOnMachine,
	signal?: AbortSignal,
): Promise<string | undefined> {
	const { code, output } = await run(["sh", "-c", FIND], signal);
	if (code === 4)
		throw new ArdiaCommandMissingError(
			"Ardia is the default browser but its command isn't installed yet. Ask the user to open Ardia once",
		);
	return code === 0 && output ? output : undefined;
}

export async function openArdia(run: RunOnMachine, signal?: AbortSignal) {
	const { code } = await run(["sh", "-c", OPEN], signal);
	if (code) throw new Error("Could not open Ardia");
}
