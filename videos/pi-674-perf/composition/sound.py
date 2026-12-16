"""Original 120 BPM bed. One bar = two seconds."""
import math,random,wave,array
sr=48000
rng=random.Random(674)
L=44
buf=array.array('f',[0])*(sr*L)
tau=math.tau
def hit(t,length,f,amp,kind):
    phase=0
    start=int(t*sr)
    prev=0
    for i in range(min(int(sr*length),len(buf)-start)):
        x=i/sr
        attack=min(1,x*500)
        fade=min(1,(length-x)*100)
        if kind=='kick':
            phase+=tau*(49+110*math.exp(-x*32))/sr
            s=math.sin(phase)*math.exp(-x*11)
        elif kind=='hat':
            r=rng.uniform(-1,1)
            s=(r-prev)*math.exp(-x*74)
            prev=r
        elif kind=='bass':
            s=math.tanh(1.5*math.sin(tau*f*x)+.29*math.sin(2*tau*f*x))*math.exp(-x*6)
        elif kind=='key':
            s=math.sin(tau*f*x+1.3*math.exp(-x*15)*math.sin(2*tau*f*x))*math.exp(-x*5)
        else:
            s=(math.sin(tau*f*x)+math.sin(tau*(f+1.5)*x))*.5*math.sin(math.pi*x/length)**2
        buf[start+i]+=amp*s*attack*fade
for bar in range(22):
    t=bar*2
    root=[55,55,65.4064,49,43.654,49,55,55][bar%8]
    for k in [2,3,4,6]:
        hit(t,2.4,root*k,.036,'pad')
    for k in ([0,3,6] if bar%2==0 else [0,2,5,7]):
        if bar<21:hit(t+k/4,.34,root,.23,'bass')
    for k in [0,3,5]:
        if k==0 or bar not in [0,1,5,9,13,17,20,21]:hit(t+k/4,.33,0,.48,'kick')
    if 1<bar<21:
        for k in [1,3,4.5,5,7,7.5]:
            hit(t+k/4,.08,0,.041 if k%1 else .079,'hat')
        for k in [2,6]:
            hit(t+k/4,.13,0,.14,'hat')
            hit(t+k/4,.10,177,.09,'key')
    for k,n in ([(0,8),(.25,12),(.375,16)] if bar in [0,2,6,10,13,16,18,21] else [(.75,6),(1.625,8)]):
        hit(t+k,.62,root*n,.083,'key')
with wave.open('assets/mix.wav','wb') as w:
    w.setparams((1,2,sr,0,'NONE',''))
    w.writeframes(array.array('h',(int(30200*math.tanh(1.4*x)*min(1,(len(buf)-i)/(sr*1.25))) for i,x in enumerate(buf))).tobytes())
