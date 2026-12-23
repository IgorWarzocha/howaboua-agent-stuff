---
"@howaboua/pi-browser": patch
---

**BREAKING**

- Saved code that reads `open` or `find` results needs a change. `content` is now text with the element numbers in it, and `elements` is gone.

**FEATURES**

- The agent sees and uses embedded frames, such as card forms and logins.
- After a click or keystroke the agent is told what changed, so it rarely has to read the page again. Pages take a third to a half of the text they did.
- Hover, scroll, upload files, go back, forward or reload, and wait for something to go away.
- “Are you sure?” dialogs no longer freeze the tab. They’re dismissed and reported, unless the agent means to accept.
- Open a blank tab with `about:blank`.

**FIXES**

- Element numbers stay the same until the element leaves the page.
- Styled checkboxes work, pages open even if an image never loads, and element screenshots on scrolled pages show the right area.
- The mouse button is released if you interrupt a click.
