All commands use `scripts/cdp.mjs`. Copy the full unique `<target>` prefix shown by `list` (for example `6BE827FA`); ambiguous prefixes are rejected.

## Pages and inspection

```bash
scripts/cdp.mjs list                              # open tabs with target prefixes
scripts/cdp.mjs tabsjson                          # compact { ref_id, title, url } records
scripts/cdp.mjs snap <target> [lineno] [short|medium|long]
scripts/cdp.mjs find <target> <pattern> [lineno] [short|medium|long]
scripts/cdp.mjs html <target> [selector]          # full page or element HTML
scripts/cdp.mjs htmlref <target> <id>             # latest snapshot element HTML
scripts/cdp.mjs net <target>                      # resource timing entries
```

`snap` returns bounded JSON with numbered lines and stable element IDs for the current tab bridge. Use `next_lineno` to continue. A new snapshot replaces previous element IDs.

## Screenshots

```bash
scripts/cdp.mjs shot <target> [file]              # viewport only; prints DPR
scripts/cdp.mjs shotel <target> <selector> [file] # scrolls element into view + 10px padding
scripts/cdp.mjs shotref <target> <id> [file]      # element from latest snapshot
```

## Navigation, interaction, and JS

```bash
scripts/cdp.mjs open [url]                        # open new tab; Chrome may show an Allow prompt
scripts/cdp.mjs nav <target> <url>                # navigate and wait for load
scripts/cdp.mjs click <target> <selector>         # click one visible unique CSS selector
scripts/cdp.mjs clickref <target> <id>            # click latest snapshot element
scripts/cdp.mjs clickxy <target> <x> <y>          # click at CSS pixel coords (image px / DPR)
scripts/cdp.mjs type <target> <text>              # type at verified editable focus (supports cross-origin iframes)
scripts/cdp.mjs typeref <target> <id> <text>      # focus snapshot element and type
scripts/cdp.mjs loadall <target> <selector> [ms]  # click "load more" until gone (default 1500ms)
scripts/cdp.mjs eval <target> <expr>              # evaluate JS (avoid index selection across mutations)
scripts/cdp.mjs evalraw <target> <method> [json]  # raw CDP command passthrough
scripts/cdp.mjs stop [target]                     # stop daemon(s)
```
