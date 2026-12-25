"""Deteksi di seluruh bola pandang: wajah, orang, dan ringkasan isi rekaman untuk edit otomatis."""

import math
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

from vision_track import Flat, Sphere, prefetch, write
from vision_core import GROUP, Shot, Yolox, Yunet, angles, direction, net, plane_size, plane_to_dir, size_deg, upright

Source = Problem = None  # diisi vision_worker

# (yaw, pitch) pandangan 100 derajat yang saling tumpang tindih. Kutub bawah penting: pemegang kamera ada di sana.
LEVEL = [(y, 0) for y in range(0, 360, 72)]
DOWN = [(y, -58) for y in range(36, 396, 90)]
FOV = 100


def views(src, i, img, dirs):
    """Pandangan 640x640 beserta fungsi pengubah kotak -1..1 menjadi (arah, lebar, tinggi) di dunia terkunci."""
    if not src.is360:
        shot, w, h = Shot(img), src.video.w, src.video.h
        big = max(w, h) / 2
        # Seluruh gambar, lalu empat potongan yang diperbesar supaya wajah kecil ikut terlihat.
        for cx, cy, half in [(w / 2, h / 2, big)] + [(w * x, h * y, big * 0.6) for x in (0.3, 0.7) for y in (0.3, 0.7)]:
            yield shot.view((cx, cy), half, 640), lambda b, cx=cx, cy=cy, half=half: ((cx + b[0] * half, cy + b[1] * half), b[2] * half, b[3] * half)
        return
    shot = Shot(img, src.motion.rot(i))
    half = plane_size(FOV) / 2
    for yaw, pitch in dirs:
        basis = upright(direction(yaw, pitch))

        def place(b, basis=basis):
            x, y = b[0] * half, b[1] * half
            k = 1 + (x * x + y * y) / 4  # skala stereografik mengecil ke arah tepi
            return basis @ plane_to_dir(x, y), b[2] * half / k, b[3] * half / k

        yield shot.view(basis, half, 640), place


def merge(src, found, near=0.6):
    """Gabungkan temuan yang sama dari pandangan yang tumpang tindih; yang paling yakin dan utuh menang."""
    found.sort(key=lambda f: -(f["score"] - f["edge"]))
    keep = []
    for f in found:
        for k in keep:
            if k["kind"] != f["kind"]:
                continue
            if src.is360:
                d = math.acos(max(-1.0, min(1.0, float(k["at"] @ f["at"]))))
            else:
                d = math.hypot(k["at"][0] - f["at"][0], k["at"][1] - f["at"][1])
            if d < near * max(math.sqrt(k["w"] * k["h"]), math.sqrt(f["w"] * f["h"])):
                break
        else:
            keep.append(f)
    return keep


_pool = ThreadPoolExecutor(6)


def everything(src, i, img, kinds, dirs=None, face_conf=0.6, body_conf=0.4, classes=(0,)):
    def look(vp):
        view, place = vp
        boxes = []
        if "face" in kinds:
            boxes += [("face", s, b) for s, *b in net(Yunet).detect(view, face_conf)]
        if "person" in kinds:
            boxes += [(GROUP[c], s, b) for c, s, *b in net(Yolox).detect(view, body_conf, classes)]
        out = []
        for kind, s, b in boxes:
            at, w, h = place(b)
            # Kotak yang terpotong tepi pandangan kurang dipercaya; pandangan sebelah biasanya melihatnya utuh.
            cut = max(abs(b[0]) + b[2] / 2, abs(b[1]) + b[3] / 2) > 0.985
            out.append({"kind": kind, "score": s, "edge": 0.3 if cut and src.is360 else 0.0, "at": at, "w": w, "h": h})
        return out

    net(Yunet), net(Yolox) if "person" in kinds else None
    return merge(src, [f for part in _pool.map(look, list(views(src, i, img, dirs or LEVEL + DOWN))) for f in part])


def item(src, i, f, stab):
    if src.is360:
        yaw, pitch = angles(src.motion.mode(i, stab).T @ src.motion.shown(i, stab, f["at"]))
        size = size_deg(f["w"])
    else:
        yaw, pitch = (f["at"][0] / src.video.w - 0.5) * 100, (0.5 - f["at"][1] / src.video.h) * 100
        size = f["w"] / src.video.w * 100
    return {"kind": f["kind"], "yaw": round(yaw, 2), "pitch": round(pitch, 2), "size": round(size, 2), "score": round(f["score"], 3)}


def gap(src, a, b):
    """Jarak dua pusat: derajat pada 360, piksel pada video biasa."""
    if src.is360:
        return math.degrees(math.acos(max(-1.0, min(1.0, float(np.dot(a, b))))))
    return math.hypot(a[0] - b[0], a[1] - b[1])


def width(src, f):
    side = max(f["w"], f["h"])
    return size_deg(side) if src.is360 else side


STRONG = 0.72  # di atas ini hampir selalu wajah sungguhan


def link(src, samples):
    """Sambungkan temuan antar waktu menjadi jalur per wajah. samples = [(t, [temuan])]."""
    speed = 30.0 if src.is360 else 0.35 * src.video.w  # gerak paling cepat yang masih dianggap wajah yang sama, per detik
    tracks = []
    for t, found in samples:
        pairs = []
        for k, tr in enumerate(tracks):
            lt, last = tr[-1]
            if t - lt > 1.6:
                continue
            size = width(src, last)
            for j, f in enumerate(found):
                d, ratio = gap(src, last["at"], f["at"]), width(src, f) / size
                # Temuan lemah hanya dipakai untuk menyambung jalur yang sudah ada, tepat di dekatnya.
                reach = size + speed * (t - lt) if f["score"] >= STRONG else 0.6 * size
                if d < reach and 0.5 < ratio < 2:
                    pairs.append((d / size + abs(math.log(ratio)) + 0.5 * (t - lt), k, j))
        used_t, used_f = set(), set()
        for _, k, j in sorted(pairs):
            if k not in used_t and j not in used_f:
                tracks[k].append((t, found[j]))
                used_t.add(k)
                used_f.add(j)
        tracks += [[(t, f)] for j, f in enumerate(found) if j not in used_f and f["score"] >= STRONG]
    # Wajah yang sempat menoleh atau tertutup: sambung bila muncul lagi tidak jauh dari tempat hilangnya.
    tracks = sorted((tr for tr in tracks if len(tr) >= 2), key=lambda tr: tr[0][0])
    joined = []
    for tr in tracks:
        best = None
        for old in joined:
            wait = tr[0][0] - old[-1][0]
            if 0 < wait < 4:
                size = max(width(src, old[-1][1]), width(src, tr[0][1]))
                d, ratio = gap(src, old[-1][1]["at"], tr[0][1]["at"]), width(src, old[-1][1]) / width(src, tr[0][1])
                if d < size + 0.5 * speed * wait and 0.55 < ratio < 1.8 and (best is None or d < best[0]):
                    best = (d, old)
        if best:
            best[1].extend(tr)
        else:
            joined.append(tr)
    return [tr for tr in joined if sum(f["score"] >= STRONG for _, f in tr) >= max(3, 0.25 * len(tr))]


def has_body(src, track):
    """Wajah besar tanpa tubuh di sekitarnya biasanya cuma pola pada benda. Dicek di tiga saat terjelas."""
    best = sorted(track, key=lambda x: -x[1]["score"])[:3]
    if best[0][1]["score"] >= 0.88 or np.median([width(src, f) for _, f in track]) < (7 if src.is360 else 0.05 * src.video.w):
        return True
    for t, f in best:
        i = src.index(t)
        img = src.video.read(i)
        if img is None:
            return True
        if src.is360:
            half = min(plane_size(110) / 2, 3 * max(f["w"], f["h"]))
            basis = upright(f["at"])
            view = Shot(img, src.motion.rot(i)).view(basis, half, 640)
        else:
            view = Shot(img).view(f["at"], 3 * max(f["w"], f["h"]), 640)
        if any(abs(x) < w * 0.55 and abs(y) < h * 0.55 and max(w, h) > 0.25 for _, _, x, y, w, h in net(Yolox).detect(view, 0.4, (0,))):
            return True
    return False


MARGIN, HOLD = 1.4, 0.5


def pieces(src, track, a, b):
    """Satu jalur -> satu bagian: waktu, ukuran halus."""
    t = np.array([x[0] for x in track])
    size = np.array([width(src, x[1]) for x in track])
    if len(size) >= 3:
        mid = np.pad(size, 1, mode="edge")
        size = np.median(np.stack([mid[:-2], mid[1:-1], mid[2:]]), 0)
    return {"t": t, "size": size, "track": track, "from": max(a, t[0] - HOLD), "to": min(b, t[-1] + HOLD)}


def split(seg):
    """Ukuran sensor tetap per sensor, jadi wajah yang mendekat dipecah menurut waktu. Kembalikan pecahan terbaik atau None."""
    t, size, best = seg["t"], seg["size"], None
    waste = lambda k0, k1: (t[k1 - 1] - t[k0]) * size[k0:k1].max() - float(np.trapezoid(size[k0:k1], t[k0:k1]))  # noqa: E731
    for k in range(1, len(t)):
        if t[k] - t[0] < 0.8 or t[-1] - t[k] < 0.8:
            continue
        gain = waste(0, len(t)) - waste(0, k) - waste(k, len(t))
        if best is None or gain > best[0]:
            best = (gain, k)
    if not best or best[0] < 1.0 * size.mean():
        return None
    k = best[1]
    left = {**seg, "t": t[:k + 1], "size": size[:k + 1], "to": float(t[k]) + 0.07}
    right = {**seg, "t": t[k:], "size": size[k:], "from": float(t[k]) - 0.07}
    return best[0], left, right


def faces(req, report):
    src, stab, limit = Source(req["media"]), req["stabilization"], int(req["limit"])
    a, b = float(req["from"]), float(req["to"])
    every = 0.2 if b - a <= 240 else 0.3
    frames = sorted({src.index(a + k * every) for k in range(int((b - a) / every) + 1)} | {src.index(b)})
    samples = []
    for n, (i, img) in enumerate(prefetch(src.video.walk(frames))):
        samples.append((i / src.fps, everything(src, i, img, ["face"], face_conf=0.48)))
        report(0.97 * (n + 1) / len(frames), "Mencari wajah")
    tracks = [tr for tr in link(src, samples) if has_body(src, tr)]
    segs = [pieces(src, tr, a, b) for tr in tracks]
    worth = lambda s: float(s["size"].mean()) * (s["to"] - s["from"])  # noqa: E731
    segs = sorted(segs, key=worth, reverse=True)[:limit]
    while len(segs) < limit:
        options = [(o[0], k, o) for k, s in enumerate(segs) if (o := split(s))]
        if not options:
            break
        _, k, o = max(options, key=lambda x: x[0])
        segs[k:k + 1] = [o[1], o[2]]
    space = Sphere() if src.is360 else Flat(src.video.w, src.video.h)
    out = []
    for s in sorted(segs, key=lambda s: s["from"]):
        idx = np.array([src.index(t) for t, _ in s["track"]])
        pos = np.array([f["at"] for _, f in s["track"]], dtype=float)
        lo, hi = src.index(s["from"]), src.index(s["to"])
        step = max(1, int(round(src.fps * (0.034 if stab == "off" else 0.1))))
        grid = np.unique(np.append(np.arange(lo, hi + 1, step), hi))
        grid = grid[::max(1, math.ceil(len(grid) / 5000))]
        one = np.zeros((len(idx), 1))
        keys = write(src, space, idx, pos, one, np.ones(len(idx)), grid, stab, int(idx[0]), 0.0)
        size = float(s["size"].max()) * MARGIN
        size = min(120.0, size) if src.is360 else min(100.0, size / src.video.w * 100)
        whole = s["from"] <= a + 0.05 and s["to"] >= b - 0.05
        out.append({"size": round(max(0.5, size), 1), "from": None if whole else round(s["from"], 3), "to": None if whole else round(s["to"], 3), "keys": [{"t": k["t"], "yaw": k["yaw"], "pitch": k["pitch"]} for k in keys]})
    return {"tracks": out, "found": len(tracks)}


# ---------- ringkasan rekaman untuk edit otomatis ----------
SMALL = (256, 128)


def calm(src, i, img):
    """Panorama kecil abu-abu yang sudah distabilkan, jadi yang berbeda antar frame hanya yang benar-benar bergerak."""
    if not src.is360:
        return cv2.cvtColor(cv2.resize(img, SMALL, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(np.float32)
    w, h = SMALL
    lon, lat = np.meshgrid((np.arange(w) + 0.5) / w * 2 * np.pi - np.pi, (np.arange(h) + 0.5) / h * np.pi - np.pi / 2)
    d = np.stack([np.cos(lat) * np.sin(lon), np.sin(lat), np.cos(lat) * np.cos(lon)], -1) @ src.motion.rot(i).T
    small = cv2.cvtColor(cv2.resize(img, (w * 2, h * 2), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    mx = ((np.arctan2(d[..., 0], d[..., 2]) / (2 * np.pi) + 0.5) * w * 2 - 0.5).astype(np.float32)
    my = ((np.arcsin(np.clip(d[..., 1], -1, 1)) / np.pi + 0.5) * h * 2 - 0.5).astype(np.float32)
    return cv2.remap(small, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP).astype(np.float32)


def scan(req, report):
    """Ringkasan tiap `step` detik: ketajaman, terang, gerakan, goyangan, objek, dan arah yang paling banyak detailnya."""
    src, step = Source(req["media"]), float(req["step"])
    count = max(1, int((src.count - 4) / src.fps / step))
    frames = [src.index((k + 0.5) * step) for k in range(count)]
    dirs = [(y, -10) for y in range(0, 360, 72)] + [(y, -62) for y in (36, 156, 276)]
    out = []
    for n, i in enumerate(frames):
        img, after = src.video.read(i), src.video.read(min(src.count - 1, i + 3))
        if img is None:
            continue
        flat = calm(src, i, img)
        moved = np.abs(calm(src, min(src.count - 1, i + 3), after) - flat) if after is not None else np.zeros_like(flat)
        band = slice(38, 84) if src.is360 else slice(0, 128)
        gray = cv2.cvtColor(img[img.shape[0] // 4:img.shape[0] * 3 // 4], cv2.COLOR_BGR2GRAY)
        shake = 0.0
        if src.motion.data is not None:
            a, b = src.motion.rot(i - 2), src.motion.rot(i + 2)
            shake = math.degrees(math.acos(max(-1.0, min(1.0, (float(np.trace(a.T @ b)) - 1) / 2)))) * src.fps / 4
        found = everything(src, i, img, ("face", "person"), dirs, 0.75, 0.5, tuple(GROUP))
        energy = np.abs(np.diff(flat[band], axis=1)).mean(0)
        sectors = [float(energy[k * 16:(k + 1) * 16].mean() + 1.5 * moved[band][:, k * 16:(k + 1) * 16].mean()) for k in range(16)] if src.is360 else []
        out.append({
            "t": round(i / src.fps, 3), "sharp": round(float(cv2.Laplacian(gray, cv2.CV_32F).var()), 2), "light": round(float(gray.mean()) / 255, 3),
            "move": round(float(moved[band].mean()), 2), "shake": round(shake, 1), "sectors": [round(v, 2) for v in sectors],
            "subjects": [{**item(src, i, f, "lock"), "tall": round(size_deg(f["h"]) if src.is360 else f["h"] / src.video.h * 100, 1)} for f in found],
        })
        report((n + 1) / len(frames), "Menonton rekaman")
    return {"samples": out}
