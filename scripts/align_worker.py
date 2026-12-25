"""Mencari waktu tiap kata dari naskah yang sudah dikenali, memakai perhatian silang (cross-attention) model Whisper kecil.

Model utama hanya memberi waktu per kalimat. Di sini naskahnya "dibacakan ulang" ke model base, lalu dilihat
bagian audio mana yang diperhatikan saat tiap kata ditulis (cara yang sama dengan word timestamps di openai-whisper).
Berkas model: ggml-base-q5_1.bin dari whisper.cpp. Hanya butuh numpy.

Dijalankan oleh server/lib/words.ts: .venv/Scripts/python.exe -I -X utf8 scripts/align_worker.py <model>
Masukan (stdin, biner): satu baris JSON [{"samples": n, "lang": "id", "words": ["Halo", ...]}, ...] lalu semua audio mono 16 kHz float32.
Keluaran: satu baris JSON per potongan: {"i": 0, "words": [mulai tiap kata, ...]}
"""

import json
import re
import struct
import sys

import numpy as np

RATE, N_FFT, HOP, FRAMES = 16000, 400, 160, 3000
SOT, EOT, TRANSCRIBE, NO_TIMESTAMPS = 50258, 50257, 50359, 50363
LANG = {"en": 50259, "id": 50275}
# Kepala perhatian yang mengikuti waktu ucapan (lapisan, kepala) untuk model base, dari openai-whisper.
HEADS = [(3, 1), (4, 2), (4, 3), (4, 7), (5, 1), (5, 2), (5, 4), (5, 6)]


class Model:
    def __init__(self, path: str):
        with open(path, "rb") as f:
            data = f.read()
        at = 0

        def ints(n: int):
            nonlocal at
            v = struct.unpack_from(f"<{n}i", data, at)
            at += 4 * n
            return v

        if ints(1)[0] != 0x67676D6C:
            raise ValueError("berkas model tidak dikenali")
        head = ints(11)
        self.heads, self.audio_layers, self.text_layers = head[3], head[4], head[8]
        n_mel, n_bins = ints(2)
        self.filters = np.frombuffer(data, np.float32, n_mel * n_bins, at).reshape(n_mel, n_bins)
        at += 4 * n_mel * n_bins
        self.rank: dict[bytes, int] = {}
        for i in range(ints(1)[0]):
            size = ints(1)[0]
            self.rank.setdefault(data[at : at + size], i)
            at += size
        self.t: dict[str, np.ndarray] = {}
        while at < len(data):
            nd, size, kind = ints(3)
            dims = ints(nd)[::-1]
            name = data[at : at + size].decode()
            at += size
            n = int(np.prod(dims))
            if kind == 0:
                x, used = np.frombuffer(data, np.float32, n, at), 4 * n
            elif kind == 1:
                x, used = np.frombuffer(data, np.float16, n, at).astype(np.float32), 2 * n
            elif kind == 7:  # q5_1: 32 angka per 24 byte
                raw = np.frombuffer(data, np.uint8, n // 32 * 24, at).reshape(-1, 24)
                d, m = (raw[:, k : k + 2].copy().view(np.float16).astype(np.float32) for k in (0, 2))
                high = np.unpackbits(raw[:, 4:8], axis=1, bitorder="little")
                low = np.concatenate([raw[:, 8:] & 15, raw[:, 8:] >> 4], axis=1)
                x, used = ((low | (high << 4)).astype(np.float32) * d + m).reshape(-1), raw.size
            else:
                raise ValueError(f"jenis angka {kind} tidak dikenali")
            self.t[name] = x.reshape(dims)
            at += used

    # ---------- teks ----------
    def tokens(self, text: str) -> list[int]:
        out = []
        for piece in re.findall(r"'s|'t|'re|'ve|'m|'ll|'d| ?[^\W\d_]+| ?\d+| ?(?:[^\s\w]|_)+|\s+", text):
            parts = [bytes([b]) for b in piece.encode("utf-8")]
            while len(parts) > 1:
                best, k = min((self.rank.get(parts[i] + parts[i + 1], 1 << 30), i) for i in range(len(parts) - 1))
                if best == 1 << 30:
                    break
                parts[k : k + 2] = [parts[k] + parts[k + 1]]
            out += [self.rank[p] for p in parts]
        return out

    # ---------- jaringan ----------
    def norm(self, x, name):
        y = x - x.mean(-1, keepdims=True)
        return y / np.sqrt((y * y).mean(-1, keepdims=True) + 1e-5) * self.t[name + ".weight"] + self.t[name + ".bias"]

    def linear(self, x, name, bias=True):
        y = x @ self.t[name + ".weight"].T
        return y + self.t[name + ".bias"] if bias else y

    def split(self, x):
        return x.reshape(len(x), self.heads, -1).transpose(1, 0, 2)

    def attention(self, x, src, name, causal=False):
        q, k, v = (self.split(self.linear(a, f"{name}.{w}", w != "key")) for a, w in ((x, "query"), (src, "key"), (src, "value")))
        score = q @ k.transpose(0, 2, 1) / np.float32(np.sqrt(q.shape[-1]))
        if causal:
            score += np.triu(np.full(score.shape[1:], -np.inf, np.float32), 1)
        out = softmax(score) @ v
        return self.linear(out.transpose(1, 0, 2).reshape(len(x), -1), f"{name}.out"), score

    def mlp(self, x, name):
        return self.linear(gelu(self.linear(x, f"{name}.mlp.0")), f"{name}.mlp.2")

    def mel(self, pcm: np.ndarray) -> np.ndarray:
        x = np.zeros(FRAMES * HOP, np.float32)
        x[: min(len(pcm), len(x))] = pcm[: len(x)]
        x = np.pad(x, N_FFT // 2, mode="reflect")
        window = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(N_FFT) / N_FFT)
        frames = np.lib.stride_tricks.sliding_window_view(x, N_FFT)[::HOP][:FRAMES] * window
        power = np.abs(np.fft.rfft(frames, axis=1)) ** 2
        log = np.log10(np.maximum(power @ self.filters.T, 1e-10))
        return ((np.maximum(log, log.max() - 8) + 4) / 4).astype(np.float32)

    def conv(self, x, name, stride):
        w = self.t[name + ".weight"]  # [keluar, masuk, 3]
        x = np.pad(x, ((1, 1), (0, 0)))
        seen = np.concatenate([x[k : len(x) - 2 + k : stride] for k in range(3)], axis=1)
        return seen @ w.transpose(0, 2, 1).reshape(len(w), -1).T + self.t[name + ".bias"].reshape(-1)

    def encode(self, pcm):
        x = gelu(self.conv(gelu(self.conv(self.mel(pcm), "encoder.conv1", 1)), "encoder.conv2", 2)) + self.t["encoder.positional_embedding"]
        for i in range(self.audio_layers):
            b = f"encoder.blocks.{i}"
            y = self.norm(x, b + ".attn_ln")
            x = x + self.attention(y, y, b + ".attn")[0]
            x = x + self.mlp(self.norm(x, b + ".mlp_ln"), b)
        return self.norm(x, "encoder.ln_post")

    def watch(self, audio, tokens):
        """Skor perhatian ke tiap 20 ms audio untuk tiap token, dari kepala yang mengikuti waktu."""
        x = self.t["decoder.token_embedding.weight"][tokens] + self.t["decoder.positional_embedding"][: len(tokens)]
        seen = []
        for i in range(self.text_layers):
            b = f"decoder.blocks.{i}"
            y = self.norm(x, b + ".attn_ln")
            x = x + self.attention(y, y, b + ".attn", True)[0]
            out, score = self.attention(self.norm(x, b + ".cross_attn_ln"), audio, b + ".cross_attn")
            seen += [score[h] for layer, h in HEADS if layer == i]
            x = x + out
            x = x + self.mlp(self.norm(x, b + ".mlp_ln"), b)
        return np.stack(seen)


def softmax(x):
    e = np.exp(x - x.max(-1, keepdims=True))
    return e / e.sum(-1, keepdims=True)


def gelu(x):
    return 0.5 * x * (1 + np.tanh(np.float32(np.sqrt(2 / np.pi)) * (x + np.float32(0.044715) * x * x * x)))


def path(score: np.ndarray) -> np.ndarray:
    """Jalur termurah yang tidak pernah mundur; hasilnya frame pertama tiap token."""
    n, m = score.shape
    cost, step = np.full((n + 1, m + 1), np.inf), np.zeros((n + 1, m + 1), np.int8)
    cost[0, 0] = 0
    for j in range(1, m + 1):
        diag, stay = cost[:-1, j - 1], cost[1:, j - 1]
        col = np.minimum(diag, stay)
        step[1:, j] = np.where(diag < stay, 0, 2)
        # Beberapa token boleh jatuh di frame yang sama (langkah 1), jadi kolomnya dihitung berurutan.
        add, prev = -score[:, j - 1], np.inf
        for i in range(n):
            v = col[i]
            if prev < v:
                v = prev
                step[i + 1, j] = 1
            prev = v + add[i]
            cost[i + 1, j] = prev
    i, j, first = n, m, np.zeros(n, int)
    while i > 0 and j > 0:
        first[i - 1] = j - 1
        s = step[i, j]
        if s == 0:
            i, j = i - 1, j - 1
        elif s == 1:
            i -= 1
        else:
            j -= 1
    return first


def align(model: Model, pcm: np.ndarray, lang: str, words: list[str]) -> list[float]:
    texts = [model.tokens(" " + w) for w in words]
    size = [len(t) for t in texts]
    start = [SOT, LANG.get(lang, LANG["id"]), TRANSCRIBE]
    tokens = [*start, NO_TIMESTAMPS, *(t for w in texts for t in w), EOT][:448]
    frames = max(1, min(FRAMES // 2, int(np.ceil(len(pcm) / HOP / 2))))
    w = softmax(model.watch(model.encode(pcm), tokens)[:, :, :frames])
    pad = np.pad(w, ((0, 0), (0, 0), (3, 3)), mode="edge")
    w = np.median(np.lib.stride_tricks.sliding_window_view(pad, 7, axis=2), axis=-1)
    w = (w - w.mean(1, keepdims=True)) / (w.std(1, keepdims=True) + 1e-9)
    first = path(w.mean(0)[len(start) : -1]) * (2 * HOP / RATE)
    edges = np.minimum(np.concatenate([[0], np.cumsum(size)]), len(first) - 1)
    return [round(float(first[a]), 3) for a in edges[:-1]]


def main() -> None:
    model = Model(sys.argv[1])
    parts = json.loads(sys.stdin.buffer.readline())
    for i, p in enumerate(parts):
        pcm = np.frombuffer(sys.stdin.buffer.read(p["samples"] * 4), np.float32)
        print(json.dumps({"i": i, "words": align(model, pcm, p["lang"], p["words"])}), flush=True)


main()
