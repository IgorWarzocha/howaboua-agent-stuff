# Suggestions

A draft of your next message, ready when the agent is done.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-suggestions
```

It starts on. To turn it off, open **Suggestions** in Settings and switch off **Suggest my next message**. It uses the conversation's own model unless you pick another.

After a reply, a draft appears under the empty message box. Click it, or press the right arrow in the box, to put it in. It is never sent by itself. Typing or **Esc** makes it go away.

Drafts are written only while somebody has the conversation open. The conversation's own model gets the whole conversation again, which its provider mostly reads from the prompt cache. Another model, or a long conversation the provider doesn't cache, gets only excerpts of recent messages and replies. Either way it counts towards your usage. Under **Instructions** you can say what kind of next step you want.
