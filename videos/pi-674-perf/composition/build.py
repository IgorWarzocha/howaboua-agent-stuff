from pathlib import Path

# Each pair is main, PR in milliseconds. Keep sub-ms precision on screen.
pages = [
    (0, "Pi performance", "16 packages changed  /  307 files", [
        ("Execution", "Shell, TTY, patches, previews"),
        ("Agent state", "History, Notes, saved sessions"),
        ("Codex", "Usage tracking and tool approvals"),
        ("Observatory", "Live and full session indexing"),
    ], "Local benchmarks  /  main 79126405 → PR 9116fc83"),
    (4, "Codex Conversion", "Shell, notebook and rendering latency", [
        ("Shell · 3 idle sessions", "1,008", "4.10"),
        ("Shell · solo", "3.25", "2.98"),
        ("Pipe · 4 MiB", "185.17", "24.81"),
        ("TTY · 2 MiB", "224.03", "11.64"),
        ("TS · read retained 1 MiB", "88.95", "1.73"),
        ("400 lines · 16 previews", "51.27", "0.61"),
        ("Patch · 15 MB", "137.10", "43.44"),
    ], "35 MB patch: fixed a false overflow after a successful edit."),
    (12, "Agent Comms", "History, Notes and saved sessions", [
        ("Literal hit · 4k messages", "30.51", "0.918"),
        ("Ranked hit · 4k messages", "1.28", "0.569"),
        ("Read · 100 × 20 revisions", "17.99", "0.483"),
        ("Search · 2k unique notes", "38.30", "3.76"),
        ("Index lookup · 5k sessions", "2.51", "0.104"),
        ("Saved search · 2k messages", "36.55", "11.91"),
    ], "Node 26  /  Warm lookups. Saved search includes loading and verifying the session."),
    (19, "Codex Provider", "Local usage tracking  /  11 paired runs", [
        ("10 ledger writes", "277.6", "2.21"),
    ], "Local median, not model latency.<br><br>Optional WebSocket prewarming connects while you type without sending a prompt."),
    (24, "Codex Guardian", "Argument checks  /  3 regex rules", [
        ("First check", "21.39", "21.74"),
        ("Repeat check", "22.30", "0.063"),
        ("20 checks total", "445", "23"),
    ], "Guardian reuses the isolated checker after the first call. Median of 9 runs, excluding model review."),
    (29, "Observatory", "1,000 sessions  /  6,000 messages", [
        ("One new message", "16.75", "1.18"),
        ("Unchanged rescan", "12.96", "4.86"),
    ], "SQLite indexer across 20 directories.<br>Median of 21 runs, excluding debounce and dashboard rendering."),
    (34, "Agent Comms MCP", "Notes search  /  10,000 notes", [
        ("1% subtree", "2.17", "0.27"),
        ("50% subtree", "0.41", "3.96"),
    ], "Same common term. Searching 100 notes got faster.<br>Searching 5,000 took nearly 10× as long."),
    (39, "Pi integrations", "Network and streaming changes", [
        ("GitHub Watch", "PR polling: 4 requests → 1"),
        ("Browser", "Reuse SSH and CDP connections"),
        ("Sandbox", "Poll less and send only new output"),
        ("Live Voice", "Keep tool completions when the connection slows"),
    ], "Full diff  /  howaboua-agent-stuff  /  PR #674"),
]

logo = ''.join(f'<i>{c}</i>' for c in 'Howaboua')
film = f'''<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="assets/theme.css"><link rel="stylesheet" href="style.css">
<script src="assets/gsap.min.js"></script></head><body>
<main data-composition-id="pi" data-start="0" data-duration="44" data-width="1080" data-height="1080">
<audio id="music" class="clip" data-track-index="2" data-start="0" data-duration="44" src="assets/mix.wav"></audio>
<header><div><span class="logo">{logo}</span> / vibe</div>Pi extensions &nbsp; / &nbsp; PR #674</header>'''
motion = 'const tl=gsap.timeline({paused:true});window.__timelines={pi:tl};'
for i, (start, title, sub, rows, note) in enumerate(pages):
    duration = (pages[i+1][0] if i+1<len(pages) else 44)-start
    film += f'<section id="p{i}" class="clip" data-track-index="1" data-start="{start}" data-duration="{duration}"><h1>{title}</h1><h2>{sub}</h2>'
    if len(rows[0]) == 3:
        film += '<div class="row head">Workload<span>main · ms</span><span>PR · ms</span><span>time Δ</span></div>'
    for label, *values in rows:
        if len(values)==1:
            film += f'<div class="wide item"><b>{label}</b><span>{values[0]}</span></div>'
            continue
        a,b = values
        x,y = [float(n.replace(",","")) for n in values]
        loss = "loss" if y>x else ""
        delta = (y/x-1)*100
        change = f'{delta:+.1f}%' if delta<100 else f'{delta:+.0f}%'
        if len(rows)>3:
            film += f'<div class="row item">{label}<span>{a}</span><span>{b}</span><span>{change}</span></div>'
        else:
            film += f'<div class="compare item {loss}"><span>{a} → {b} &nbsp; <b>{change}</b></span>{label}'
            for value in (x,y):
                film += f'<div class="bar" style="width:{value/max(x,y)*100}%"></div>'
            film += '</div>'
    film += f'<div class="note">{note}</div><footer>howaboua.dev<span>0{i+1} &nbsp; / &nbsp; 08</span></footer><div class="track"></div></section>'
    motion += f'tl.from("#p{i} .track",{{scaleX:0,duration:{duration},ease:"none"}},{start});'
    if i:
        motion += f'tl.from("#p{i} .item",{{y:16,opacity:0,stagger:.052,duration:.24}},{start});'
    if 3<=i<=6:
        motion += f'tl.from("#p{i} .bar",{{scaleX:0,duration:.65,stagger:.055,ease:"power2.out"}},{start+.12});'
film += '<div id="clawa"></div>'

# Atlas coordinates are absolute so a render worker can seek to any frame.
def pose(at, row, col):
    return f'tl.set("#clawa",{{backgroundPosition:"{-144*col}px {-156*row}px"}},{at:.3f});'

def gesture(at, row, holds):
    frames = ""
    for col, hold in enumerate(holds):
        frames += pose(at, row, col)
        at += hold / 1000
    return frames

for at in (0, 43):
    motion += gesture(at, 3, [140, 130, 140, 160])
    motion += pose(at+.57, 0, 0)
for at in (1, 8, 16, 22, 27, 32, 40):
    motion += gesture(at, 0, [280, 110, 110, 140, 140, 320])
for at in (4, 12, 19, 24, 29, 34):
    motion += gesture(at, 8, [150, 140, 150, 140, 140, 220])
    motion += pose(at+1, 10, 2)
motion += gesture(35.5, 5, [120, 120, 130, 140, 140, 150, 150, 340])
motion += gesture(39, 4, [120, 120, 150, 120, 160])
Path("index.html").write_text(film+"<script>"+motion+"</script></main></body></html>")
