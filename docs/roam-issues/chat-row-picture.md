# A plugin can't put a picture on a chat's row in the sidebar

**Missing in Roam** 1.12.0.

## What happens

Our Bots plugin gives a chat a face. People expect it beside the chat's name in the sidebar, and there is no way to put it there.

A kind's rows get their icon from `CodingRailRows`. The first plugin to name a kind wins, and the coding app itself names the session kind. So nobody else can add an icon, a mark or a line to a chat's row. The only other way is to replace `RailRowView` for every row, and the built-in one can't be reused inside the replacement.

## How to see it

1. Contribute `{ kind: SessionWorkspace.name, icon: MyIcon }` to `CodingRailRows` from a plugin.
2. Open the coding app. The rows look as before, and Roam reports that the rail rows are contributed twice.

## What we'd expect

A plugin can add an icon to some chats' rows and leave the rest of the row alone. For example a registry of its own that gets the row and may answer with nothing.

## Where it is

`plugins/coding/registries.ts`, `composeRows`, and `plugins/coding/rail-row-view.tsx`.

## Meanwhile

`RailFaces` in `roam/plugins/bots/ui/rail.tsx` styles the rows from outside, through `data-coding-row` and `data-coding-row-name`. If Roam renames those, the pictures disappear and nothing else breaks. After a Roam update, check that the faces are still there.
