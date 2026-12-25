# No way back from the Plugins page

**Proposal for Roam**, then a PR. Seen in 1.11.0, still there in 1.12.0.

## What happens

You're in a chat, Roam says a plugin changed, and you open the Plugins page to apply it. The title bar there only has the Pi logo, which goes to Home. To get back you have to find your chat again.

## What we'd like

An arrow in the title bar that goes back to where you came from. Just the icon, with “Back” as its label for screen readers and on hover. Without an earlier page it goes to Home.

## Where

- The page is `PluginsAppView` in `apps/roam/plugins/chrome/plugins-page.tsx`.
- `TitleBarItem` puts a control into the title bar. The logo is `HomeMark` in `title-bar.tsx`.

## What we do meanwhile

PCC adds the arrow: [`back-from-plugins.tsx`](../../roam/plugins/codex-conversion/ui/back-from-plugins.tsx). It's a good start for the PR, with one gap: it remembers the chat only until the page reloads, so after a restart the arrow goes to Home. In Roam itself the link that opens the page could carry the address along.

Remove ours when Roam has its own.
