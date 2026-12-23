/** What runs or feeds a shell, and where its text is. */
export const SHELL: Readonly<Record<string, readonly string[]>> = {
	bash: ["command"],
	shell: ["command", "cmd"],
	exec_command: ["cmd", "command"],
	write_stdin: ["chars"],
	pi__terminals__tools__open: ["command"],
	pi__terminals__tools__send: ["keys"],
};
