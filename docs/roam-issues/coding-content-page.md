# A plugin can't show a page in the coding app beside the sidebar

**Missing in Roam** 1.12.0.

## What happens

A plugin's sidebar row can't open a page in the main area and keep the rail in use.

- A `CodingRailSections` header control can only draw in the rail. The address it links to either swaps the app (`?app=<plugin>`: no rail), draws a view outright (`?view=<id>`: no app, so no rail), or opens a modal route over the page (the rail stays visible, but the frame's modal takes the page).
- The coding app's hosted views need a focus target. The Pi root is the app's start (the focus is `null` there), so a `workspaceView` offered on the Pi kind never draws in the app.
- A thing's view does draw in the rail's main area, but a thing at Pi also lists as a content row in the rail itself, beside the row that opened it.

## How to see it

1. Register an unlisted app (`appView`), link to it from a rail header control, and press it: the sidebar goes away with the app.
2. Register `workspaceView(self, { ..., kinds: [Pi] })` and open the Pi root with `?app=pi.coding.app`: the start screen shows, not the view.
3. Open `?view=<id>` for a workspace view: the view draws full-page, with no coding app around it.

## What we'd expect

A way to add a screen to the coding app's main area beside the rail, with an address and a history entry, in which the rail stays in use and a row stays selected while the screen shows — as the Inbox does.

## Where it is

- `plugins/coding/app-frame.tsx` (`AppFrame`): the rail and the main element beside it.
- `plugins/coding/coding-app.tsx` (`useMainArea`): hosted only when the focus is not null.
- `src/things/app-order.js` (`pickApp`): `?view=` draws no app; the focus at the app's root is null.
- `plugins/coding/contract.web.ts`: the rail's registries (`CodingRailSections`).

## Meanwhile

The routines plugin's page (`roam/plugins/routines/page.tsx`) is a modal route (`?modal=howaboua.routines.page`) that portals itself into the coding app's content element (`[data-coding-app] > main`). While it shows, it makes that element its containing block and marks the screen under it inert; the rail stays in use, and a link out of the page (a rail row) closes it. After a Roam update, check the selector, the portal and the inert screen.
