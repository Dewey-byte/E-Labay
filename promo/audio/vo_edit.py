# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy"]
# ///
"""Edits the enhanced narration onto the film's beat grid.

Not used now: the film's narration comes from audio/vo_tts.py (synthetic male voice).
Running this script puts the recorded take back in audio/vo.wav and vo_lines.json.

1. Finds speech segments in the take from its RMS envelope (the recording's
   gaps are digital silence, so the split is clean).
2. Groups segments into the 8 script lines (by the transcript's word times).
3. Tightens pauses inside a line to at most MAX_INNER seconds.
4. Places each line so its first word lands on a beat, at least MIN_GAP after
   the previous line, never earlier than the line's planned beat.
5. Writes audio/vo.wav (film length) and audio/vo_lines.json for film.js.

    uv run promo/audio/vo_edit.py            (place and write)
    uv run promo/audio/vo_edit.py --plan     (print only)
"""
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

FILM = Path(__file__).resolve().parents[1]
TAKE = FILM / "audio/vo/take1_enhanced.wav"
# Silences are detected on the raw take (its gaps are digital silence); the
# enhanced take shares its timeline, so the cuts apply to it unchanged.
RAW = FILM / "audio/vo/take1.wav"
SR = 48000
MAX_INNER = 0.32      # longest pause kept inside a line (s)
MIN_GAP = 0.45        # minimum silence between lines (s)
PRE, POST = 0.03, 0.09  # padding around each segment (s)
END_HOLD = 2.2        # end card time after the last word (s)

LINES = [
    "How well does our campus segregate its waste?",
    "Meet E-Labay: waste collection tracking for our faculty offices.",
    "The Collector schedules each pickup, and the office is notified right away.",
    "At collection, four waste categories are checked, and the score is calculated on the spot.",
    "Points are verified and recorded instantly. Never faked, never counted twice.",
    "Offices get every result in real time and can track their progress.",
    "And the campus leaderboard turns proper segregation into friendly competition.",
    "E-Labay. Segregate right, earn points, and keep our campus clean.",
]
# Planned onset beat per line (docs/shotlist.md); placement may push later.
PLANNED = [1, 9, 17, 25, 35, 43, 51, 59]
# Take time (s) where each line starts, from the transcript (take1_enhanced.words.json).
LINE_STARTS = [4.6, 9.7, 16.7, 24.4, 30.6, 39.2, 44.3, 50.7]


def load(path=TAKE):
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                         check=True, capture_output=True).stdout
    return np.frombuffer(pcm, dtype=np.float32).copy()


def segments(x, thresh_db=-50.0, min_gap=0.15, min_len=0.08):
    hop = int(0.01 * SR)
    n = len(x) // hop
    rms = np.sqrt(np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    on = 20 * np.log10(rms) > thresh_db
    segs, start, last_on = [], None, None
    for i, v in enumerate(on):
        t = i * hop / SR
        if v:
            if start is None:
                start = t
            last_on = t + hop / SR
        elif start is not None and t - last_on >= min_gap:
            segs.append((start, last_on))
            start = None
    if start is not None:
        segs.append((start, last_on))
    return [(a, b) for a, b in segs if b - a >= min_len]


def main():
    plan_only = "--plan" in sys.argv
    beats = json.loads((FILM / "beats.json").read_text())
    period, offset = beats["period"], beats["offset"]
    x = load()
    segs = segments(load(RAW), thresh_db=-60.0)

    # group segments into lines
    groups = [[] for _ in LINES]
    for a, b in segs:
        idx = max(i for i, s in enumerate(LINE_STARTS) if a >= s - 0.3) if a >= LINE_STARTS[0] - 0.3 else None
        if idx is not None:
            groups[idx].append((a, b))

    # build each line's audio with tightened inner pauses
    lines_audio, line_parts = [], []
    for i, g in enumerate(groups):
        if not g:
            sys.exit(f"line {i + 1} has no audio")
        parts, words, rel, cursor = [], [], [], 0.0
        for j, (a, b) in enumerate(g):
            a0, b0 = max(0, a - PRE), min(len(x) / SR, b + POST)
            seg = x[int(a0 * SR): int(b0 * SR)]
            if j:
                gap = min(MAX_INNER, a - g[j - 1][1])
                pad = np.zeros(int(max(0.0, gap - PRE - POST) * SR), dtype=np.float32)
                parts.append(pad)
                cursor += len(pad) / SR
            rel.append((round(cursor + (a - a0), 3), round(cursor + (b - a0), 3)))
            parts.append(seg)
            cursor += len(seg) / SR
        audio = np.concatenate(parts)
        # short fades so cuts never click
        f = int(0.006 * SR)
        audio[:f] *= np.linspace(0, 1, f)
        audio[-f:] *= np.linspace(1, 0, f)
        lines_audio.append(audio)
        line_parts.append(rel)

    # transcript words (take time) for word-by-word captions
    heard = json.loads((TAKE.with_suffix("").with_name(TAKE.stem + ".words.json")).read_text())

    # place lines on beats
    placed, prev_end = [], 0.0
    for i, audio in enumerate(lines_audio):
        beat = PLANNED[i]
        while offset + beat * period - PRE < prev_end + MIN_GAP:
            beat += 0.5
        t0 = offset + beat * period - PRE   # speech onset lands on the beat
        dur = len(audio) / SR
        # heard word onsets in placed time
        onsets = []
        for (a, b), (ra, _) in zip(groups[i], line_parts[i]):
            for w in heard:
                if a - 0.15 <= w["start"] <= b + 0.05:
                    onsets.append(round(t0 + ra + max(0.0, w["start"] - a), 3))
        onsets = sorted(set(onsets)) or [round(t0 + PRE, 3)]
        # map the script's words onto the heard onsets by position (spelling comes from the script)
        script = LINES[i].split()
        n, m = len(script), len(onsets)
        words = [[script[k], onsets[round(k * (m - 1) / max(1, n - 1))]] for k in range(n)]
        placed.append({"line": i + 1, "beat": beat, "start": round(t0 + PRE, 3), "end": round(t0 + dur - POST, 3),
                       "text": LINES[i],
                       "phrases": [[round(t0 + a, 3), round(t0 + b, 3)] for a, b in line_parts[i]],
                       "words": words})
        prev_end = t0 + dur
    last_end = placed[-1]["end"]
    film_len = last_end + END_HOLD
    bar = 4 * period
    film_len_bars = int(np.ceil((film_len - offset) / bar))
    film_dur = round(offset + film_len_bars * bar, 3)

    for p in placed:
        print(f"line {p['line']}: beat {p['beat']:>5} @ {p['start']:6.2f}s -> {p['end']:6.2f}s  ({p['end'] - p['start']:4.2f}s)  {p['text'][:48]}")
    print(f"last word ends {last_end:.2f}s; film needs {film_len:.2f}s -> {film_len_bars} bars = {film_dur}s")
    if plan_only:
        return

    total = int(round(float((FILM / 'film.json').exists() and json.loads((FILM / 'film.json').read_text())['duration']) * SR))
    if total < int(film_dur * SR):
        sys.exit(f"film.json duration is shorter than {film_dur}s; update it and regenerate the music first")
    out = np.zeros(total, dtype=np.float32)
    for p, audio in zip(placed, lines_audio):
        s = int((p["start"] - PRE) * SR)
        out[s: s + len(audio)] += audio[: max(0, min(len(audio), total - s))]
    pcm16 = (np.clip(out, -1, 1) * 32767).astype("<i2")
    with wave.open(str(FILM / "audio/vo.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm16.tobytes())
    (FILM / "audio/vo_lines.json").write_text(json.dumps(placed, indent=1))
    print("-> audio/vo.wav, audio/vo_lines.json")


if __name__ == "__main__":
    main()
