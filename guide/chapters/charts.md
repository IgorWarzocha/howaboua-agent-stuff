# Chart your figures in the terminal

Plot a year of bookings in a Pi reply, then use the same figures to find out whether your busiest month was also the fastest growing. Unicode Charts draws the bars and lines with text, so you won't need an image viewer.

## Plot a year of bookings

Use the latest [Pi terminal](terminal.html). If you have the Extensions or Stuff bundle, you already have [Unicode Charts](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/unicode-charts). Otherwise, run these commands at your terminal prompt to install it and start Pi:

```sh
pi install npm:@howaboua/pi-unicode-charts
pi
```

Give Pi the numbers in the order you want them to appear. Ask for a bar chart so you can read the month under each bar.

> Draw a Unicode bar chart titled "Bookings by month". Keep the months in calendar order. Jan 32, Feb 36, Mar 55, Apr 49, May 68, Jun 80, Jul 120, Aug 96, Sep 80, Oct 62, Nov 45, Dec 65. Above the chart, tell me which month had the most bookings and how much it grew compared with the previous month.

![The reply includes the chart and the change from June to July.](images/pi-chart.webp)

Look for twelve bars with July the tallest. June had 80 bookings and July had 120. The extra 40 bookings are half of June's total, so July was up 50%.

## Find the fastest growth

Pi keeps the original data in the conversation. Ask a follow-up without pasting the figures again:

> Now chart the percentage change from each month to the next as a line. Start with February. Show the calculation for the biggest percentage increase.

This time the high point should be March. Bookings went from 36 to 55, a gain of 19. Divide 19 by February's 36 and you get about 53%. July added more bookings, but March grew faster.

A line chart labels the first and last points. Ask for a **scatter** chart to see the same points without the connecting line, or go back to bars to see each month labelled.

## Fit more into less space

For a one-line summary, ask for a **sparkline** of the original bookings. The numbers on either side give the lowest and highest values, 32 and 120. December actually ended at 65.

To compare quarters, ask for a **heatmap**:

> Use the original booking counts. Draw a heatmap with one row per quarter, labelled Q1 to Q4. Put the three months of each quarter in calendar order from left to right.

Look for the solid block at the start of Q3. That's July again.

## Get a readable chart

If the month names run together or get cut short, widen the terminal or ask for six months at a time. Pi uses up to 80 columns for a chart and needs at least 24 available.

If you see text instead of a chart, wait for Pi to finish. It only draws a complete block labelled `chart`. To check the format, try this:

> Reply with just a fenced `chart` block. Use `type: bar`, then `title: Summer bookings`, then `data:`, each on its own line. Under that put one month and number per line: Jun 80, Jul 120, Aug 96.

If those three bars appear but your own figures lose a row, check the units. Ask Pi to write `Jul 120` rather than `Jul 120 bookings` and put the units in the title.
