"""Pekerja TTS: satu proses hidup, menerima satu JSON per baris di stdin, membalas satu JSON per baris di stdout.

Dijalankan oleh server/lib/tts.ts dengan: .venv/Scripts/python.exe -I -X utf8 scripts/tts_worker.py
Permintaan: {"id": 1, "model": "<path .onnx>", "speed": 1.0, "out": "<path .wav>",
             "segments": [{"text": "...", "pause": 0.35}, ...]}
Balasan   : {"id": 1, "ok": true, "duration": 3.2, "segments": [{"start": 0.0, "duration": 1.4}, ...]}
            {"id": 1, "ok": false, "error": "..."}
Selesai sendiri saat stdin ditutup.
"""

import json
import os
import sys
import wave

# Pustaka lain bisa menulis ke stdout; amankan jalur protokol lalu alihkan stdout ke stderr.
_reply = os.fdopen(os.dup(1), "wb", buffering=0)
os.dup2(2, 1)

import numpy as np  # noqa: E402
from piper_tts import PiperVoice, SynthesisConfig  # noqa: E402

# Jaga RAM: hanya satu model di memori pada satu waktu.
_loaded: dict = {"path": None, "voice": None}


def reply(obj: dict) -> None:
    _reply.write((json.dumps(obj) + "\n").encode("ascii"))


def get_voice(path: str) -> PiperVoice:
    if _loaded["path"] != path:
        _loaded["path"], _loaded["voice"] = None, None
        _loaded["voice"] = PiperVoice.load(path)
        _loaded["path"] = path
    return _loaded["voice"]


def trim(audio: np.ndarray, rate: int) -> np.ndarray:
    """Buang hening di awal dan akhir kalimat (jeda antar kalimat ditambahkan sendiri)."""
    win = max(1, rate // 100)
    n = len(audio) // win
    if n == 0:
        return audio
    level = np.sqrt(np.mean(audio[: n * win].reshape(n, win) ** 2, axis=1))
    loud = np.flatnonzero(level > max(0.004, float(level.max()) * 0.02))
    if len(loud) == 0:
        return audio[:0]
    return audio[max(0, (loud[0] - 3) * win) : min(len(audio), (loud[-1] + 7) * win)]


def handle(req: dict) -> dict:
    voice = get_voice(req["model"])
    rate = int(voice.config.sample_rate)
    config = SynthesisConfig(length_scale=float(voice.config.length_scale) / float(req["speed"]))
    parts, marks, cursor, pause = [], [], 0, 0.0
    for seg in req["segments"]:
        chunks = [c.audio_float_array for c in voice.synthesize(seg["text"], syn_config=config)]
        audio = trim(np.concatenate(chunks).astype(np.float32), rate) if chunks else np.zeros(0, np.float32)
        if len(audio) == 0:
            marks.append({"start": cursor / rate, "duration": 0.0})
            continue
        if parts:
            gap = int(rate * pause)
            parts.append(np.zeros(gap, np.float32))
            cursor += gap
        marks.append({"start": cursor / rate, "duration": len(audio) / rate})
        parts.append(audio)
        cursor += len(audio)
        pause = float(seg["pause"])
    if cursor == 0:
        raise ValueError("teks tidak menghasilkan suara")
    pcm = (np.clip(np.concatenate(parts), -1, 1) * 32767).astype("<i2")
    with wave.open(req["out"], "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    return {"duration": cursor / rate, "segments": marks}


def main() -> None:
    reply({"ready": True})
    for line in sys.stdin.buffer:
        if not line.strip():
            continue
        req = {}
        try:
            req = json.loads(line)
            reply({"id": req["id"], "ok": True, **handle(req)})
        except Exception as e:  # satu permintaan gagal tidak boleh mematikan proses
            reply({"id": req.get("id"), "ok": False, "error": f"{type(e).__name__}: {e}"})


if __name__ == "__main__":
    main()
