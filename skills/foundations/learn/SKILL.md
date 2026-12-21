---
name: learn
description: "Use after a task where guidance, a prompt, or a skill was wrong, unclear, or caused a guess, retry, or correction, to decide whether to tighten it in place."
---

Default to doing nothing when existing instructions were sufficient or the failure was a one-off, such as a transient outage or isolated quirk.

When a recurring gap caused guesswork, retries, or a user correction, locate the exact sentence in the owning file, such as repository guidance, a skill, a prompt template, or durable notes. If the change restructures repository guidance or a reusable skill, load an applicable authoring skill before editing.

Tighten the owning text in place instead of appending:

- Reword the offending sentence into a general rule that covers this case and similar ones.
- Rewrite or remove a sentence that was simply wrong.
- Merge with a nearby sentence that covers the same ground.
- Add a new sentence only when nothing existing covers the gap, and keep it to one sentence.

Never append dated logs, change history, "lessons learned" lists, or one-off examples. The file should read as if it had always been written that way. If your edit made the file longer, make one more pass to shorten it.

Edit only instruction files within your current scope and ownership. Do not delete whole skills, widen permissions, or override explicit user decisions. When the owning file is read-only or outside your scope, report the existing sentence and your proposed replacement instead of editing it.

If you changed a file, report the path and what changed in one line.
