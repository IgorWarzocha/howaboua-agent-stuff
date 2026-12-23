---
"@howaboua/pi-browser": patch
---

- **Saved code that reads `open` or `find` results needs a change.** `content` is now a string with element numbers in the text, and `elements` is gone.
- See and use embedded frames, including cross-site ones such as card forms and logins.
- Clicking and typing now tell the agent what changed on the page, so it rarely has to read it again.
- Element numbers stay the same until the element leaves the page.
- "Are you sure?" dialogs no longer freeze the tab. They are dismissed and reported. Repeat the action with `accept_dialog` to accept one.
- Hover, scroll, upload files, go back, forward or reload, and wait for something to go away.
- Pages take about half to a third of the text they did, with tables and lists kept readable.
- Styled checkboxes work. Pages open even if an image never loads. Element screenshots on scrolled pages show the right area.
- Browser releases the mouse button if you interrupt a click before Chromium confirms the press.
- Open a blank tab with `about:blank`. Navigating clears element IDs from the previous page.
