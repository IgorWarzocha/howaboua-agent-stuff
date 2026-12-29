# Suggestions

A draft of your next message, ready when the agent is done.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-suggestions
```

It starts on. To turn it off, open **Suggestions** in Settings and switch off **Suggest my next message**. It uses the conversation's own model unless you pick another.

After a reply, a suggestion appears inside the empty message box, or below it if your browser doesn’t support inline previews. On a phone, tap the checkmark. On a keyboard, press **Tab** or **Right Arrow** to put it in your draft. You can also click the suggestion. It won’t send until you do. Start typing to dismiss it, or press **Esc** to dismiss it and use Tab to move focus.

Drafts are written only while somebody has the conversation open. The conversation's own model gets the whole conversation again, which its provider mostly reads from the prompt cache. Another model, or a long conversation the provider doesn't cache, gets only excerpts of recent messages and replies. Either way it counts towards your usage. Under **Instructions** you can say what kind of next step you want.
