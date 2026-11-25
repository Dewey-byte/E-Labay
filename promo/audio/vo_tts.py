# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = ["kokoro-onnx>=0.4.9", "faster-whisper==1.1.1", "requests", "numpy"]
# ///
"""Narration from a synthetic male voice (Kokoro, offline), placed on the film's beat grid.

1. Synthesizes each script line phrase by phrase (split at , . : ?) with the Kokoro
   voice VOICE, so the pauses between phrases are set here, not guessed.
2. Speeds a line up (never past MAX_SPEED) when it would run past its shot.
3. Finds each word's onset with local Whisper, for the word-by-word captions.
4. Writes audio/vo.wav (film length, matched to the old narration's loudness) and
   audio/vo_lines.json in the format film.js reads.

Model files (once): kokoro-v1.0.fp16.onnx and voices-v1.0.bin from
github.com/thewh1teagle/kokoro-onnx (release model-files-v1.0) in ~/.cache/kokoro/.

    uv run promo/audio/vo_tts.py            (synthesize, place, write)
    uv run promo/audio/vo_tts.py --plan     (print only)
"""
import difflib
import json
import os
import re
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

FILM = Path(__file__).resolve().parents[1]
MODELS = Path(os.path.expanduser("~/.cache/kokoro"))
VOICE = "am_michael"   # warm American male narrator
SPEED = 1.0
MAX_SPEED = 1.25
SR = 48000
TARGET_LUFS = -18.3     # level the mix was balanced for

# Kokoro reads "E-Labay" as "EE-LAB-ay"; say it "ee-LAH-bye". "can track" blurred
# into "contract", and the hook's "waste?" lost its t (heard as "ways?").
PRONOUNCE = {"ˈiːlˈæbeɪ": "iːlˈɑːbaɪ", "kæn tɹˈæk": "kˈæn tɹˈæk", "wˈeɪst?": "wˈeɪstʰ?"}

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
# Onset beat of each line, and the beat it must be finished by (its shot's caption leaves then).
BEATS = [1, 9, 17.5, 26.5, 36, 45, 53, 61.5]
LIMITS = [7.3, 16.5, 25.6, 35.1, 44.1, 52.1, 60.5, 71.5]
# Silence after a phrase, by its closing punctuation (s). The end card breathes more.
GAPS = {",": 0.16, ":": 0.30, ".": 0.32, "?": 0.32}
GAPS_END = {",": 0.30, ".": 0.45}


def phrases_of(line):
    return [p.strip() for p in re.findall(r"[^,.:?]+[,.:?]?", line) if p.strip()]


def to48k(x, sr):
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(sr), "-ac", "1", "-i", "-",
                          "-ar", str(SR), "-f", "f32le", "-"], input=x.astype(np.float32).tobytes(),
                         check=True, capture_output=True).stdout
    return np.frombuffer(pcm, dtype=np.float32).copy()


def trim(x, thresh_db=-60.0, pad=0.012, tail=0.05):
    hop = int(0.005 * SR)
    n = len(x) // hop
    rms = np.sqrt(np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    on = np.where(20 * np.log10(rms) > thresh_db)[0]
    if not len(on):
        return x
    a = max(0, on[0] * hop - int(pad * SR))
    b = min(len(x), (on[-1] + 1) * hop + int(tail * SR))   # keep final consonants (waste, clean)
    y = x[a:b].copy()
    f = int(0.004 * SR)
    y[:f] *= np.linspace(0, 1, f)
    y[-f:] *= np.linspace(1, 0, f)
    return y


def synth_line(kokoro, line, speed, gaps):
    parts, spans, t = [], [], 0.0
    chunks = phrases_of(line)
    for j, ph in enumerate(chunks):
        phon = kokoro.tokenizer.phonemize(ph, "en-us")
        for a, b in PRONOUNCE.items():
            phon = phon.replace(a, b)
        audio, sr = kokoro.create(phon, voice=VOICE, speed=speed, is_phonemes=True, trim=False)
        audio = trim(to48k(audio, sr))
        spans.append((round(t, 3), round(t + len(audio) / SR, 3)))
        parts.append(audio)
        t += len(audio) / SR
        if j < len(chunks) - 1:
            gap = np.zeros(int(gaps.get(ph[-1], 0.12) * SR), dtype=np.float32)
            parts.append(gap)
            t += len(gap) / SR
    return np.concatenate(parts), spans


def norm(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def word_onsets(script_words, heard):
    """Onset of each script word, by matching its letters to the heard words' letters."""
    hs, ht = [], []
    for w in heard:
        n = norm(w["word"])
        for j, ch in enumerate(n):
            hs.append(ch)
            ht.append(w["start"] + (w["end"] - w["start"]) * j / max(1, len(n)))
    ss, owner = [], []
    for i, w in enumerate(script_words):
        for ch in norm(w):
            ss.append(ch)
            owner.append(i)
    match = {}
    for a, b, size in difflib.SequenceMatcher(None, ss, hs, autojunk=False).get_matching_blocks():
        for k in range(size):
            match[a + k] = b + k
    onsets = [None] * len(script_words)
    for ci, wi in enumerate(owner):
        if ci in match and onsets[wi] is None:
            onsets[wi] = ht[match[ci]]
    # fill gaps by interpolation, then force non-decreasing
    known = [i for i, v in enumerate(onsets) if v is not None]
    for i in range(len(onsets)):
        if onsets[i] is None:
            lo = max([k for k in known if k < i], default=None)
            hi = min([k for k in known if k > i], default=None)
            if lo is None and hi is None:
                onsets[i] = 0.0
            elif lo is None:
                onsets[i] = onsets[hi]
            elif hi is None:
                onsets[i] = onsets[lo]
            else:
                onsets[i] = onsets[lo] + (onsets[hi] - onsets[lo]) * (i - lo) / (hi - lo)
    for i in range(1, len(onsets)):
        onsets[i] = max(onsets[i], onsets[i - 1])
    return onsets


def loudness(x):
    out = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-",
                          "-af", "ebur128", "-f", "null", "-"], input=x.astype(np.float32).tobytes(),
                         capture_output=True).stderr.decode(errors="ignore")
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", out)[-1])


def main():
    plan_only = "--plan" in sys.argv
    from kokoro_onnx import Kokoro
    from faster_whisper import WhisperModel

    beats = json.loads((FILM / "beats.json").read_text())
    period, offset = beats["period"], beats["offset"]
    kokoro = Kokoro(str(MODELS / "kokoro-v1.0.fp16.onnx"), str(MODELS / "voices-v1.0.bin"))
    whisper = WhisperModel("small.en", device="cpu", compute_type="int8")

    lines_audio, placed = [], []
    for i, line in enumerate(LINES):
        gaps = GAPS_END if i == len(LINES) - 1 else GAPS
        start = offset + BEATS[i] * period
        budget = (LIMITS[i] - BEATS[i]) * period
        speed = SPEED
        audio, spans = synth_line(kokoro, line, speed, gaps)
        while len(audio) / SR > budget and speed < MAX_SPEED:
            speed = min(MAX_SPEED, round(speed * (len(audio) / SR) / budget * 1.01, 3))
            audio, spans = synth_line(kokoro, line, speed, gaps)
        dur = len(audio) / SR
        if dur > budget:
            print(f"warning: line {i + 1} runs {dur - budget:.2f}s past its shot even at speed {speed}")

        # word onsets (line time) from local Whisper
        x16 = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-",
                              "-ar", "16000", "-f", "f32le", "-"], input=audio.tobytes(),
                             check=True, capture_output=True).stdout
        segs, _ = whisper.transcribe(np.frombuffer(x16, dtype=np.float32), language="en", word_timestamps=True,
                                     initial_prompt="E-Labay. Collector. faculty offices. segregate.")
        heard = [{"word": w.word.strip(), "start": w.start, "end": w.end, "p": w.probability} for s in segs for w in s.words]
        script = line.split()
        onsets = word_onsets(script, heard)
        # a phrase's first word starts exactly where its audio starts
        k = 0
        for (a, _), ph in zip(spans, phrases_of(line)):
            onsets[k] = a
            k += len(ph.split())
        for j in range(1, len(onsets)):
            onsets[j] = max(onsets[j], onsets[j - 1])

        lines_audio.append(audio)
        placed.append({"line": i + 1, "beat": BEATS[i], "start": round(start, 3), "end": round(start + dur, 3),
                       "text": line, "speed": speed,
                       "phrases": [[round(start + a, 3), round(start + b, 3)] for a, b in spans],
                       "words": [[w, round(start + t, 3)] for w, t in zip(script, onsets)],
                       "heard": " ".join(h["word"] + ("(?)" if h["p"] < 0.6 else "") for h in heard)})

    for p in placed:
        print(f"line {p['line']}: beat {p['beat']:>5} @ {p['start']:6.2f}s -> {p['end']:6.2f}s  speed {p['speed']:<5}  heard: {p['heard']}")
    if plan_only:
        return

    total = int(round(json.loads((FILM / "film.json").read_text())["duration"] * SR))
    out = np.zeros(total, dtype=np.float32)
    for p, audio in zip(placed, lines_audio):
        s = int(round(p["start"] * SR))
        n = max(0, min(len(audio), total - s))
        out[s: s + n] += audio[:n]
    gain = 10 ** ((TARGET_LUFS - loudness(out)) / 20)
    out *= gain
    peak = float(np.max(np.abs(out)))
    if peak > 0.89:   # keep -1 dBFS headroom
        out *= 0.89 / peak
    pcm16 = (np.clip(out, -1, 1) * 32767).astype("<i2")
    with wave.open(str(FILM / "audio/vo.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm16.tobytes())
    for p in placed:
        p.pop("heard")
    (FILM / "audio/vo_lines.json").write_text(json.dumps(placed, indent=1))
    print(f"gain {20 * np.log10(gain):+.1f} dB, peak {20 * np.log10(max(1e-9, float(np.max(np.abs(out))))):.1f} dBFS")
    print("-> audio/vo.wav, audio/vo_lines.json")


if __name__ == "__main__":
    main()
