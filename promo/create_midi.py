"""
Generates two studio-grade, frame-synced MIDI soundtracks for the 28.00s
Ink Studio "Themes & Workspaces" promo video:

  1. promo/out/ink-studio-promo-soundtrack.mid  (5-track chamber ensemble)
  2. promo/out/ink-studio-promo-solo-piano.mid  (1-track intimate felt piano)

Tempo: 120 BPM (500,000 us/quarter), PPQ = 480 => 960 ticks/second (~1.04 ms resolution).
Key: D Major (warm, golden, luminous, with poetic Bm9 / Em9 chiaroscuro shadows).
Every transition, wipe, dial scrub, 10-beat climax cut, 23.40-23.80s silence drop,
and Act 5 cotton-paper end card lands with millisecond precision.
"""

from __future__ import annotations

import math
import os
import struct
from dataclasses import dataclass, field
from typing import List, Tuple

PPQ = 480
BPM = 120.0
TICKS_PER_SEC = PPQ * (BPM / 60.0)  # 960.0 ticks/sec
DURATION_SEC = 28.0
END_TICK = int(round(DURATION_SEC * TICKS_PER_SEC))  # 26880


def sec_to_tick(sec: float) -> int:
    return max(0, min(END_TICK, int(round(sec * TICKS_PER_SEC))))


def encode_vlq(value: int) -> bytes:
    if value < 0:
        raise ValueError(f"VLQ value must be >= 0, got {value}")
    out = [value & 0x7F]
    value >>= 7
    while value > 0:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.reverse()
    return bytes(out)


def note_name_to_midi(name: str) -> int:
    """Convert e.g. 'D2', 'F#5', 'Bb3', 'C#4' to MIDI note number (C4 = 60)."""
    base = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}[name[0].upper()]
    idx = 1
    acc = 0
    if idx < len(name) and name[idx] in ('#', 'b'):
        acc = 1 if name[idx] == '#' else -1
        idx += 1
    octave = int(name[idx:])
    return (octave + 1) * 12 + base + acc


def N(name: str) -> int:
    return note_name_to_midi(name)


@dataclass
class MidiEvent:
    tick: int
    order: int  # sorting priority at identical ticks: 0=meta/cc, 1=note_off, 2=pedal_down, 3=note_on
    data: bytes


@dataclass
class NoteSpan:
    tk0: int
    tk1: int
    pitch: int
    vel: int


@dataclass
class MidiTrackBuilder:
    name: str
    channel: int
    program: int
    volume: int = 100
    pan: int = 64
    reverb: int = 42
    events: List[MidiEvent] = field(default_factory=list)
    notes: List[NoteSpan] = field(default_factory=list)
    _seed: int = 17

    def __post_init__(self):
        # Track Name meta event
        name_bytes = self.name.encode('ascii', errors='replace')
        self.events.append(MidiEvent(0, -10, b'\xFF\x03' + encode_vlq(len(name_bytes)) + name_bytes))
        # Program Change
        self.events.append(MidiEvent(0, -8, bytes([0xC0 | self.channel, self.program & 0x7F])))
        # Channel Volume (CC7), Pan (CC10), Reverb Send (CC91), Expression (CC11)
        self.cc(0.0, 7, self.volume)
        self.cc(0.0, 10, self.pan)
        self.cc(0.0, 91, self.reverb)
        self.cc(0.0, 11, 105)

    def _jitter_ms(self, max_ms: float) -> float:
        """Deterministic subtle organic micro-timing jitter (zero randomness across runs)."""
        self._seed = (self._seed * 1103515245 + 12345) & 0x7FFFFFFF
        u = (self._seed / 0x7FFFFFFF) * 2.0 - 1.0
        return u * max_ms / 1000.0

    def cc(self, sec: float, controller: int, value: int, order: int = 0):
        tick = sec_to_tick(sec)
        val = max(0, min(127, int(round(value))))
        self.events.append(MidiEvent(tick, order, bytes([0xB0 | self.channel, controller & 0x7F, val])))

    def pedal(self, start_sec: float, end_sec: float):
        """Clean sustain pedal lift slightly before chord change and press right after."""
        self.cc(max(0.0, start_sec - 0.012), 64, 0, order=0)
        self.cc(start_sec + 0.012, 64, 127, order=2)
        self.cc(max(start_sec + 0.02, end_sec - 0.012), 64, 0, order=0)

    def expr_ramp(self, start_sec: float, end_sec: float, v0: int, v1: int, steps: int = 10):
        for i in range(steps + 1):
            u = i / steps
            # Smooth cosine ease for organic bow / breath swell
            eased = 0.5 - 0.5 * math.cos(math.pi * u)
            sec = start_sec + (end_sec - start_sec) * u
            val = v0 + (v1 - v0) * eased
            self.cc(sec, 11, int(round(val)), order=0)

    def note(
        self,
        pitch: int | str,
        start_sec: float,
        dur_sec: float,
        vel: int = 72,
        humanize_ms: float = 0.0,
    ):
        midi_num = N(pitch) if isinstance(pitch, str) else int(pitch)
        midi_num = max(21, min(108, midi_num))
        v = max(1, min(127, int(round(vel))))
        jitter = self._jitter_ms(humanize_ms) if humanize_ms > 0 else 0.0
        t0 = max(0.0, start_sec + jitter)
        t1 = min(DURATION_SEC - 0.04, t0 + max(0.04, dur_sec))
        if t1 <= t0:
            return
        tk0 = sec_to_tick(t0)
        tk1 = sec_to_tick(t1)
        if tk1 <= tk0:
            tk1 = tk0 + 10
        self.notes.append(NoteSpan(tk0, tk1, midi_num, v))

    def chord(
        self,
        pitches: List[str],
        start_sec: float,
        dur_sec: float,
        vel: int = 66,
        roll_sec: float = 0.018,
        vel_curve: float = 0.0,
        humanize_ms: float = 3.0,
    ):
        """Play a softly rolled pianist chord with natural velocity shaping."""
        n = max(1, len(pitches))
        for i, p in enumerate(pitches):
            offset = i * roll_sec
            v = vel + int(round((i / max(1, n - 1) - 0.5) * vel_curve))
            self.note(p, start_sec + offset, max(0.08, dur_sec - offset), v, humanize_ms=humanize_ms)

    def arpeggio(
        self,
        pitches: List[str],
        start_sec: float,
        step_sec: float,
        note_dur_sec: float,
        vel_start: int,
        vel_end: int,
        humanize_ms: float = 2.0,
    ):
        n = max(1, len(pitches))
        for i, p in enumerate(pitches):
            u = i / max(1, n - 1)
            v = int(round(vel_start + (vel_end - vel_start) * u))
            self.note(p, start_sec + i * step_sec, note_dur_sec, v, humanize_ms=humanize_ms)

    def to_track_bytes(self) -> bytes:
        # Resolve any same-pitch overlaps cleanly (realistic re-articulation with pedal)
        by_pitch: dict[int, List[NoteSpan]] = {}
        for ns in self.notes:
            by_pitch.setdefault(ns.pitch, []).append(ns)

        all_events = list(self.events)
        for pitch, spans in by_pitch.items():
            spans.sort(key=lambda s: (s.tk0, s.tk1))
            for i, s in enumerate(spans):
                tk0 = s.tk0
                tk1 = s.tk1
                if i + 1 < len(spans):
                    next_tk0 = spans[i + 1].tk0
                    if tk1 >= next_tk0:
                        tk1 = max(tk0 + 8, next_tk0 - 8)
                if tk1 > tk0:
                    all_events.append(MidiEvent(tk0, 3, bytes([0x90 | self.channel, pitch, s.vel])))
                    all_events.append(MidiEvent(tk1, 1, bytes([0x80 | self.channel, pitch, 0])))

        # Sort by tick, then order (CC/Meta -> Note Off -> Pedal Down -> Note On)
        ordered = sorted(all_events, key=lambda e: (e.tick, e.order))
        body = bytearray()
        prev_tick = 0
        for ev in ordered:
            delta = max(0, ev.tick - prev_tick)
            body.extend(encode_vlq(delta))
            body.extend(ev.data)
            prev_tick = ev.tick
        # End of track at exact 28.00s
        tail_delta = max(0, END_TICK - prev_tick)
        body.extend(encode_vlq(tail_delta))
        body.extend(b'\xFF\x2F\x00')
        return b'MTrk' + struct.pack('>I', len(body)) + bytes(body)


def build_conductor_track() -> bytes:
    """Track 0: Tempo (120 BPM), 4/4 Time Signature, Key of D Major (+2 sharps), Section Markers."""
    events: List[MidiEvent] = []

    def add_meta(sec: float, meta_type: int, payload: bytes, order: int = 0):
        events.append(MidiEvent(sec_to_tick(sec), order, bytes([0xFF, meta_type]) + encode_vlq(len(payload)) + payload))

    add_meta(0.0, 0x03, b'Ink Studio - One Canvas (Atelier in D)', -10)
    # 120 BPM = 500,000 microseconds per quarter note
    add_meta(0.0, 0x51, struct.pack('>I', 500000)[1:], -9)
    # 4/4 time signature
    add_meta(0.0, 0x58, bytes([4, 2, 24, 8]), -8)
    # Key signature: D major (2 sharps, major=0)
    add_meta(0.0, 0x59, bytes([2, 0]), -7)

    # Video sync markers (visible inside BandLab, FL Studio, Ableton, Logic, MuseScore!)
    markers = [
        (0.00, 'Act 1: Cold Open'),
        (2.02, 'Act 1: Pure Canvas Reveal'),
        (3.50, 'Act 2.1: Focus Atelier HUD'),
        (5.20, 'Act 2.2: Default Illustration'),
        (7.20, 'Act 2.3: Warm Paper Islands (Wipe)'),
        (9.40, 'Act 2.4: Manga 18% Cockpit'),
        (11.40, 'Act 2.5: Left-Handed Sumi + 3D Sphere'),
        (13.50, 'Act 2.6: Minimalist Tablet Daylight'),
        (15.50, 'Act 3: Appearance Studio Live Engine'),
        (18.50, 'Act 4: 10 Studios Climax'),
        (23.40, 'Silence Drop'),
        (23.80, 'Act 5: Cotton Paper End Card'),
    ]
    for ts, label in markers:
        add_meta(ts, 0x06, label.encode('ascii'), 0)

    ordered = sorted(events, key=lambda e: (e.tick, e.order))
    body = bytearray()
    prev_tick = 0
    for ev in ordered:
        delta = max(0, ev.tick - prev_tick)
        body.extend(encode_vlq(delta))
        body.extend(ev.data)
        prev_tick = ev.tick
    body.extend(encode_vlq(max(0, END_TICK - prev_tick)))
    body.extend(b'\xFF\x2F\x00')
    return b'MTrk' + struct.pack('>I', len(body)) + bytes(body)


def compose_tracks() -> Tuple[MidiTrackBuilder, List[MidiTrackBuilder]]:
    # 1. Warm Felt Piano (Acoustic Grand Piano, Program 0)
    piano = MidiTrackBuilder('Warm Felt Piano', channel=0, program=0, volume=114, pan=62, reverb=54)
    # 2. Intimate Cello (Cello, Program 42)
    cello = MidiTrackBuilder('Intimate Cello', channel=1, program=42, volume=92, pan=50, reverb=62)
    # 3. Warm Chamber Strings (String Ensemble 1, Program 48)
    strings = MidiTrackBuilder('Warm Chamber Strings', channel=2, program=48, volume=74, pan=74, reverb=78)
    # 4. Delicate Atelier Harp (Orchestral Harp, Program 46)
    harp = MidiTrackBuilder('Atelier Harp', channel=3, program=46, volume=86, pan=84, reverb=68)
    # 5. Soft Acoustic Pizzicato (Pizzicato Strings, Program 45)
    pizz = MidiTrackBuilder('Acoustic Pizzicato', channel=4, program=45, volume=84, pan=44, reverb=42)

    # =========================================================================
    # ACT 1 (0.00 - 3.50): Intimate Felt Atelier Opening & Pure Canvas Reveal
    # =========================================================================
    # 0.00 - 2.02: Dadd9 (warm golden dawn)
    piano.pedal(0.12, 2.00)
    piano.chord(['D2', 'A2', 'E3', 'F#3'], 0.14, 1.82, vel=52, roll_sec=0.032, vel_curve=-4)
    # Signature 4-note "Canvas Motif": A4 - B4 - F#5 - E5
    piano.note('A4', 0.46, 0.42, vel=56, humanize_ms=3)
    piano.note('B4', 0.86, 0.38, vel=60, humanize_ms=3)
    piano.note('F#5', 1.24, 0.46, vel=67, humanize_ms=2)
    piano.note('E5', 1.68, 0.32, vel=58, humanize_ms=2)  # lands on 1.72 hairline

    # Subtle cello breath entering under the headline
    cello.expr_ramp(0.20, 1.85, 36, 68, steps=8)
    cello.note('D3', 0.22, 1.75, vel=54)

    # 2.02 - 3.50: Curtain splits -> meri_ink.png appears on Obsidian OLED -> poetic Bm9
    piano.pedal(2.02, 3.48)
    piano.chord(['B1', 'F#2', 'A2', 'C#3', 'D3'], 2.02, 1.44, vel=56, roll_sec=0.026)
    piano.note('D5', 2.04, 0.78, vel=64, humanize_ms=2)
    piano.note('C#5', 2.82, 0.34, vel=54, humanize_ms=3)
    piano.note('D5', 3.16, 0.32, vel=58, humanize_ms=2)

    cello.expr_ramp(2.02, 3.42, 58, 76, steps=8)
    cello.note('B2', 2.02, 1.44, vel=64)

    strings.expr_ramp(2.05, 3.45, 22, 52, steps=8)
    strings.chord(['F#3', 'A3', 'D4'], 2.05, 1.40, vel=46, roll_sec=0.01)

    # =========================================================================
    # ACT 2 (3.50 - 15.50): Six Radical Full-Workspace Transformations
    # =========================================================================

    # --- 2.1 (3.50 - 5.20): Focus Mode Atelier HUD (Gmaj9 warm expansion) ---
    piano.pedal(3.50, 5.18)
    piano.chord(['G1', 'D2', 'A2', 'B2', 'F#3'], 3.50, 1.64, vel=60, roll_sec=0.024)
    # Soft inner piano motion
    piano.note('D3', 4.10, 0.52, vel=46, humanize_ms=4)
    piano.note('A3', 4.46, 0.56, vel=48, humanize_ms=4)
    # Melody
    piano.note('F#5', 3.50, 0.52, vel=70, humanize_ms=1)
    piano.note('E5', 4.02, 0.38, vel=62, humanize_ms=3)
    piano.note('D5', 4.40, 0.40, vel=60, humanize_ms=3)
    piano.note('B4', 4.80, 0.38, vel=58, humanize_ms=2)

    cello.expr_ramp(3.50, 5.15, 68, 78, steps=6)
    cello.note('G2', 3.50, 1.66, vel=66)
    harp.arpeggio(['D4', 'A4', 'B4', 'F#5'], 3.52, 0.065, 0.72, 46, 58)

    # --- 2.2 (5.20 - 7.20): Default Illustration (Dmaj9/F# -> A6/9, machined motion) ---
    piano.pedal(5.20, 6.18)
    piano.chord(['F#2', 'D3', 'E3', 'A3'], 5.20, 0.96, vel=64, roll_sec=0.018)
    piano.note('A3', 5.56, 0.36, vel=50, humanize_ms=3)
    piano.note('D4', 5.88, 0.32, vel=54, humanize_ms=2)

    piano.pedal(6.20, 7.18)
    piano.chord(['A1', 'E2', 'B2', 'C#3', 'F#3'], 6.20, 0.96, vel=66, roll_sec=0.018)
    piano.note('E3', 6.56, 0.36, vel=52, humanize_ms=3)
    piano.note('A3', 6.88, 0.30, vel=56, humanize_ms=2)

    # Melody rises cleanly into the 7.20 light wipe!
    piano.note('A4', 5.22, 0.34, vel=64)
    piano.note('D5', 5.56, 0.32, vel=68)
    piano.note('E5', 5.88, 0.32, vel=72)
    piano.note('F#5', 6.20, 0.50, vel=76)
    piano.note('E5', 6.72, 0.24, vel=70)
    piano.note('F#5', 6.96, 0.24, vel=76)

    cello.note('F#2', 5.20, 0.98, vel=68)
    cello.note('A2', 6.20, 0.98, vel=72)
    strings.expr_ramp(5.20, 7.15, 48, 74, steps=8)
    strings.chord(['A3', 'D4', 'F#4'], 5.20, 0.98, vel=54)
    strings.chord(['A3', 'C#4', 'E4'], 6.20, 0.98, vel=58)

    # --- 2.3 (7.20 - 9.40): WARM PAPER LIGHT ISLANDS (First Big Sunlit Bloom!) ---
    # Harp sweeps upward cleanly behind the vertical curtain wipe (7.20 - 7.75)
    harp.arpeggio(['G3', 'D4', 'A4', 'B4', 'D5', 'F#5', 'A5'], 7.20, 0.068, 0.85, 56, 80)

    piano.pedal(7.20, 8.28)
    piano.chord(['G2', 'D3', 'F#3', 'A3', 'B3'], 7.20, 1.06, vel=76, roll_sec=0.016)
    piano.arpeggio(['D3', 'A3', 'B3', 'D4'], 7.48, 0.19, 0.45, 54, 62)

    piano.pedal(8.30, 9.38)
    piano.chord(['D2', 'A2', 'E3', 'F#3', 'A3'], 8.30, 1.06, vel=74, roll_sec=0.016)
    piano.arpeggio(['A2', 'E3', 'F#3', 'A3'], 8.58, 0.19, 0.45, 54, 60)

    # Radiant sunlit melody
    piano.note('A5', 7.20, 0.62, vel=84)
    piano.note('F#5', 7.82, 0.26, vel=74)
    piano.note('E5', 8.08, 0.22, vel=70)
    piano.note('F#5', 8.30, 0.54, vel=78)
    piano.note('D5', 8.84, 0.28, vel=68)
    piano.note('E5', 9.12, 0.26, vel=72)

    cello.expr_ramp(7.20, 9.35, 76, 86, steps=8)
    cello.note('G2', 7.20, 1.08, vel=76)
    cello.note('D3', 8.30, 0.55, vel=78)
    cello.note('F#3', 8.85, 0.52, vel=74)

    strings.expr_ramp(7.20, 9.35, 68, 86, steps=8)
    strings.chord(['B3', 'D4', 'F#4', 'A4'], 7.20, 1.08, vel=64)
    strings.chord(['A3', 'D4', 'E4', 'F#4'], 8.30, 1.08, vel=64)

    # --- 2.4 (9.40 - 11.40): MANGA 18% COCKPIT (Crisp Rhythmic Precision: Em9 -> A13sus4) ---
    piano.pedal(9.40, 10.38)
    piano.chord(['E2', 'B2', 'F#3', 'G3'], 9.40, 0.96, vel=74, roll_sec=0.010)
    piano.pedal(10.40, 11.38)
    piano.chord(['A1', 'E2', 'G2', 'B2', 'D3'], 10.40, 0.56, vel=74, roll_sec=0.010)
    piano.chord(['A1', 'E2', 'G2', 'B2', 'C#3'], 10.98, 0.40, vel=72, roll_sec=0.010)

    # Crisp acoustic pizzicato pulse (every 0.25s = 8th-note precision clockwork!)
    pizz_notes_24 = [
        (9.40, 'E3', 78), (9.65, 'B3', 62), (9.90, 'G3', 68), (10.15, 'F#3', 64),
        (10.40, 'A2', 78), (10.65, 'E3', 64), (10.90, 'B3', 70), (11.15, 'C#4', 66),
    ]
    for ts, pn, pv in pizz_notes_24:
        pizz.note(pn, ts, 0.16, vel=pv, humanize_ms=2)

    # Focused crisp melody
    piano.note('G5', 9.40, 0.32, vel=80)
    piano.note('F#5', 9.72, 0.32, vel=74)
    piano.note('E5', 10.04, 0.34, vel=72)
    piano.note('D5', 10.40, 0.34, vel=76)
    piano.note('E5', 10.74, 0.34, vel=74)
    piano.note('F#5', 11.08, 0.30, vel=78)

    cello.note('E2', 9.40, 0.98, vel=74)
    cello.note('A2', 10.40, 0.98, vel=76)

    # --- 2.5 (11.40 - 13.50): LEFT-HANDED SUMI ATELIER + 3D SPHERE (Japanese Warmth: Bm9 -> Em9) ---
    piano.pedal(11.40, 12.43)
    piano.chord(['B1', 'F#2', 'C#3', 'D3', 'A3'], 11.40, 1.02, vel=68, roll_sec=0.022)
    piano.arpeggio(['F#3', 'A3', 'C#4', 'D4'], 11.72, 0.17, 0.48, 52, 60)

    piano.pedal(12.45, 13.48)
    piano.chord(['E2', 'B2', 'F#3', 'G3', 'D4'], 12.45, 1.02, vel=68, roll_sec=0.022)
    piano.arpeggio(['B3', 'D4', 'F#4', 'A4'], 12.75, 0.17, 0.48, 52, 62)

    # Contemplative Sakamoto/Hisaishi-inspired pentatonic piano answer
    piano.note('A5', 11.40, 0.56, vel=74)
    piano.note('F#5', 11.96, 0.48, vel=68)
    piano.note('E5', 12.45, 0.52, vel=72)
    piano.note('D5', 12.98, 0.50, vel=68)

    # Expressive singing cello lead counter-melody
    cello.expr_ramp(11.40, 13.45, 74, 92, steps=10)
    cello.note('F#3', 11.42, 0.54, vel=78)
    cello.note('E3', 11.96, 0.48, vel=74)
    cello.note('D3', 12.45, 0.52, vel=76)
    cello.note('B2', 12.98, 0.50, vel=72)

    strings.expr_ramp(11.40, 13.45, 60, 74, steps=8)
    strings.chord(['F#3', 'C#4', 'D4'], 11.40, 1.04, vel=56)
    strings.chord(['G3', 'B3', 'F#4'], 12.45, 1.02, vel=58)

    # --- 2.6 (13.50 - 15.50): MINIMALIST TABLET DAYLIGHT (Open Airy Space: Gmaj9 -> A6/9) ---
    # Diagonal daylight wipe crystalline harp bloom
    harp.arpeggio(['G4', 'A4', 'D5', 'E5', 'A5', 'D6'], 13.50, 0.072, 0.92, 54, 76)

    piano.pedal(13.50, 14.48)
    piano.chord(['G2', 'D3', 'A3', 'B3'], 13.50, 0.96, vel=64, roll_sec=0.022)
    piano.pedal(14.50, 15.48)
    piano.chord(['A2', 'E3', 'F#3', 'B3', 'C#4'], 14.50, 0.96, vel=64, roll_sec=0.022)

    # Airy high-register crystalline breath
    piano.note('B5', 13.52, 0.52, vel=70)
    piano.note('A5', 14.04, 0.44, vel=66)
    piano.note('F#5', 14.50, 0.50, vel=68)
    piano.note('E5', 15.00, 0.48, vel=62)

    cello.expr_ramp(13.50, 15.45, 64, 56, steps=8)
    cello.note('G2', 13.50, 0.98, vel=62)
    cello.note('A2', 14.50, 0.98, vel=62)

    strings.expr_ramp(13.50, 15.45, 68, 58, steps=8)
    strings.chord(['D4', 'F#4', 'A4'], 13.50, 0.98, vel=56)
    strings.chord(['E4', 'A4', 'C#5'], 14.50, 0.98, vel=56)

    # =========================================================================
    # ACT 3 (15.50 - 18.50): Appearance Studio Live Engine Micro-Craft
    # =========================================================================
    # 15.50 - 16.72: Continuous OKLCH Warmth scrub (-45 Cool Slate -> +60 Warm Sumi)
    # Flowing liquid piano + harp arpeggios shifting from cool F#m7(11) to warm amber Gmaj9!
    piano.pedal(15.50, 16.10)
    piano.chord(['F#2', 'C#3', 'A3'], 15.50, 0.58, vel=64, roll_sec=0.012)
    piano.arpeggio(['C#4', 'E4', 'F#4', 'A4', 'B4', 'C#5'], 15.52, 0.095, 0.34, 56, 68)

    piano.pedal(16.12, 16.70)
    piano.chord(['G2', 'D3', 'B3'], 16.12, 0.58, vel=68, roll_sec=0.012)
    piano.arpeggio(['D4', 'F#4', 'A4', 'B4', 'D5', 'F#5'], 16.14, 0.092, 0.34, 62, 74)

    cello.expr_ramp(15.50, 16.70, 62, 76, steps=6)
    cello.note('F#2', 15.50, 0.60, vel=68)
    cello.note('G2', 16.12, 0.58, vel=72)

    # 16.72, 17.04, 17.34: Exact 3-step Chrome Architecture morph (FLAT -> HAIRLINE -> ISLANDS)
    chrome_steps = [
        (16.72, 0.31, ['E2', 'B2', 'G3'], 'E5', 'E3'),
        (17.04, 0.29, ['F#2', 'D3', 'A3'], 'F#5', 'F#3'),
        (17.34, 0.27, ['G2', 'D3', 'B3'], 'G5', 'G3'),
    ]
    for ts, dur, ch_notes, mel_n, pz_n in chrome_steps:
        piano.pedal(ts, ts + dur)
        piano.chord(ch_notes, ts, dur, vel=72, roll_sec=0.010)
        piano.note(mel_n, ts, dur, vel=78)
        pizz.note(pz_n, ts, 0.15, vel=74)
        cello.note(ch_notes[0], ts, dur, vel=74)

    # 17.62 - 18.50: 5 Mineral Pigment Swatches rising into Act 4 climax!
    piano.pedal(17.62, 18.48)
    piano.chord(['A1', 'E2', 'B2', 'D3', 'G3'], 17.62, 0.86, vel=76, roll_sec=0.012)
    cello.expr_ramp(17.62, 18.48, 76, 98, steps=6)
    cello.note('A2', 17.62, 0.86, vel=82)
    strings.expr_ramp(16.72, 18.48, 56, 94, steps=10)
    strings.chord(['E4', 'A4', 'B4', 'D5'], 17.62, 0.86, vel=74)

    pigment_times = [17.62, 17.80, 17.97, 18.15, 18.32]
    pigment_mel = ['A4', 'B4', 'C#5', 'D5', 'E5']
    pigment_harp = ['A5', 'B5', 'C#6', 'D6', 'E6']
    for i, (ts, mn, hn) in enumerate(zip(pigment_times, pigment_mel, pigment_harp)):
        piano.note(mn, ts, 0.19, vel=74 + i * 4)
        harp.note(hn, ts, 0.36, vel=60 + i * 5)
        pizz.note(mn, ts, 0.12, vel=68 + i * 4)

    # =========================================================================
    # ACT 4 (18.50 - 23.40): 10 RADICAL STUDIO PERMUTATIONS — WARM ACCELERANDO CLIMAX!
    # Exact frame-locked timestamps matching PromoScene.tsx ACT4_PERMUTATIONS
    # =========================================================================
    act4_score = [
        # (start, end, is_wipe, bass, left_chord, mel1, mel2, string_chord, harp_arp)
        (18.50, 19.12, False, 'B1', ['B1', 'F#2', 'C#3', 'D3'],  'F#5', 'A5',  ['F#3', 'D4', 'A4'],  None),
        (19.12, 19.70, True,  'G1', ['G1', 'D2', 'A2', 'B2'],    'B5',  'A5',  ['G3', 'D4', 'B4'],   ['G4', 'B4', 'D5', 'F#5']),
        (19.70, 20.24, False, 'F#2',['F#2', 'D3', 'E3', 'A3'],   'A5',  'F#5', ['F#3', 'D4', 'A4'],  None),
        (20.24, 20.76, False, 'E2', ['E2', 'B2', 'F#3', 'G3'],   'G5',  'A5',  ['G3', 'B3', 'F#4'],  None),
        (20.76, 21.26, True,  'A1', ['A1', 'E2', 'B2', 'C#3'],   'B5',  'A5',  ['A3', 'E4', 'C#5'],  ['A4', 'C#5', 'E5', 'A5']),
        (21.26, 21.74, False, 'F#2',['F#2', 'C#3', 'A3', 'B3'],  'A5',  'C#6', ['A3', 'C#4', 'F#4'], None),
        (21.74, 22.20, False, 'G1', ['G1', 'D2', 'B2', 'F#3'],   'B5',  'D6',  ['B3', 'D4', 'F#4'],  None),
        (22.20, 22.62, True,  'A1', ['A1', 'E2', 'C#3', 'G3'],   'C#6', 'E6',  ['C#4', 'E4', 'A4'],  ['A4', 'E5', 'A5', 'C#6']),
        (22.62, 23.02, False, 'B1', ['B1', 'F#2', 'D3', 'A3'],   'D6',  'E6',  ['D4', 'F#4', 'B4'],  None),
        (23.02, 23.39, False, 'A1', ['A1', 'G2', 'B2', 'D3'],    'F#6', None,  ['D4', 'G4', 'B4', 'F#5'], ['D5', 'A5', 'D6', 'F#6']),
    ]

    strings.expr_ramp(18.50, 23.36, 86, 118, steps=16)
    cello.expr_ramp(18.50, 23.36, 86, 114, steps=16)

    for idx, (s0, s1, is_wipe, bass, lch, m1, m2, sch, harp_notes) in enumerate(act4_score):
        dur = max(0.20, s1 - s0 - 0.015)
        dyn = int(round(78 + idx * 2.4))  # gentle warm crescendo 78 -> 100

        # Piano harmonic block + uplifting melody
        piano.pedal(s0, s1 - 0.012)
        piano.chord(lch, s0, dur, vel=dyn - 4, roll_sec=0.010, humanize_ms=1.5)
        if m2 is not None:
            half = dur * 0.52
            piano.note(m1, s0, half, vel=min(108, dyn + 6))
            piano.note(m2, s0 + half, dur - half, vel=min(106, dyn + 2))
            # Subtle inner 8th-note momentum on piano mid-voice
            piano.note(lch[-1], s0 + half, dur - half, vel=dyn - 14)
        else:
            # Final peak beat 10: soaring F#6 right up to the silence cut!
            piano.note(m1, s0, dur, vel=106)
            piano.note('A5', s0, dur, vel=88)

        # Warm Cello bass anchor + octave energy
        cello.note(bass, s0, dur, vel=min(104, dyn + 2))

        # Chamber strings soaring swell
        strings.chord(sch, s0, dur, vel=min(92, dyn - 10), roll_sec=0.005)

        # Crisp wooden pizzicato driving each cut + syncopated upbeat
        pizz.note(lch[1], s0, 0.14, vel=min(104, dyn + 4))
        if dur >= 0.36:
            pizz.note(lch[-1], s0 + dur * 0.5, 0.12, vel=min(94, dyn - 8))

        # Harp glissando sparkle on light/paper polarity wipes!
        if harp_notes:
            for hi, hn in enumerate(harp_notes):
                hs = s0 + hi * 0.042
                hdur = min(0.42, max(0.06, 23.38 - hs))
                u = hi / max(1, len(harp_notes) - 1)
                hv = int(round(min(92, dyn - 6) + (min(102, dyn + 4) - min(92, dyn - 6)) * u))
                harp.note(hn, hs, hdur, vel=hv, humanize_ms=1.5)

    # =========================================================================
    # 23.40 - 23.80: ABSOLUTE DRAMATIC SILENCE!
    # Lift sustain & cut expression cleanly at 23.395s so the silence hits hard.
    # =========================================================================
    for tr in (piano, cello, strings, harp, pizz):
        tr.cc(23.395, 64, 0, order=0)
        tr.cc(23.395, 11, 0, order=0)

    # Restore expression cleanly right at 23.79s for Act 5 cotton rag paper entry
    piano.cc(23.79, 11, 102, order=0)
    harp.cc(23.79, 11, 96, order=0)
    cello.cc(24.30, 11, 78, order=0)
    strings.cc(24.30, 11, 52, order=0)

    # =========================================================================
    # ACT 5 (23.80 - 28.00): Warm Cotton Rag Paper End Card — Timeless Dmaj9 Home
    # =========================================================================
    # 23.80 - 24.34: Gentle luminous rising arpeggio riding the horizontal paper curtain wipe
    piano.pedal(23.80, 27.78)
    harp.arpeggio(['D4', 'A4', 'E5', 'F#5'], 23.82, 0.125, 1.35, 46, 66)
    piano.note('D4', 23.84, 0.55, vel=46, humanize_ms=2)
    piano.note('A4', 24.02, 0.55, vel=50, humanize_ms=2)
    piano.note('E5', 24.18, 0.55, vel=56, humanize_ms=2)

    # 24.34: THE WARM RESONANT ATELIER CHORD (Dmaj9) as Ink Studio logo settles!
    piano.chord(['D2', 'A2', 'E3', 'F#3', 'A3', 'D4'], 24.34, 3.35, vel=68, roll_sec=0.028, vel_curve=-6)
    piano.note('F#5', 24.46, 0.66, vel=66, humanize_ms=2)

    # 25.12 & 25.64: Intimate 2-note closing "signature" on piano as tagline appears
    piano.note('E5', 25.12, 0.54, vel=54, humanize_ms=3)
    piano.note('F#5', 25.64, 2.08, vel=50, humanize_ms=3)

    # Cello warm embrace fading gracefully with the end card
    cello.expr_ramp(24.34, 27.82, 78, 12, steps=16)
    cello.note('D2', 24.34, 3.38, vel=66)
    cello.note('A2', 24.38, 3.32, vel=56)

    # Chamber strings soft golden halo fading into warm stillness
    strings.expr_ramp(24.34, 25.40, 44, 72, steps=6)
    strings.expr_ramp(25.40, 27.85, 72, 8, steps=14)
    strings.chord(['D4', 'E4', 'F#4', 'A4'], 24.36, 3.36, vel=54, roll_sec=0.015)

    # Final tiny delicate harp harmonic bell on logo settle
    harp.note('A5', 24.52, 2.20, vel=52)
    harp.note('D6', 25.66, 1.95, vel=44)

    return piano, [piano, cello, strings, harp, pizz]


def write_smf_type1(out_path: str, track_chunks: List[bytes]):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    header = b'MThd' + struct.pack('>IHHH', 6, 1, len(track_chunks), PPQ)
    with open(out_path, 'wb') as f:
        f.write(header)
        for chunk in track_chunks:
            f.write(chunk)


def verify_midi_file(path: str):
    """Parse SMF Type 1 binary back to verify header, track integrity, zero stuck notes, and silence gap."""
    data = open(path, 'rb').read()
    assert data[:4] == b'MThd', 'Invalid MThd header'
    hdr_len, fmt, ntrks, division = struct.unpack('>IHHH', data[4:14])
    assert hdr_len == 6 and fmt == 1 and division == PPQ

    pos = 14
    total_notes = 0
    silence_violations = 0
    max_tick_seen = 0
    s_lo = sec_to_tick(23.42)
    s_hi = sec_to_tick(23.78)

    for trk_idx in range(ntrks):
        assert data[pos:pos + 4] == b'MTrk', f'Track {trk_idx} missing MTrk'
        trk_len = struct.unpack('>I', data[pos + 4:pos + 8])[0]
        pos += 8
        end_pos = pos + trk_len
        cur_tick = 0
        active_notes: dict[tuple[int, int], int] = {}

        while pos < end_pos:
            # Read VLQ delta
            delta = 0
            while True:
                b = data[pos]
                pos += 1
                delta = (delta << 7) | (b & 0x7F)
                if not (b & 0x80):
                    break
            cur_tick += delta
            if cur_tick > max_tick_seen:
                max_tick_seen = cur_tick

            status = data[pos]
            pos += 1
            if status == 0xFF:
                _meta_type = data[pos]
                pos += 1
                mlen = 0
                while True:
                    b = data[pos]
                    pos += 1
                    mlen = (mlen << 7) | (b & 0x7F)
                    if not (b & 0x80):
                        break
                pos += mlen
            elif status in (0xF0, 0xF7):
                slen = 0
                while True:
                    b = data[pos]
                    pos += 1
                    slen = (slen << 7) | (b & 0x7F)
                    if not (b & 0x80):
                        break
                pos += slen
            else:
                kind = status & 0xF0
                ch = status & 0x0F
                if kind in (0xC0, 0xD0):
                    pos += 1
                else:
                    d1, d2 = data[pos], data[pos + 1]
                    pos += 2
                    if kind == 0x90 and d2 > 0:
                        total_notes += 1
                        active_notes[(ch, d1)] = cur_tick
                        if s_lo <= cur_tick <= s_hi:
                            silence_violations += 1
                    elif kind == 0x80 or (kind == 0x90 and d2 == 0):
                        start_tk = active_notes.pop((ch, d1), None)
                        if start_tk is not None and start_tk < s_hi and cur_tick > s_lo:
                            silence_violations += 1

        assert len(active_notes) == 0, f'Track {trk_idx} has {len(active_notes)} stuck notes!'
        assert pos == end_pos

    print(
        f'VERIFIED {os.path.basename(path)} | format=SMF1 | tracks={ntrks} | '
        f'notes={total_notes} | duration={max_tick_seen / TICKS_PER_SEC:.2f}s | '
        f'stuck_notes=0 | silence_gap_violations={silence_violations}'
    )


def main():
    out_dir = os.path.join(os.path.dirname(__file__), 'out')
    conductor = build_conductor_track()
    piano_solo, ensemble = compose_tracks()

    full_path = os.path.join(out_dir, 'ink-studio-promo-soundtrack.mid')
    solo_path = os.path.join(out_dir, 'ink-studio-promo-solo-piano.mid')

    write_smf_type1(full_path, [conductor] + [tr.to_track_bytes() for tr in ensemble])
    write_smf_type1(solo_path, [conductor, piano_solo.to_track_bytes()])

    verify_midi_file(full_path)
    verify_midi_file(solo_path)


if __name__ == '__main__':
    main()
