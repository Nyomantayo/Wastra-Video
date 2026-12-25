"""Pekerja penglihatan: satu JSON per baris di stdin, balasan satu JSON per baris di stdout.

Dijalankan oleh server/lib/vision/worker.ts dengan: .venv/Scripts/python.exe -X utf8 scripts/vision_worker.py
Permintaan: {"id": 1, "do": "track" | "detect" | "faces" | "scan", "media": {"proxy", "motion", "fps", "frames", "is360"}, ...}
Balasan   : {"id": 1, "progress": 0.4, "message": "..."} berkali-kali, lalu {"id": 1, "ok": true, "result": {...}}
            atau {"id": 1, "ok": false, "error": "...", "user": true bila pesannya untuk pengguna}
Selesai sendiri saat stdin ditutup.
"""

import json
import math
import os
import sys
import time
import traceback

# Pustaka lain bisa menulis ke stdout; amankan jalur protokol lalu alihkan stdout ke stderr.
_reply = os.fdopen(os.dup(1), "wb", buffering=0)
os.dup2(2, 1)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402

import vision_scan  # noqa: E402
from vision_core import Motion, Video, direction, upright  # noqa: E402
from vision_track import Flat, Sphere, Tracker, prefetch, smooth, write  # noqa: E402


class Problem(Exception):
    """Galat yang pesannya ditujukan untuk pengguna."""


def send(obj):
    _reply.write((json.dumps(obj) + "\n").encode("ascii"))


class Source:
    def __init__(self, m):
        self.fps, self.is360 = float(m["fps"]), bool(m["is360"])
        self.video = Video(m["proxy"], int(m["frames"]))
        self.motion = Motion(m.get("motion"), self.fps)
        self.count = self.video.count

    def index(self, t):
        return max(0, min(self.count - 1, int(round(t * self.fps))))


def track(req, report):
    src = Source(req["media"])
    fps, video, motion, stab = src.fps, src.video, src.motion, req.get("stabilization", "lock")
    i0, a, b = src.index(req["t"]), src.index(req.get("from") or 0), src.index(req["to"] if req.get("to") is not None else 1e9)
    a, b = min(a, i0), max(b, i0)
    step = max(1, int(round(fps / 15)))
    space = Sphere() if src.is360 else Flat(video.w, video.h)
    if src.is360:
        pose = upright(motion.mode(i0, stab) @ direction(req["yaw"], req["pitch"]))
    else:
        pose = (video.w * (0.5 + req["yaw"] / 100), video.h * (0.5 - req["pitch"] / 100))
    tr = Tracker(space)
    first = video.read(i0)
    if first is None:
        raise Problem("Gambar pada waktu itu tidak bisa dibaca. Geser sedikit lalu coba lagi.")
    tr.start(space.shot(first, motion.rot(i0)), pose, max(space.min_size, min(space.max_size, space.units(req["size"]))), req.get("snap", True))
    ahead, back = list(range(i0, b + 1, step)), list(range(i0, a - 1, -step))
    total, done = len(ahead) + len(back), 0

    def tick(_i):
        nonlocal done
        done += 1
        report(done / total, "Mengikuti objek")

    got = {}
    for frames in (ahead, back):
        if len(frames) > 1 or not got:
            got.update(tr.run(prefetch(video.walk(frames)), motion.rot, step / fps, tick))
    return finish(req, src, space, got, i0, step, stab)


def finish(req, src, space, got, i0, step, stab):
    """Haluskan, isi celah, lalu tulis sebagai keyframe dalam kerangka stabilisasi yang diminta."""
    fps, idx = src.fps, np.array(sorted(got))
    score = np.array([got[i][0] for i in idx])
    known = np.flatnonzero(score > 0)
    if len(known) < 3:
        raise Problem("Objek ini tidak bisa diikuti. Coba klik tepat di tengah objek, atau pilih waktu saat objeknya lebih jelas.")
    pos = np.array([got[i][1][:, 2] if src.is360 else got[i][1] for i in idx], dtype=float)
    size = np.log(np.array([[got[i][2], got[i][3]] for i in idx], dtype=float))
    # Bagian hilang di tengah: hubungkan posisi sebelum dan sesudahnya. Di ujung: tidak dikarang.
    lo, hi = known[0], known[-1]
    x = np.arange(len(idx))
    for arr in (pos, size):
        for c in range(arr.shape[1]):
            arr[:, c] = np.interp(x, known, arr[known, c])
    gaps, k = [], lo
    while k <= hi:
        if score[k] == 0:
            e = k
            while score[e] == 0:
                e += 1
            gaps.append((idx[k - 1] / fps, idx[e] / fps))
            k = e
        k += 1
    if lo > 0:
        gaps.append((idx[0] / fps, idx[lo] / fps))
    if hi < len(idx) - 1:
        gaps.append((idx[hi] / fps, idx[-1] / fps))
    gaps = sorted((g for g in gaps if g[1] - g[0] > 0.25), key=lambda g: g[0])
    idx, pos, size, score = idx[lo:hi + 1], pos[lo:hi + 1], size[lo:hi + 1], score[lo:hi + 1]
    hz = fps / step
    weight = np.where(score > 0, score ** 2, 0.05)
    fine, size, wide = smooth(pos, weight, 0.09 * hz), smooth(size, weight, 0.3 * hz), smooth(pos, weight, 0.4 * hz)

    # Tanpa stabilisasi, arah objek ikut bergoyang bersama kamera, jadi butuh titik di tiap frame.
    grid = np.arange(idx[0], idx[-1] + 1) if src.is360 and stab == "off" else idx
    grid = grid[::max(1, math.ceil(len(grid) / 5000))]
    keys = write(src, space, idx, fine, size, score, grid, stab, i0, req["yaw"])
    every = max(1, int(round(0.25 * fps)))
    cam = np.unique(np.concatenate([np.arange(idx[0], idx[-1], every), [idx[-1]]]))
    camera = [{"t": q["t"], "yaw": q["yaw"], "pitch": q["pitch"]} for q in write(src, space, idx, wide, size, score, cam, stab, i0, req["yaw"])]
    worst = max(gaps, key=lambda g: g[1] - g[0], default=None)
    return {
        "keys": keys, "camera": camera,
        "lost": [round(v, 3) for v in worst] if worst else None,
        "lostRanges": [[round(v, 3) for v in g] for g in gaps],
    }


def detect(req, report):
    src = Source(req["media"])
    i, stab = src.index(req["t"]), req.get("stabilization", "lock")
    img = src.video.read(i)
    if img is None:
        raise Problem("Gambar pada waktu itu tidak bisa dibaca.")
    found = vision_scan.everything(src, i, img, req.get("kinds") or ["face", "person"])
    return {"items": [vision_scan.item(src, i, f, stab) for f in found]}


HANDLERS = {"track": track, "detect": detect, "faces": vision_scan.faces, "scan": vision_scan.scan}


def main():
    send({"ready": True})
    vision_scan.Source, vision_scan.Problem = Source, Problem
    for line in sys.stdin.buffer:
        if not line.strip():
            continue
        req, last = {}, [0.0]

        def report(p, message=""):
            now = time.monotonic()
            if now - last[0] > 0.2:
                last[0] = now
                send({"id": req["id"], "progress": round(float(p), 4), "message": message})

        try:
            req = json.loads(line)
            t0 = time.monotonic()
            result = HANDLERS[req["do"]](req, report)
            send({"id": req["id"], "ok": True, "seconds": round(time.monotonic() - t0, 2), "result": result})
        except Problem as e:
            send({"id": req.get("id"), "ok": False, "user": True, "error": str(e)})
        except Exception as e:  # satu permintaan gagal tidak boleh mematikan proses
            traceback.print_exc()
            send({"id": req.get("id"), "ok": False, "error": f"{type(e).__name__}: {e}"})


if __name__ == "__main__":
    main()
