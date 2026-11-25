# /// script
# requires-python = ">=3.10"
# dependencies = ["faster-whisper==1.1.1", "requests", "numpy"]
# ///
"""Local transcription of the narration with word timings and confidence.

Runs entirely on this PC (faster-whisper, CPU). Used to find each line, flag
unclear words (low probability) and stumbles before the voice is edited.

    uv run promo/audio/transcribe.py promo/audio/vo/take1.wav
"""
import json
import subprocess
import sys

import numpy as np

from faster_whisper import WhisperModel

path = sys.argv[1]
model = WhisperModel("small.en", device="cpu", compute_type="int8")
# Decode with ffmpeg (16 kHz mono float) to avoid PyAV version issues.
pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                     check=True, capture_output=True).stdout
audio = np.frombuffer(pcm, dtype=np.float32)
segments, info = model.transcribe(
    audio,
    language="en",
    word_timestamps=True,
    vad_filter=True,
    initial_prompt="E-Labay. Collector. faculty offices. segregate. biodegradable.",
)
words = []
for seg in segments:
    for w in seg.words:
        words.append({"word": w.word.strip(), "start": round(w.start, 2), "end": round(w.end, 2), "p": round(w.probability, 2)})
out = path.rsplit(".", 1)[0] + ".words.json"
json.dump(words, open(out, "w", encoding="utf-8"), indent=1)

# Print as lines split at pauses >= 0.6 s
line, last_end = [], None
for w in words:
    if last_end is not None and w["start"] - last_end >= 0.6:
        print(f"[{line[0]['start']:6.2f}-{line[-1]['end']:6.2f}] " + " ".join(x["word"] + ("(?)" if x["p"] < 0.6 else "") for x in line))
        line = []
    line.append(w)
    last_end = w["end"]
if line:
    print(f"[{line[0]['start']:6.2f}-{line[-1]['end']:6.2f}] " + " ".join(x["word"] + ("(?)" if x["p"] < 0.6 else "") for x in line))
print("low-confidence words:", [(w["word"], w["start"], w["p"]) for w in words if w["p"] < 0.6])
print("->", out)
