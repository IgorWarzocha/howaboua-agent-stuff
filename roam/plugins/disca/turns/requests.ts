const continuePrefix = "disca:discord:continue:";

export const discordWriteKey = (id: string) => "disca:discord:write:" + id;
export const discordContinueKey = (requestId: string) =>
	continuePrefix + requestId;

export function discordContinueRequestId(
	key: string | undefined,
): string | undefined {
	return key?.startsWith(continuePrefix)
		? key.slice(continuePrefix.length) || undefined
		: undefined;
}
