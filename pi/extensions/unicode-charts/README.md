# Pi Unicode Charts

Charts in your terminal, drawn with text. Ask the agent to chart something and it just appears in the chat.

## Install

```bash
pi install npm:@howaboua/pi-unicode-charts
```

## Use

```chart
type: bar
title: Monthly net change
data:
Jan -8
Feb 5
Mar 12
Apr -3
```

Supported types are `bar`, `line`, `scatter`, `sparkline`, and `heatmap`.
Bar, line, and scatter rows use `Label value`; sparklines accept a row of
numbers; heatmap rows use `Label value value …`. Values may be separated by
whitespace, commas, tabs, or pipes. `histogram` aliases `bar`.

The extension gives the model a short format hint and renders completed
`chart` fences up to 80 columns wide. Charts are display-only: ordinary,
invalid, and unfinished fences remain unchanged, and original messages stay in
the session and model context.
