# Sons de l'interface, synthétisés (aucun fichier externe) : python3 scripts/make-sounds.py Resources/sounds
# Courts et doux, comme ceux d'iOS : attaque rapide, extinction exponentielle, volume bas.
import math, struct, sys, wave, os

RATE = 44100
out = sys.argv[1]
os.makedirs(out, exist_ok=True)

def tone(freq, start, length, gain, decay, partials=((1, 1.0), (2, 0.18), (3, 0.05))):
    n0, n = int(start * RATE), int(length * RATE)
    samples = {}
    for i in range(n):
        t = i / RATE
        env = min(1.0, t / 0.004) * math.exp(-t / decay)
        v = sum(a * math.sin(2 * math.pi * freq * k * t) for k, a in partials)
        samples[n0 + i] = v * env * gain
    return samples

def mix(*layers, length):
    buf = [0.0] * int(length * RATE)
    for layer in layers:
        for i, v in layer.items():
            if i < len(buf):
                buf[i] += v
    # fondu de sortie pour ne jamais claquer
    fade = int(0.02 * RATE)
    for i in range(fade):
        buf[-1 - i] *= i / fade
    return buf

def write(name, buf):
    peak = max(abs(v) for v in buf) or 1
    scale = min(1.0, 0.5 / peak)  # crête à -6 dB, le volume final se règle dans l'app
    with wave.open(os.path.join(out, name), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, v * scale)) * 32767)) for v in buf))

bell = ((1, 1.0), (2.0, 0.22), (2.76, 0.08), (5.4, 0.02))
# Prêt : deux notes claires qui montent (do, sol), comme une petite éclosion.
write("ready.wav", mix(tone(1046.5, 0.0, 0.9, 0.55, 0.28, bell), tone(1568.0, 0.085, 0.9, 0.45, 0.32, bell), length=1.0))
# Agent terminé : une seule note de cloche, chaude.
write("done.wav", mix(tone(880.0, 0.0, 0.8, 0.6, 0.24, bell), tone(1318.5, 0.0, 0.8, 0.12, 0.16, bell), length=0.85))
# Appliqué : un petit « tic » mat, presque tactile.
pop = {}
for i in range(int(0.06 * RATE)):
    t = i / RATE
    f = 520 + 380 * math.exp(-t / 0.012)
    pop[i] = math.sin(2 * math.pi * f * t) * min(1, t / 0.0015) * math.exp(-t / 0.014) * 0.8
write("apply.wav", mix(pop, length=0.08))
print("ok")
