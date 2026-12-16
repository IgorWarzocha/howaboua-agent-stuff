"""44 seconds at 120 BPM. A drifting seven-step voice against straight fours."""
import numpy as np
from scipy import signal
from scipy.io.wavfile import write

sr = 48000
rng = np.random.default_rng(674)
time = np.arange(44 * sr) / sr
dry, synth, send = [np.zeros((len(time), 2)) for _ in range(3)]
tau = np.pi * 2


def hz(note):
    return 440 * 2 ** ((note - 69) / 12)


def add(bus, at, wave, pan=0):
    start = round(at * sr)
    dest = bus[start:start + len(wave)]
    dest += wave[:len(dest), None] * np.sqrt([1 - pan, 1 + pan])


def clock(length):
    return np.arange(round(length * sr)) / sr


def air(at, decay, amp, pan):
    t = clock(decay * 7)
    noise = np.diff(rng.normal(size=len(t)), prepend=0)
    add(dry, at, noise * amp * np.exp(-t / decay), pan)


def voice(at, note, amp, bloom, pan):
    t = clock(1.6)
    # A short pitch sag, asymmetric oscillators and a slowly opening FM envelope.
    phase = tau * hz(note) * (t + .00052 * (1 - np.exp(-48*t)))
    drift = .08 * np.sin(19*t + at) + tau * t * .85
    index = (.4 + bloom * 3) * np.exp(-t * (13 - 8*bloom))
    tone = np.sin(phase + index * np.sin(phase + drift))
    tone += .54 * np.sin(phase - drift + .7 * index * np.sin(2*phase))
    env = (1 - np.exp(-290*t)) * np.exp(-t * (9 - 5*bloom))
    add(send, at, np.tanh(tone) * env * amp, pan)


roots = [33, 33, 29, 29, 36, 36, 31, 31]
for bar in range(22):
    at = 2 * bar
    root = roots[bar % 8] if bar < 20 else 33
    # Thin down to just the floating sequence before the final return.
    if bar not in (0, 10, 11, 21):
        for beat in range(4):
            t = clock(.48)
            phase = tau * (49*t + 3.9*(1-np.exp(-43*t)))
            add(dry, at+beat/2, .65*np.sin(phase)*np.exp(-9*t)*np.minimum(1, 800*t))
            air(at+beat/2, .004, .055, 0)
            air(at+beat/2+.255, .034, .048, .22)
            if beat % 2:
                air(at+beat/2+.009, .042, .052, -.24)
        for step in [0, 3, 6, 8, 11, 14]:
            t = clock(.33)
            p = tau*hz(root)*t
            add(synth, at+step/8, .38*np.tanh(np.sin(p)+.36*np.sin(2*p))
                * np.minimum(1, t*110)*np.exp(-6*t))
        if bar >= 4:
            for step in [1, 4, 7, 9, 12, 15]:
                air(at+step/8+.012, .013, rng.uniform(.014, .029), -.48)
    for n, pan in zip([root+12, root+19, 64, 71], [-.64,.68,.37,-.4]):
        t = clock(4)
        p = tau * hz(n) * t + .23*np.sin(t*5 + bar)
        add(synth, at, .043*(np.sin(p)+np.sin(p+4*t))*np.sin(np.pi*t/4)**2, pan)

for i in range(224):
    at = i*.1875 + .004*np.sin(i*1.6)
    bloom = np.interp(at, [0, 8, 18, 21, 24, 32, 38, 42], [.15,.54,.85,.1,.48,1,.8,.12])
    note = [57,64,71,60,67,64,72][i%7]
    if i%7 == 4 and 12 < at < 34:
        note += 7
    if i%4 == 0 or rng.random() < .33 + bloom*.69:
        voice(at, note, .14 if i%4 else .208, bloom, .44*np.sin(i*.83))
    if i%16 == 0:
        voice(at, 81 if i%32 else 76, .13, .55, -.2)

# Darken each successive stereo echo, then diffuse the tails.
def low(x, freq):
    return signal.sosfilt(signal.butter(2, freq, fs=sr, output='sos'), x, axis=0)


echo = send
for repeat in range(5):
    synth += echo
    delay = round(sr * (.375 if repeat % 2 == 0 else .25))
    echo = .49 * low(np.pad(echo[:-delay, ::-1], ((delay, 0), (0, 0))), 3400)
t = clock(2.5)
ir = low(rng.normal(size=(len(t), 2)), 3800)
ir *= (np.exp(-3*t) * np.minimum(1,t*16))[:,None]
ir /= np.linalg.norm(ir, axis=0)
synth += .34 * signal.fftconvolve(send, ir, axes=0)[:len(time)]
duck = 1 - .75*np.exp(-12*(time % .5))
duck[(time < 2) | ((time >= 20) & (time < 24)) | (time >= 42)] = 1
mix = dry + synth*duck[:,None]
mix = np.tanh(1.65*mix) * np.minimum(1, (44-time[:,None])/1.9)
write('assets/mix.wav', sr, (mix*31000).astype(np.int16))
