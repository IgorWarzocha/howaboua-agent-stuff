from pathlib import Path
def logo():
 return '<span class="logo">'+''.join('<i>'+x+'</i>' for x in 'Howaboua')+'</span>'
def scene(name,start,end,content,track=1):
 return f'<section class="clip" id="{name}" data-start="{start}" data-duration="{round(end-start,3)}" data-track-index="{track}">{content}</section>'
def robot():
 return '''<svg class="bot" viewBox="0 0 200 175"><g stroke="#12180e" stroke-width="8" stroke-linejoin="round"><path d="M100 55V10"/><circle cx="100" cy="13" r="9" fill="var(--rust)"/><rect x="7" y="68" width="186" height="56" rx="18" fill="var(--blueprint)"/><rect x="24" y="36" width="152" height="129" rx="40" fill="var(--acid)"/><rect x="42" y="58" width="116" height="69" rx="25" fill="#12180e"/></g><g class="eyes" fill="var(--ink)"><rect x="68" y="76" width="14" height="32" rx="6"/><rect x="116" y="76" width="14" height="32" rx="6"/></g><path d="M85 144h30" stroke="#12180e" stroke-width="7" stroke-linecap="round"/></svg>'''
def chart(label,task,before,after,ratio,context):
 return f'''<div class="kicker">{label}</div><h2>{task}</h2><div class="big">{ratio}<em>×</em></div><div class="faster">faster</div><div class="plot"><div>main <b>{before} ms</b></div><aside></aside><div>dev <b>{after} ms</b></div><aside class="short" style="width:{100/ratio}%"></aside></div><div class="source">{context}<br>Local medians · 21 runs · Node 26</div>'''
rows=''.join(f'<div class="row"><u style="width:85px;background:var(--blueprint)"></u><u style="width:{190+i*97%420}px"></u><u style="width:{50+i*23%100}px"></u></div>' for i in range(3980,4001))
html='''<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="assets/theme.css"><link rel="stylesheet" href="style.css"><script src="assets/gsap.min.js"></script></head><body>
<main id="film" data-composition-id="pi" data-start="0" data-duration="30.55" data-width="1080" data-height="1080">
<audio id="beat" class="clip" data-start="0" data-duration="30.55" data-track-index="4" src="assets/mix.wav"></audio>'''
html+=scene('paper',0,30.55,'<div class="grid"></div>',0)
html+=scene('intro',0,4.1,f'''<div class="feed">{rows}</div><div class="shade"></div><h1>Where did<br>we mention<br><em>saffron?</em></h1><div class="ago"><strong>4,000</strong> messages.<br>One mention.</div>{robot()}''')
html+=scene('find',4.1,8.73,'''<div class="kicker">Pi / History</div><h2>Search the chat.</h2><div class="query"><span>history</span> <b>search</b> <i>"saffron"</i><s></s></div>
<div class="scan">''' + ''.join(f'<u style="height:{24+(i*71)%96}px"></u>' for i in range(67))+'''</div><div class="hit"><label>1 match</label><p>Check the database<br>migration 8 <mark>saffron</mark></p></div>''')
html+=scene('history',8.73,13.11,chart('Pi / History','Literal search',30.51,'0.92',33,'4,000 messages · one match'))
html+=scene('notes',13.11,17.47,chart('Pi / Notes','Read a note',17.99,'0.48',37,'100 notes × 20 revisions'))
html+=scene('book',17.47,26.19,'''<div class="kicker">Pi / Psychoscript Notebook</div><h2 id="save">Save a checkpoint.</h2><h2 id="resume">After a restart…</h2><div class="editor"><div class="spine"></div><div class="code"><small>01</small> <span>const</span> job = <em>"saffron"</em></div><div class="saved">✓ Checkpoint saved</div><div class="load">✓ Checkpoint restored</div><div class="code second"><small>02</small> <span>text</span>(job)</div><div class="out">→ saffron</div></div>''' +robot())
html+=scene('end',26.19,30.55,'''<div id="sign">'''+logo()+'''<span class="dev">.dev</span></div><h2>Pick up where<br>you left off.</h2><div class="cta">Pi extensions <span>/</span> PR #674</div>''' +robot())
html+=scene('brand',0,26.19,logo()+'<span class="tag"> / vibe</span><span class="pr">Pi · PR #674</span>',2)
html+=scene('rail',0,30.55,'<div></div>',3)
html+='''</main><script>'''+Path('motion.js').read_text()+'''</script></body></html>'''
Path('index.html').write_text(html)
