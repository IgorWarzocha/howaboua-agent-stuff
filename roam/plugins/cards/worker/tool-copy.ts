// What the agent reads besides the guide. Say each thing once.
export const DESCRIPTION = "Cards: interactive UI drawn in the chat";

export const DRAW =
	'{parts: ["Table", "Badge"]}→how to write a card with them. {card}→drawn in the chat';

export const PARTS =
	"Names of all parts the card needs. New ones only, on later cards";

export const CARD = "openui-lang program";

/** Always in the prompt: without it the agent never thinks of drawing one. */
export const STANDING = `cards: answer with an interactive card in the chat, drawn in seconds. User compares, chooses, plans, ticks off, fills in, calculates, reads numbers or follows steps→card, no Markdown table, checklist or question list instead. You need a decision or details from the user→card with the options. Amount or choice still open→Slider, Input or Select that recalculates, not a table of cases. Numbers over time→Chart. One fact, or a sentence or two does it→just write. Page they keep beside the chat, or a game→html_widgets, not a card.
First call {parts: ["Table", "Badge"]}, everything the card needs → how to write it. Second call {card} → drawn. Always included: Col Row Card Title Text Button. Others: Box Grid Carousel Divider Spacer Popover Caption Label Badge Icon Link Markdown Quote Code Math List IconButton Pressable Form Input TextArea Select RadioGroup SegmentedControl Checkbox Slider DatePicker Timer Table Chart Image Flashcard Celebration HtmlView Drawing. Not parts but ask the same way: lists → card adds, removes, ticks, filters or sorts items. stats → groups, averages, percentages, finance, units. dates → date maths. text → plurals, durations, splitting.`;

export const DRAWN =
	"Shown to the user. Don't repeat its content in text. Clicks and form answers arrive as the user's message, so end your turn";

export const refused = (problems: readonly string[], unread: boolean) =>
	`Not shown, fix and send the whole card again:\n${problems.map((problem) => `- ${problem}`).join("\n")}${unread ? "\nYou haven't asked for any parts yet. Do that first" : ""}`;

export const unknownParts = (names: readonly string[]) =>
	`No such part: ${names.join(", ")}. The names are in your instructions`;
