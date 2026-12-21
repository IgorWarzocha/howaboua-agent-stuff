// Plugin identity helper for howaboua.pcc.

import { plugin } from "@earendil-works/pi-roam/v1";

export const pccPlugin = plugin("howaboua.pcc");

export const ShellCompletion = pccPlugin.entry<{
	exitCode: number | null;
	output: string;
}>("shell-completion");
