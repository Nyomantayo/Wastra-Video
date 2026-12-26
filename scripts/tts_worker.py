"""Pekerja TTS: satu proses hidup, menerima satu JSON per baris di stdin, membalas satu JSON per baris di stdout.

Dijalankan oleh server/lib/tts.ts dengan: .venv/Scripts/python.exe -I -X utf8 scripts/tts_worker.py
Permintaan: {"id": 1, "model": "<path .onnx Piper, atau folder Supertonic>", "speed": 1.0, "out": "<path .wav>",
             "segments": [{"text": "...", "pause": 0.35}, ...], "style": "<path .json>", "lang": "id"}
             style dan lang hanya untuk Supertonic.
Balasan   : {"id": 1, "ok": true, "duration": 3.2, "segments": [{"start": 0.0, "duration": 1.4}, ...]}
            {"id": 1, "ok": false, "error": "..."}
Selesai sendiri saat stdin ditutup.
"""

import json
import os
import re
import sys
import unicodedata
import wave

# Pustaka lain bisa menulis ke stdout; amankan jalur protokol lalu alihkan stdout ke stderr.
_reply = os.fdopen(os.dup(1), "wb", buffering=0)
os.dup2(2, 1)

import numpy as np  # noqa: E402
# Jaga RAM: hanya satu model di memori pada satu waktu.
_loaded: dict = {"path": None, "voice": None}


def reply(obj: dict) -> None:
    _reply.write((json.dumps(obj) + "\n").encode("ascii"))


class Piper:
    def __init__(self, path: str) -> None:
        # Diimpor di sini karena yang hanya memasang Supertonic tidak punya paket ini.
        from piper_tts import PiperVoice, SynthesisConfig

        self.voice, self.config = PiperVoice.load(path), SynthesisConfig
        self.rate = int(self.voice.config.sample_rate)

    def say(self, text: str, req: dict) -> np.ndarray:
        config = self.config(length_scale=float(self.voice.config.length_scale) / float(req["speed"]))
        chunks = [c.audio_float_array for c in self.voice.synthesize(text, syn_config=config)]
        return np.concatenate(chunks).astype(np.float32) if chunks else np.zeros(0, np.float32)


class Supertonic:
    """Empat model ONNX: panjang ucapan, isi teks, pembentuk suara (bertahap dari derau), lalu gelombang suaranya."""

    STEPS = 8

    def __init__(self, folder: str) -> None:
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.log_severity_level = 3
        load = lambda name: ort.InferenceSession(os.path.join(folder, "onnx", name + ".onnx"), options, providers=["CPUExecutionProvider"])  # noqa: E731
        self.length, self.encoder, self.shaper, self.vocoder = load("duration_predictor"), load("text_encoder"), load("vector_estimator"), load("vocoder")
        with open(os.path.join(folder, "onnx", "tts.json"), encoding="utf-8") as f:
            config = json.load(f)
        with open(os.path.join(folder, "onnx", "unicode_indexer.json"), encoding="utf-8") as f:
            self.index = json.load(f)
        self.rate = int(config["ae"]["sample_rate"])
        self.hop = int(config["ae"]["base_chunk_size"]) * int(config["ttl"]["chunk_compress_factor"])
        self.depth = int(config["ttl"]["latent_dim"]) * int(config["ttl"]["chunk_compress_factor"])
        self.styles: dict = {}

    def style(self, path: str) -> tuple:
        if path not in self.styles:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            self.styles[path] = tuple(np.array(data[k]["data"], np.float32).reshape(data[k]["dims"]) for k in ("style_ttl", "style_dp"))
        return self.styles[path]

    def ids(self, text: str, lang: str) -> np.ndarray:
        text = unicodedata.normalize("NFKD", text)
        text = re.sub(r"[\u2010-\u2015]", "-", text).translate({0x201C: '"', 0x201D: '"', 0x2018: "'", 0x2019: "'", 0xB4: "'", 0x60: "'"})
        text = re.sub(r"\s+", " ", re.sub(r"[_\[\]|/#<>\\]", " ", text)).strip()
        if not re.search(r"[.!?;:,'\")]$", text):
            text += "."
        codes = (self.index[ord(c)] if ord(c) < len(self.index) else -1 for c in f"<{lang}>{text}</{lang}>")
        # Huruf yang tidak dikenal modelnya dilewati, bukan menggagalkan seluruh kalimat.
        return np.array([[c for c in codes if c >= 0]], np.int64)

    def say(self, text: str, req: dict) -> np.ndarray:
        voice, pace = self.style(req["style"])
        ids = self.ids(text, req["lang"])
        mask = np.ones((1, 1, ids.shape[1]), np.float32)
        seconds = float(self.length.run(None, {"text_ids": ids, "style_dp": pace, "text_mask": mask})[0].reshape(-1)[0]) / float(req["speed"])
        words = self.encoder.run(None, {"text_ids": ids, "style_ttl": voice, "text_mask": mask})[0]
        size = max(1, -(-int(seconds * self.rate) // self.hop))
        # Benih tetap: naskah yang sama selalu terdengar sama saat dibuat ulang.
        sound = np.random.default_rng(7).standard_normal((1, self.depth, size), np.float32)
        room, total = np.ones((1, 1, size), np.float32), np.array([self.STEPS], np.float32)
        for i in range(self.STEPS):
            sound = self.shaper.run(None, {"noisy_latent": sound, "text_emb": words, "style_ttl": voice, "text_mask": mask, "latent_mask": room, "current_step": np.array([i], np.float32), "total_step": total})[0]
        return self.vocoder.run(None, {"latent": sound})[0].reshape(-1)[: int(seconds * self.rate)].astype(np.float32)


def get_voice(path: str):
    if _loaded["path"] != path:
        _loaded["path"], _loaded["voice"] = None, None
        _loaded["voice"] = Supertonic(path) if os.path.isdir(path) else Piper(path)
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
    rate = voice.rate
    parts, marks, cursor, pause = [], [], 0, 0.0
    for seg in req["segments"]:
        audio = trim(voice.say(seg["text"], req), rate)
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
