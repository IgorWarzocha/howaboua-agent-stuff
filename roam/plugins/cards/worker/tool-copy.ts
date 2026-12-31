// What the agent reads besides the guide. Say each thing once.
export const DESCRIPTION = "Cards: interactive UI drawn in the chat";

export const DRAW =
	'{parts: ["Table", "Badge"]}→how to write a card with them. {card}→drawn in the chat';

export const PARTS = "New parts needed. Repeat a request to recover the guide";

export const CARD = "openui-lang program";

/** Always in the prompt: without it the agent never thinks of drawing one. */
export const STANDING = `cards: interactive, inline, non-blocking. User compares, explores, plans, ticks off, fills in visual form, calculates, reads numbers or follows steps → card, not Markdown table or checklist. @ToAssistant click → chat reply, no Inbox notification. Formal blocking decisions, structured questionnaires or manual handoffs/approvals for Inbox across desktop and phone → Inbox ask/request tool when available. Amount or choice open → recalculating Slider, Input or Select, not table of cases. Numbers over time → Chart. One fact or a sentence or two enough → plain text. Game or page staying open beside chat → html_widgets if available, not card.
First: {parts: ["Table", "Badge"]} with all needed parts → guide. Then {card} → draw. state → live shared checklist/choice/number values. Always included: Col Row Card Title Text Button. Others: Box Grid Carousel Divider Spacer Caption Label Badge Icon Link Image Markdown Quote Code Math List IconButton Pressable Form Input TextArea Select RadioGroup SegmentedControl Checkbox Slider DatePicker Timer Table Chart Flashcard Celebration HtmlView Drawing. Also ask for Entity → chat mentions and attached files, Shared → checklist, choice or number everyone sees, lists → card adds, removes, ticks, filters or sorts items. stats → groups, averages, percentages, finance, units. dates → date maths. text → plurals, durations, splitting.`;

export const DRAWN =
	"Added to chat. Don’t repeat card. Only @ToAssistant → reply queued for after this turn.";

export const refused = (problems: readonly string[], unread: boolean) =>
	`Not shown, fix and send the whole card again:\n${problems.map((problem) => `- ${problem}`).join("\n")}${unread ? "\nNo parts requested yet. Request parts first" : ""}`;

export const unknownParts = (names: readonly string[]) =>
	`No such part: ${names.join(", ")}. Names in your instructions`;
