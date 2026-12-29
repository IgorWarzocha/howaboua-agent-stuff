// What the agent reads besides the guide. Say each thing once.
export const DESCRIPTION = "Cards: interactive UI drawn in the chat";

export const DRAW =
	'{parts: ["Table", "Badge"]}→how to write a card with them. {card}→drawn in the chat';

export const PARTS = "New parts needed. Repeat a request to recover the guide";

export const CARD = "openui-lang program";

/** Always in the prompt: without it the agent never thinks of drawing one. */
export const STANDING = `cards: answer with an interactive card in the chat, drawn in seconds. User compares, explores, plans, ticks off, fills in a visual form, calculates, reads numbers or follows steps→card, no Markdown table or checklist instead. Cards are non-blocking inline UI (@ToAssistant sends a chat reply when clicked, no Inbox notification); for formal blocking decisions, structured questionnaires, or manual handoffs/approvals that belong in Inbox across desktop and phone, use an Inbox ask/request tool when available. Amount or choice still open→Slider, Input or Select that recalculates, not a table of cases. Numbers over time→Chart. One fact, or a sentence or two does it→just write. Game or page that stays open beside the chat→html_widgets if available, not a card.
First call {parts: ["Table", "Badge"]}, everything the card needs → how to write it. Second call {card} → drawn. Call state to read back live shared checklist/choice/number values. Always included: Col Row Card Title Text Button. Others: Box Grid Carousel Divider Spacer Caption Label Badge Icon Link Image Markdown Quote Code Math List IconButton Pressable Form Input TextArea Select RadioGroup SegmentedControl Checkbox Slider DatePicker Timer Table Chart Flashcard Celebration HtmlView Drawing. Also ask for Entity → chat mentions and attached files, Shared → checklist, choice or number everyone sees, lists → card adds, removes, ticks, filters or sorts items. stats → groups, averages, percentages, finance, units. dates → date maths. text → plurals, durations, splitting.`;

export const DRAWN =
	"Added to chat. Don’t repeat the card. Only @ToAssistant sends a reply, queued for after this turn.";

export const refused = (problems: readonly string[], unread: boolean) =>
	`Not shown, fix and send the whole card again:\n${problems.map((problem) => `- ${problem}`).join("\n")}${unread ? "\nYou haven't asked for any parts yet. Do that first" : ""}`;

export const unknownParts = (names: readonly string[]) =>
	`No such part: ${names.join(", ")}. The names are in your instructions`;
