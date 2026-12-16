import csv, json, html
from pathlib import Path

rows=list(csv.DictReader(open('../comparison.csv')))
first,second=map(json.loads,Path('../trace.jsonl').read_text().splitlines())
winner=json.loads(second['output'][0])
assert len(rows)==94 and first['calls']==1 and second['calls']==0
assert int(first['output'][0])==sum(float(row['dev_ms'])<float(row['main_ms']) for row in rows)
logo='<span class="logo">'+''.join('<i>'+letter+'</i>' for letter in 'Howaboua')+'</span>'
def notebook():
    return '''<div class="book"><div class="leaves"></div><div class="cover">
    <div class="rings">'''+('<b></b>'*12)+'''</div><div class="sticker" data-layout-allow-occlusion>Pi<span data-layout-allow-occlusion>.</span></div>
    <div class="stamp" data-layout-allow-occlusion>Psychoscript<br>Notebook</div><div class="elastic"></div>
    <svg viewBox="0 0 250 110"><path d="M 9 68 C 97 -20 164 28 37 82 C 127 29 154 19 131 59 C 113 91 203 25 185 52 Q 163 83 235 27 M 31 99 L 222 74" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/></svg>
    </div></div>'''
def grid():
    return '<div class="dots">'+''.join('<i class="'+('win' if float(row['main_ms'])>float(row['dev_ms']) else 'loss')+'"></i>' for row in rows)+'</div>'
def scene(id,a,b,content,lane=1):
    return f'<section class="clip" id="{id}" data-start="{a}" data-duration="{round(b-a,3)}" data-track-index="{lane}">{content}</section>'
def prompt(t):
    return f'<div class="ask"><b>You</b><div>{t}</div></div>'
def line(t):
    return '<div class="line">'+html.escape(t)+'</div>'
def source(i):
    return ''.join(line(s) for s in i['source'].splitlines())
t=37.1
film='''<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="assets/theme.css"><link rel="stylesheet" href="style.css"><script src="assets/gsap.min.js"></script></head><body>
<main data-composition-id="pi" data-start="0" data-duration="37.1" data-width="1080" data-height="1080">
<audio id="music" class="clip" data-start="0" data-duration="37.1" data-track-index="6" src="assets/mix.wav"></audio>'''
film+=scene('paper',0,t,'<div class="grid"></div>',0)
film+=scene('front',0,4.10,'''<h1>My Pi agent<br>has a <em>notebook.</em></h1>'''+notebook()+'''<div class="aside">I gave it our<br><strong>benchmark<br>results.</strong></div><svg class="arrow" viewBox="0 0 290 140"><path d="M268 12 Q245 129 20 94 M65 55 L17 94 L64 128" stroke="currentColor" stroke-width="7" fill="none" stroke-linecap="round"/></svg>''')
film+=scene('ask1',4.10,8.73,prompt('How many Agent Comms<br>benchmarks got faster?')+'''<div class="layer">Pi agent <span>/ exec</span></div><div class="firstcode">'''+''.join(line(l) for l in first['source'].splitlines()[:3])+'''</div><div class="cmd">1 file read <span>→ 94 rows</span></div>''')
film+=scene('analyse',8.73,17.47,'''<div class="layer">Inside the agent’s notebook</div><h2>94 timings.</h2>'''+grid()+'''<div class="formula">'''+line(first['source'].splitlines()[-2])+'''</div><div class="verdict"><em>'''+first['output'][0]+''' faster</em><span>'''+first['output'][1]+''' slower</span></div><div class="foot">Local runs on Node 26 &nbsp; / &nbsp; main vs dev</div>''')
film+=scene('restart',17.47,21.83,'''<h2>Checkpoint saved.</h2><h2 class="again">Fresh process.</h2>'''+notebook()+'''<div class="slip">rows <span>94</span>'''+grid()+'''</div><div class="foot">Same session. Checkpoint restored.</div>''')
film+=scene('ask2',21.83,26.19,prompt('And History search?<br>4,000 messages.')+'''<div class="layer">Pi agent <span>/ next exec cell</span></div><div class="secondcode">'''+source(second)+'''</div><div class="restored">rows <b>94 restored</b></div><div class="noread">No second file read.</div>''')
film+=scene('answer',26.19,32.74,'''<div class="layer">Pi agent <span>/ result</span></div><h2>One match in<br>4,000 messages.</h2><div class="explain">Pi History · literal search</div>
<div class="bars"><div>main <b>'''+f"{winner['main']:.2f}"+''' ms</b></div><u></u><div>dev <b>'''+f"{winner['dev']:.2f}"+''' ms</b></div><u></u></div><div class="gain">'''+f"{winner['main']/winner['dev']:.0f}"+'''× faster</div><div class="foot">Local benchmark · Node 26 · median of 21 runs</div>''')
film+=scene('back',32.74,t,notebook()+'''<div class="finish">New in Pi Codex Conversion</div><h2>Psychoscript<br>Notebook</h2><div class="route">/codex <span>→</span> General</div><div class="site">'''+logo+'''<b>.dev</b></div>''')
film+=scene('mast',0,32.74,logo+'<span class="vibe"> / vibe</span><span class="pr">Pi &nbsp;/&nbsp; #674</span>',3)
film+=scene('progress',0,t,'<div></div>',4)
Path('index.html').write_text(film+'<script>'+Path('motion.js').read_text()+'</script></main></body></html>')
