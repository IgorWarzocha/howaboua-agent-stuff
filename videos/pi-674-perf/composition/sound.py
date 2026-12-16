"""Loose seven-pulse cycle, skin drums and a pair of unstable reed oscillators."""
import numpy as np
from scipy import signal
from scipy.io.wavfile import write

sr = 48000
rng = np.random.default_rng(674)
tau = np.pi * 2


def clock(seconds):
    return np.arange(round(seconds * sr)) / sr


time = clock(44)
drums, reeds, strings = [np.zeros((len(time), 2)) for _ in range(3)]


def add(bus, at, wave, pan):
    start = round(at * sr)
    dest = bus[start:start + len(wave)]
    dest += wave[:len(dest), None] * np.sqrt([1 - pan, 1 + pan])


def filt(x, cutoff, kind='lowpass'):
    return signal.sosfilt(signal.butter(2, cutoff, kind, fs=sr, output='sos'), x, axis=0)


def wander(t, period):
    grid = np.arange(0, t[-1]+period, period)
    return np.interp(t, grid, rng.normal(size=len(grid)))


def drum(at, f, level, pan):
    # A handful of inharmonic membrane modes and the sound of the hand.
    t = clock(1.1)
    p = tau*f*(t + .0014*(1-np.exp(-41*t)))
    skin = sum(a*np.sin(p*k + .08)*np.exp(-t*d)
               for k, a, d in [(1,1,7), (1.58,.56,11), (2.13,.37,14), (3.32,.2,26)])
    hand = filt(rng.normal(size=len(t)), 1850) * np.exp(-48*t)
    add(drums, at, level*np.tanh(skin + 1.6*hand)*np.minimum(1, 500*t), pan)


def reed(at, note, level, colour, pan):
    t = clock(1.72)
    f = 440*2**((note-69)/12)
    phase = tau*f*np.cumsum(1 + .004*wander(t,.061) + .021*np.exp(-32*t))/sr
    beat = tau*rng.uniform(.65,2.7)*t + rng.uniform(-1,1)
    pressure = np.exp(-t*(6-3.7*colour)) * (1-np.exp(-t*rng.uniform(38,140)))
    rasp = np.sin(phase*2+beat) + .34*np.sin(3*phase)
    wave = np.tanh(2.6*np.sin(phase + pressure*colour*rasp) + .89*np.sin(phase-beat))
    add(reeds, at, level*pressure*filt(wave, 950+colour*2900), pan)


# Three long bows beat against a pedal tone. Pressure surges independently of the drums.
for note, pan, speed in [(33,0,.13), (52,-.61,.18), (57,.57,.077)]:
    f = 440*2**((note-69)/12)
    p = tau*f*np.cumsum(1 + .004*wander(time,.23) + .001*wander(time,.031))/sr
    swell = .52 + .32*np.sin(tau*speed*time) + .11*wander(time,.32)
    bow = np.sin(p)+.46*np.sin(2*p + .22*np.sin(16*time))+.29*np.sin(3*p)
    bow += .08*filt(rng.normal(size=len(p)), 2600)
    add(strings, 0, (.245 if note==33 else .105)*swell*np.tanh(2.6*bow*swell), pan)

# The accents walk across the melody instead of snapping back at each slide.
at = .018
i = 0
while at < 42:
    pos = i % 7
    intensity = np.interp(at, [0, 5, 16, 20, 23, 30, 37, 42], [.3,.58,.94,.12,.24,1,.78,.2])
    if pos in (0, 3, 5) and not 18.8 < at < 23:
        base = [82,0,0,142,0,111,0][pos]
        drum(at, base*rng.uniform(.96,1.04), (.19+intensity*.18)*(1 if pos==0 else .68),
             [0,0,0,-.32,0,.27,0][pos])
    if rng.random() < intensity*.65:
        drum(at+.103+rng.normal(0,.009), rng.uniform(220,360), .095, rng.uniform(-.6,.6))
    if rng.random() < intensity:
        t = clock(.18)
        seed = filt(rng.normal(size=len(t)), [2200,7200], 'bandpass')
        add(drums, at+.04, seed*np.exp(-t*33)*.073, rng.uniform(-.7,.7))
    note = [57,64,60,69,64,62,55,57,72,64,67][i%11]
    if pos == 0 or rng.random() < .39+intensity*.56:
        reed(at, note, rng.uniform(.14,.24), intensity, .37*np.sin(i*.7))
    if pos in (0, 5):
        reed(at+.024, [45,40,43,38][(i//14)%4], .24, intensity*.6, 0)
    if i%14 == 6:
        reed(at+.077, 76 if i%28==6 else 74, .125, .92, -.4)
    at += .219 + .011*np.sin(i*.17) + rng.normal(0,.009)
    i += 1

# Short, uneven room reflections and a fluttering, progressively darker tape return.
room_t = clock(1.45)
ir = filt(rng.normal(size=(len(room_t),2)), 2900)
ir *= (np.minimum(1, 65*room_t)*np.exp(-4.1*room_t))[:,None]
ir /= np.linalg.norm(ir, axis=0)
room = signal.fftconvolve(drums+reeds, ir, axes=0)[:len(time)]
mix = drums + reeds + strings + .41*room
echo = reeds
for j in range(3):
    read = time - .339 + .0024*np.sin(4*time+j) + .00026*wander(time,.047)
    echo = .55*filt(np.column_stack([np.interp(read,time,ch,left=0) for ch in echo.T[::-1]]), 1900)
    mix += echo

# Drive both channels through the same speed variations; leave the drum transients intact.
read = time + .00081*np.sin(5*time) + .00009*wander(time,.023)
mix = np.column_stack([np.interp(read,time,ch) for ch in mix.T])
mix += .003*rng.normal(size=mix.shape)
mix = filt(np.tanh(1.48*mix+.09), 32, 'highpass')
mix = filt(mix, 8700)
mix *= np.clip(np.minimum(time/.085, (44-time)/2.35),0,1)[:,None]
write('assets/mix.wav', sr, np.int16(28500*mix/np.max(np.abs(mix))))
