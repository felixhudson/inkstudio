import math
import os
import wave
import numpy as np

SR = 48000
DURATION = 28.0
N_SAMPLES = int(SR * DURATION)

rng = np.random.default_rng(424242)


def one_pole_lowpass(x: np.ndarray, cutoff_hz: float) -> np.ndarray:
    """Fast deterministic IIR low-pass via FFT for crisp zero-phase studio tone shaping."""
    n = len(x)
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    spec = np.fft.rfft(x)
    h = 1.0 / np.sqrt(1.0 + (freqs / max(1.0, cutoff_hz)) ** 4)
    return np.fft.irfft(spec * h, n=n)


def bandpass_fft(x: np.ndarray, lo_hz: float, hi_hz: float) -> np.ndarray:
    n = len(x)
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    spec = np.fft.rfft(x)
    lo_mask = 1.0 / np.sqrt(1.0 + (max(1.0, lo_hz) / np.maximum(freqs, 1e-6)) ** 4)
    hi_mask = 1.0 / np.sqrt(1.0 + (freqs / max(1.0, hi_hz)) ** 4)
    mask = lo_mask * hi_mask
    mask[0] = 0.0
    return np.fft.irfft(spec * mask, n=n)


def mix_stereo(buf: np.ndarray, start_sec: float, sig_l: np.ndarray, sig_r: np.ndarray | None = None, gain: float = 1.0):
    if sig_r is None:
        sig_r = sig_l
    i0 = int(round(start_sec * SR))
    n = len(sig_l)
    if i0 >= N_SAMPLES or i0 + n <= 0:
        return
    src_start = max(0, -i0)
    dst_start = max(0, i0)
    length = min(n - src_start, N_SAMPLES - dst_start)
    if length <= 0:
        return
    buf[dst_start:dst_start + length, 0] += sig_l[src_start:src_start + length] * gain
    buf[dst_start:dst_start + length, 1] += sig_r[src_start:src_start + length] * gain


def make_leica_shutter(intensity: float = 1.0, bright: float = 1.0) -> tuple[np.ndarray, np.ndarray]:
    """Tactile dry Leica-style mechanical shutter snap (double-curtain damped click + woody body)."""
    dur = 0.085
    n = int(SR * dur)
    t = np.arange(n) / SR

    # 1. Warm damped mechanical chassis thud (fast pitch drop 185 -> 68 Hz)
    freq_thud = 68.0 + 117.0 * np.exp(-t * 95.0)
    phase = 2.0 * np.pi * np.cumsum(freq_thud) / SR
    thud = np.sin(phase) * np.exp(-t * 68.0) * 0.55

    # 2. First curtain dry transient click at t=0
    noise1 = rng.standard_normal(n)
    click1 = bandpass_fft(noise1, 1400.0 * bright, 5200.0 * bright) * np.exp(-t * 220.0) * 0.65

    # 3. Second curtain precision brass/steel detent at t=11ms
    t2 = np.maximum(0.0, t - 0.011)
    mask2 = (t >= 0.011).astype(np.float64)
    noise2 = rng.standard_normal(n)
    click2 = bandpass_fft(noise2, 2200.0 * bright, 6400.0 * bright) * np.exp(-t2 * 190.0) * mask2 * 0.48
    ping = np.sin(2.0 * np.pi * (3100.0 * bright) * t2) * np.exp(-t2 * 165.0) * mask2 * 0.09

    mono = (thud + click1 + click2 + ping) * intensity
    # Subtle micro stereo realism (0.25ms Haas decorrelation on high click)
    sig_l = mono.copy()
    sig_r = mono.copy()
    shift = 9
    sig_r[shift:] = (thud[shift:] + click1[:-shift] * 0.95 + click2[shift:] + ping[shift:]) * intensity
    return sig_l, sig_r


def make_detent_tick(pitch_hz: float = 2400.0, intensity: float = 0.5) -> tuple[np.ndarray, np.ndarray]:
    """Crisp rotary encoder / machined UI switch micro-detent."""
    dur = 0.032
    n = int(SR * dur)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    click = bandpass_fft(noise, pitch_hz * 0.7, pitch_hz * 1.9) * np.exp(-t * 290.0)
    body = np.sin(2.0 * np.pi * (pitch_hz * 0.22) * t) * np.exp(-t * 180.0) * 0.35
    sig = (click * 0.75 + body) * intensity
    return sig, sig * 0.96


def make_paper_wipe(dur: float = 0.58, direction: str = 'lr', weight: float = 1.0) -> tuple[np.ndarray, np.ndarray]:
    """Soft dry heavyweight cotton rag paper / linen brush sweep with natural stereo movement."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    u = t / dur

    # Smooth weighted velocity profile matching cubic-bezier(0.76, 0, 0.24, 1) derivative
    env = np.sin(np.pi * u) ** 1.45
    # Subtle paper fiber micro-texture ripple
    grain = 1.0 + 0.16 * np.sin(2.0 * np.pi * 29.0 * t + 0.7) * np.sin(2.0 * np.pi * 11.5 * t)

    raw_l = rng.standard_normal(n)
    raw_r = rng.standard_normal(n)
    # Two layers: warm cotton body (350-1150 Hz) + dry linen surface brush (1200-3400 Hz)
    body_l = bandpass_fft(raw_l, 320.0, 1150.0) * 0.62
    body_r = bandpass_fft(raw_r, 320.0, 1150.0) * 0.62
    brush_l = bandpass_fft(raw_l, 1150.0, 3400.0) * 0.42
    brush_r = bandpass_fft(raw_r, 1150.0, 3400.0) * 0.42

    tex_l = (body_l + brush_l * (0.65 + 0.55 * u)) * env * grain * weight * 0.42
    tex_r = (body_r + brush_r * (0.65 + 0.55 * u)) * env * grain * weight * 0.42

    # Gentle natural stereo pan (never gimmicky hard pan: 0.35 <-> 0.65)
    pan = 0.32 + 0.36 * u if direction == 'lr' else 0.68 - 0.36 * u
    sig_l = tex_l * np.sqrt(1.0 - pan) * 1.25
    sig_r = tex_r * np.sqrt(pan) * 1.25
    return sig_l, sig_r


def make_drawer_glide(dur: float = 0.42, intensity: float = 0.5) -> tuple[np.ndarray, np.ndarray]:
    """Subtle precision-machined rail slide ending with soft tactile lock."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    u = t / dur
    env = (u ** 0.6) * ((1.0 - u) ** 1.4) * 3.8
    raw = rng.standard_normal(n)
    rail = bandpass_fft(raw, 420.0, 1550.0) * env * 0.28 * intensity
    # Soft damped low air movement
    low = bandpass_fft(rng.standard_normal(n), 95.0, 260.0) * env * 0.22 * intensity
    sig = rail + low
    return sig, sig


def make_analog_pulse(freq_hz: float = 65.41, dur: float = 0.28, intensity: float = 0.42) -> tuple[np.ndarray, np.ndarray]:
    """Dry, muted warm analog bass pulse (zero EDM boom, pure subtle studio momentum)."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    attack = np.minimum(1.0, t / 0.006)
    decay = np.exp(-t * 10.5)
    f = freq_hz * (1.0 + 0.14 * np.exp(-t * 75.0))
    phase = 2.0 * np.pi * np.cumsum(f) / SR
    # Warm fundamental + gentle 2nd harmonic
    tone = (np.sin(phase) * 0.85 + np.sin(2.0 * phase) * 0.15) * attack * decay
    tone = one_pole_lowpass(tone, 240.0) * intensity
    return tone, tone


def make_felt_chord(dur: float = 3.65, intensity: float = 0.62) -> tuple[np.ndarray, np.ndarray]:
    """One warm, organic, resonant acoustic felt-piano D-major-9 atelier chord for the end card."""
    n = int(SR * dur)
    t = np.arange(n) / SR

    # Voicing: D2 (soft anchor), D3, A3, E4, F#4, A4 (open warm gallery resonance)
    notes = [
        (73.42, 0.26, 0.00, 0.85, -0.10),
        (146.83, 0.34, 0.012, 0.92, -0.18),
        (220.00, 0.30, 0.024, 1.00, 0.12),
        (329.63, 0.24, 0.036, 1.12, -0.22),
        (369.99, 0.20, 0.048, 1.24, 0.24),
        (440.00, 0.14, 0.062, 1.45, 0.08),
    ]

    sig_l = np.zeros(n, dtype=np.float64)
    sig_r = np.zeros(n, dtype=np.float64)

    for freq, amp, delay_s, decay_rate, pan in notes:
        tn = np.maximum(0.0, t - delay_s)
        active = (t >= delay_s).astype(np.float64)
        # Soft felt hammer attack (14ms) + organic dual-stage acoustic string decay
        atk = 1.0 - np.exp(-tn / 0.014)
        env = atk * (0.68 * np.exp(-tn * decay_rate) + 0.32 * np.exp(-tn * decay_rate * 0.42)) * active

        # Natural piano unison micro-detuning (+-0.35 Hz) & gentle harmonic warmth
        w = 2.0 * np.pi * freq * tn
        h1 = np.sin(w) * 0.72 + np.sin(w * 1.0014 + 0.4) * 0.28
        h2 = np.sin(2.0 * w + 0.2) * 0.22 * np.exp(-tn * (decay_rate * 1.9))
        h3 = np.sin(3.0 * w + 0.9) * 0.06 * np.exp(-tn * (decay_rate * 3.1))

        # Subtle muffled felt hammer thump
        felt_n = bandpass_fft(rng.standard_normal(n), 140.0, 520.0) * np.exp(-tn * 65.0) * active * 0.09

        voice = (h1 + h2 + h3 + felt_n) * env * amp
        pan_r = 0.5 + pan * 0.5
        sig_l += voice * math.sqrt(1.0 - pan_r)
        sig_r += voice * math.sqrt(pan_r)

    # Warm felt low-pass filter so there is zero harsh digital fizz
    sig_l = one_pole_lowpass(sig_l, 1650.0)
    sig_r = one_pole_lowpass(sig_r, 1650.0)

    # Smooth fade out at very end (last 0.48s)
    fade_n = int(0.48 * SR)
    fade_curve = 0.5 * (1.0 + np.cos(np.pi * np.linspace(0.0, 1.0, fade_n)))
    sig_l[-fade_n:] *= fade_curve
    sig_r[-fade_n:] *= fade_curve

    return sig_l * intensity, sig_r * intensity


def make_act1_bed() -> tuple[np.ndarray, np.ndarray]:
    """Barely perceptible warm felt room resonance underneath Act 1 title card (0.0 -> 2.65s)."""
    dur = 2.75
    n = int(SR * dur)
    t = np.arange(n) / SR
    env = np.minimum(1.0, t / 0.45) * np.where(t < 2.0, 1.0, np.maximum(0.0, 1.0 - (t - 2.0) / 0.65))
    tone = (
        np.sin(2.0 * np.pi * 73.42 * t) * 0.65
        + np.sin(2.0 * np.pi * 110.00 * t + 0.5) * 0.35
    ) * env
    tone = one_pole_lowpass(tone, 220.0) * 0.14
    return tone, tone


def build_soundtrack(out_wav_path: str):
    buf = np.zeros((N_SAMPLES, 2), dtype=np.float64)

    # =========================================================================
    # ACT 1 (0.00 - 3.50): Cold Open, Hairline Draw, Horizontal Curtain Part
    # =========================================================================
    mix_stereo(buf, 0.05, *make_act1_bed(), gain=1.0)
    mix_stereo(buf, 1.72, *make_detent_tick(2900.0, 0.32))  # Hairline draw
    mix_stereo(buf, 2.02, *make_paper_wipe(0.58, 'lr', weight=0.62))  # Charcoal curtain part

    # =========================================================================
    # ACT 2 (3.50 - 15.50): Six Radical Full-Workspace Transformations
    # =========================================================================
    # 1. 3.50 Focus Mode Atelier HUD glide in
    mix_stereo(buf, 3.50, *make_drawer_glide(0.38, 0.55))
    mix_stereo(buf, 3.88, *make_detent_tick(2150.0, 0.36))

    # 2. 5.20 Default Illustration 4-edge machined drawer slide
    mix_stereo(buf, 5.20, *make_detent_tick(1750.0, 0.32))
    mix_stereo(buf, 5.26, *make_drawer_glide(0.52, 0.72))
    mix_stereo(buf, 5.82, *make_leica_shutter(0.58, bright=0.92))

    # 3. 7.20 Photoshop Studio Warm Paper Islands (Vertical Polarity Wipe!)
    mix_stereo(buf, 7.20, *make_paper_wipe(0.62, 'lr', weight=1.05))
    mix_stereo(buf, 7.80, *make_detent_tick(2650.0, 0.38))

    # 4. 9.40 Manga & Value-Calibration Cockpit (Hard Architectural Snap)
    mix_stereo(buf, 9.40, *make_leica_shutter(0.95, bright=1.08))
    mix_stereo(buf, 9.58, *make_detent_tick(3100.0, 0.42))

    # 5. 11.40 Left-Handed Sumi Atelier + 3D Sphere (Horizontal Mirror Snap)
    mix_stereo(buf, 11.40, *make_leica_shutter(0.75, bright=0.86))
    mix_stereo(buf, 11.44, *make_paper_wipe(0.42, 'rl', weight=0.68))
    mix_stereo(buf, 11.88, *make_detent_tick(1950.0, 0.38))

    # 6. 13.50 Minimalist Tablet + Bottom Dock (Diagonal Daylight Wipe + Bottom Glide)
    mix_stereo(buf, 13.50, *make_paper_wipe(0.56, 'lr', weight=0.95))
    mix_stereo(buf, 13.72, *make_drawer_glide(0.44, 0.62))
    mix_stereo(buf, 14.18, *make_detent_tick(2450.0, 0.35))

    # =========================================================================
    # ACT 3 (15.50 - 18.50): Live Engine Micro-Craft Beat (Appearance Studio)
    # =========================================================================
    mix_stereo(buf, 15.50, *make_drawer_glide(0.38, 0.65))
    # Subtle tactile rotary encoder micro-ticks during continuous OKLCH Warmth scrub
    for i, ts in enumerate(np.linspace(15.82, 16.66, 9)):
        mix_stereo(buf, float(ts), *make_detent_tick(1800.0 + i * 95.0, 0.22))
    # Crisp 3-step chrome morph switches (FLAT -> HAIRLINE -> ISLANDS)
    mix_stereo(buf, 16.72, *make_leica_shutter(0.52, bright=0.95))
    mix_stereo(buf, 17.04, *make_leica_shutter(0.56, bright=1.04))
    mix_stereo(buf, 17.34, *make_leica_shutter(0.62, bright=1.12))
    # 5 mineral pigment ticks rippling up gently
    for i, ts in enumerate([17.62, 17.80, 17.97, 18.15, 18.32]):
        mix_stereo(buf, ts, *make_detent_tick(2100.0 + i * 240.0, 0.34))

    # =========================================================================
    # ACT 4 (18.50 - 23.40): 10 Radical Studio Permutations Accelerating Cascade
    # =========================================================================
    act4_beats = [
        (18.50, 'cut',  65.41),  # 01 Kyoto Sumi
        (19.12, 'wipe', 65.41),  # 02 Botanical Linen (light wipe)
        (19.70, 'cut',  73.42),  # 03 Architect Slate
        (20.24, 'cut',  73.42),  # 04 Nocturne Ochre
        (20.76, 'wipe', 73.42),  # 05 Washi Seal (rag paper wipe)
        (21.26, 'cut',  82.41),  # 06 Midnight Celadon
        (21.74, 'cut',  82.41),  # 07 Smoked Atelier
        (22.20, 'wipe', 82.41),  # 08 Gallery Daylight (daylight wipe)
        (22.62, 'cut',  87.31),  # 09 Drafting Ochre
        (23.02, 'cut',  98.00),  # 10 Stark Printmaker Ink
    ]
    for idx, (ts, kind, bass_hz) in enumerate(act4_beats):
        drive = 0.72 + 0.032 * idx
        mix_stereo(buf, ts, *make_leica_shutter(drive, bright=0.92 + 0.03 * idx))
        mix_stereo(buf, ts, *make_analog_pulse(bass_hz, dur=0.26, intensity=0.28 + 0.015 * idx))
        if kind == 'wipe':
            mix_stereo(buf, ts, *make_paper_wipe(0.22, 'lr', weight=0.72))

    # 23.40: Crisp outward snap click — THEN HARD CUT TO TOTAL DEAD SILENCE (23.45 -> 23.80)!
    mix_stereo(buf, 23.40, *make_detent_tick(2850.0, 0.58))
    # Guarantee mathematical zero digital silence from 23.45s to 23.80s!
    s_start = int(23.45 * SR)
    s_end = int(23.80 * SR)
    # 12ms micro fade-out right before dead silence so zero click artifact
    f_len = int(0.012 * SR)
    buf[s_start - f_len:s_start] *= np.linspace(1.0, 0.0, f_len)[:, None]
    buf[s_start:s_end] = 0.0

    # =========================================================================
    # ACT 5 (23.80 - 28.00): Cotton Rag Curtain Wipe + Warm Resonant Atelier Chord
    # =========================================================================
    mix_stereo(buf, 23.80, *make_paper_wipe(0.68, 'lr', weight=1.10))
    mix_stereo(buf, 24.34, *make_felt_chord(dur=3.65, intensity=0.68))

    # Gentle warm analog soft-clipping & peak normalization to -1.5 dBFS (0.84)
    buf = np.tanh(buf * 1.15) / 1.15
    peak = float(np.max(np.abs(buf)))
    if peak > 1e-6:
        buf *= 0.84 / peak

    # Write 16-bit 48kHz Stereo PCM WAV
    os.makedirs(os.path.dirname(out_wav_path), exist_ok=True)
    pcm = np.clip(buf * 32767.0, -32768, 32767).astype('<i2')
    with wave.open(out_wav_path, 'wb') as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())

    silence_peak = float(np.max(np.abs(buf[s_start:s_end])))
    print(f'Wrote {out_wav_path} | duration={DURATION:.2f}s | sr={SR}Hz | peak={float(np.max(np.abs(buf))):.3f} | silence_23.45-23.80_peak={silence_peak:.6f}')


if __name__ == '__main__':
    out_path = os.path.join(os.path.dirname(__file__), 'out', 'soundtrack.wav')
    build_soundtrack(out_path)
