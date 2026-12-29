export const USER_REFUSED =
	"The user said no. Nothing ran. Don't try another way around it.";

export const checkRefused = (reason: string) =>
	`Checked before running, and refused. Nothing ran. ${reason}`.trim();

export const tooLong = (length: number) =>
	`Too long for a person to check whole (${length} characters). Split it up.`;
