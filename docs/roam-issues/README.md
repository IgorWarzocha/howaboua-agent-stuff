# Issues for Pi and Roam

Things we found in Pi and Roam that should go upstream. Pi isn't taking issues over the holidays, so they wait here.

| What                                                                                    | Kind                | Upstream now                                                     |
| --------------------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------- |
| [Old broken tool calls block a chat after a model switch](./broken-tool-call-replay.md) | Bug in Pi           | Still there in 1.12.0                                            |
| [No way back from the Plugins page](./plugins-page-back.md)                             | Proposal, then a PR | Still there in 1.12.0                                            |
| [A version bump asks for a restart](./restart-after-version-bump.md)                    | Bug in Roam         | Mostly fixed in 1.12.0. Plugins with external packages still ask |
| [No picture on a chat's row](./chat-row-picture.md)                                     | Proposal, then a PR | Still missing in 1.12.0                                          |
| [Choose which models a provider offers](./model-selection.md)                           | Proposal, then a PR | Still missing in 1.12.0                                          |
| [Let a chat accept commands from selected agents](./agent-command-bridge.md)            | Proposal, then a PR | Still missing in 1.12.0                                          |
| [No plugin page in the coding app beside the sidebar](./coding-content-page.md)        | Proposal, then a PR | Still missing in 1.12.0                                          |

## Before you file one

Read [Pi's contribution guide](https://github.com/earendil-works/pi/blob/main/CONTRIBUTING.md) again. As of December 2026:

- **Write it yourself.** They don't want text written by an AI, and block accounts that send a lot of issues made by agents. The notes here are facts and steps to write from, not text to paste.
- Use one of their two issue forms. Keep it to one screen.
- New people's issues close by themselves. Maintainers look through them and reopen the good ones.
- **No PR before a maintainer answers an issue with `lgtm`.** `lgtmi` only covers issues.
- Avoid Friday to Sunday.

Try it on the latest release first. It may be fixed by then.

## Adding one

One file per issue: what happens, how to see it, what we'd expect, where it is in their code and what we do about it meanwhile. Add a row above. Once it's filed, link the issue there. Delete the file when a release fixes it and our workaround is gone.
