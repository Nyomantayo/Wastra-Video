"""Pelacakan objek: VitTrack di pandangan yang selalu dipusatkan ulang pada objek, dibantu detektor YOLOX.

- 360: bekerja di dunia yang sudah distabilkan, jadi goyangan kamera tidak dianggap gerakan objek, dan tepi panorama tidak ada.
- Contoh awal (dari klik pengguna) selalu dipakai sebagai patokan; contoh terbaru hanya dipakai bila sudah dipastikan objek yang sama.
- Objek hilang: berhenti mengikuti, lalu dicari lagi di area yang makin lebar. Tidak pindah diam-diam ke objek lain.
"""

import math
import queue
import threading

import cv2
import numpy as np

from vision_core import DEG, GROUP, Reid, Shot, Vit, Yolox, Yunet, net, angles, dir_to_plane, plane_size, plane_to_dir, rot_z, size_deg, upright

GOOD, WEAK = 0.5, 0.35


# ---------- ruang gerak ----------
class Sphere:
    """Posisi = matriks pandangan 3x3 (dunia terkunci); ukuran dalam satuan bidang."""

    max_size, min_size = 2.6, 0.012

    def move(self, basis, x, y):
        v = basis @ plane_to_dir(float(x), float(y))
        return self.aim(basis, v / np.linalg.norm(v))

    def aim(self, basis, v):
        """Putar pandangan ke v tanpa berputar mendadak di dekat kutub, lalu tegakkan perlahan."""
        a, c = np.cross(basis[:, 2], v), float(basis[:, 2] @ v)
        if c < -0.999:
            return upright(v)
        K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
        moved = (np.eye(3) + K + K @ K / (1 + c)) @ basis
        m = upright(v).T @ moved
        roll = math.atan2(m[1, 0], m[0, 0])
        limit = (8 + 60 * math.hypot(v[0], v[2])) * DEG
        return moved @ rot_z(-max(-limit, min(limit, roll)))

    def offset(self, basis, other):
        return dir_to_plane(basis.T @ other[:, 2])

    def shot(self, img, rot):
        return Shot(img, rot)

    def deg(self, w):
        return size_deg(w)

    def units(self, deg):
        return plane_size(deg)


class Flat:
    """Video biasa: posisi = (x, y) piksel; ukuran piksel."""

    def __init__(self, w, h):
        self.w, self.h = w, h
        self.max_size, self.min_size = 1.2 * max(w, h), 8

    def move(self, p, x, y):
        return (min(self.w, max(0.0, p[0] + x)), min(self.h, max(0.0, p[1] + y)))

    def offset(self, p, other):
        return other[0] - p[0], other[1] - p[1]

    def shot(self, img, rot):
        return Shot(img)

    def deg(self, w):
        return w / self.w * 100

    def units(self, pct):
        return pct * self.w / 100


def iou(a, b):
    """Kotak (x, y, w, h) dengan x, y = pusat."""
    iw = min(a[0] + a[2] / 2, b[0] + b[2] / 2) - max(a[0] - a[2] / 2, b[0] - b[2] / 2)
    ih = min(a[1] + a[3] / 2, b[1] + b[3] / 2) - max(a[1] - a[3] / 2, b[1] - b[3] / 2)
    inter = max(0.0, iw) * max(0.0, ih)
    return inter / max(1e-9, a[2] * a[3] + b[2] * b[3] - inter)


def color_print(crop128):
    """Sidik warna bagian tengah objek; crop = dua kali ukuran objek."""
    hsv = cv2.cvtColor(crop128[42:86, 42:86], cv2.COLOR_BGR2HSV)
    h = cv2.calcHist([hsv], [0, 1, 2], None, [12, 4, 4], [0, 180, 0, 256, 0, 256])
    return cv2.GaussianBlur(np.sqrt(h / max(1.0, float(h.sum()))).reshape(12, 16), (3, 3), 0)


def alike(a, b):
    return float((a * b).sum() / math.sqrt(max(1e-9, float((a * a).sum() * (b * b).sum()))))


def prefetch(gen, depth=4):
    """Baca video di thread lain supaya dekode dan pelacakan berjalan bersamaan."""
    q, stop = queue.Queue(depth), threading.Event()

    def work():
        try:
            for x in gen:
                while not stop.is_set():
                    try:
                        q.put(x, timeout=0.2)
                        break
                    except queue.Full:
                        pass
                if stop.is_set():
                    return
            q.put(None)
        except Exception as e:  # diteruskan ke pemakai
            q.put(e)

    threading.Thread(target=work, daemon=True).start()
    try:
        while (x := q.get()) is not None:
            if isinstance(x, Exception):
                raise x
            yield x
    finally:
        stop.set()


class Look:
    """Penampilan objek yang dilacak. Orang dibandingkan dengan jaringan khusus, yang lain dengan warna."""

    def __init__(self, person):
        self.reid = net(Reid) if person else None
        self.same, self.other = (0.42, 0.27) if person else (0.72, 0.6)
        self.known = []

    def of(self, shot, pose, w, h):
        if self.reid:
            return self.reid.look(shot.view(pose, w / 2, 128, max(32, min(512, int(round(128 * h / w))))))
        return color_print(shot.view(pose, math.sqrt(w * h), 128))

    def score(self, mark):
        return max(float((mark * k).sum()) if self.reid else alike(mark, k) for k in self.known)

    def add(self, mark):
        self.known.append(mark)
        if len(self.known) > 8:
            self.known.pop(2)


class Tracker:
    def __init__(self, space, use_detector=True):
        self.space, self.vit, self.use_detector = space, net(Vit), use_detector
        self.group = None

    # ----- alat -----
    def detections(self, shot, pose, half, conf=0.3, group=None):
        """Objek segolongan di pandangan ini: (golongan, skor, x, y, w, h) satuan ruang."""
        view = shot.view(pose, half, 640)
        if group == "face":
            found = [("face", *f) for f in net(Yunet).detect(view, max(conf, 0.5))]
        else:
            found = [(GROUP[c], *f) for c, *f in net(Yolox).detect(view, conf, [c for c, g in GROUP.items() if group in (None, g)])]
        return [(g, sc, x * half, y * half, w * half, h * half) for g, sc, x, y, w, h in found]

    def det_half(self, s):
        """Setengah lebar pandangan untuk detektor: objek mengisi sekitar seperempat gambar."""
        return max(2.0 * s, self.space.units(16 if self.group == "face" else 28) / 2)

    def template(self, shot, pose, w, h):
        return self.vit.template(shot.view(pose, math.sqrt(w * h), 128))

    # ----- mulai -----
    def start(self, shot, pose, size, snap=True):
        """Tentukan kotak awal. Bila klik mengenai wajah/orang/kendaraan yang ukurannya mirip, kotaknya dirapikan ke objek itu."""
        w = h = size
        self.group = None
        if self.use_detector and snap:
            best = None
            for half in (self.det_half(size), 2 * self.det_half(size)):
                half = min(half, self.space.max_size * 1.5)
                for g, sc, x, y, dw, dh in self.detections(shot, pose, half, 0.35, "face") + self.detections(shot, pose, half, 0.35):
                    ratio = max(dw, 0.6 * dh) / size
                    if abs(x) > dw * 0.53 or abs(y) > dh * 0.53 or not 0.45 < ratio < 2.6:
                        continue
                    rank = sc - 0.35 * abs(math.log(ratio)) - 0.3 * math.hypot(x / dw, y / dh)
                    if best is None or rank > best[0]:
                        best = (rank, g, x, y, dw, dh)
                if best:
                    break
            if best:
                _, self.group, x, y, w, h = best
                pose = self.space.move(pose, x, y)
        self.begin = (pose, w, h)
        look = Look(self.group == "person")
        self.first = (self.template(shot, pose, w, h), look.of(shot, pose, w, h))

    # ----- jalan -----
    def run(self, frames, rot, dt, on_step=None):
        """Lacak sepanjang frames (generator (i, gambar)). Hasil: {i: (skor, pose, w, h)}; skor 0 = hilang."""
        sp = self.space
        pose, w, h = self.begin
        bank, look = [self.first[0]], Look(self.group == "person")  # contoh yang pasti benar: [awal, ..., terbaru]
        look.add(self.first[1])
        out, vel = {}, (0.0, 0.0)
        unsure = gone = 0.0  # detik sejak terakhir yakin / sejak hilang
        since_det = since_new = 9.0
        pending, safe = [], (pose, w, h)  # frame sejak identitas terakhir dipastikan, dan keadaan saat itu
        often = 0.2 if self.group == "face" else 0.6
        for i, img in frames:
            shot = sp.shot(img, rot(i))
            s = math.sqrt(w * h)
            since_det += dt
            since_new += dt
            if on_step:
                on_step(i)
            if gone:
                gone += dt
                out[i] = (0.0, pose, w, h)
                if since_det >= (0.13 if gone < 1.5 else 0.3):
                    since_det = 0.0
                    found = self.find(shot, pose, w, h, bank, look, gone)
                    if found:
                        out[i] = found
                        _, pose, w, h = found
                        vel, unsure, gone, pending, safe = (0.0, 0.0), 0.0, 0.0, [], (pose, w, h)
                        bank = [bank[0], self.template(shot, pose, w, h)]
                continue

            aim = sp.move(pose, *vel) if math.hypot(*vel) > 0.12 * s else pose
            area = shot.view(aim, 2 * s, 256)
            tries = [self.vit.search(b, area) for b in bank]
            r = tries[0]
            if len(tries) > 1 and tries[1][0] > r[0] + 0.05:
                r = (tries[1][0] * 0.95, *tries[1][1:])
            sc, x, y, nw, nh = r[0], r[1] * 2 * s, r[2] * 2 * s, r[3] * 2 * s, r[4] * 2 * s

            det, wrong, mark = None, False, None
            if self.group and since_det >= (often * (2 if sc > 0.75 else 1) if sc >= GOOD else 0.1):
                since_det = 0.0
                near = self.detections(shot, aim, self.det_half(s), 0.25, self.group)
                over = max(near, key=lambda d: iou((x, y, w, h), d[2:]), default=None)
                if over and iou((x, y, w, h), over[2:]) > 0.3:
                    mark = look.of(shot, sp.move(aim, over[2], over[3]), over[4], over[5])
                    match = look.score(mark)
                    # Terpotong/tertutup sebagian menurunkan kemiripan, jadi baru ditolak bila jelas berbeda.
                    wrong = match < look.other and (sc < 0.75 or match < 0.7 * look.other)
                    det = None if wrong else over
                if det is None and (wrong or sc < GOOD):
                    det = self.nearest(shot, aim, w, h, [d for d in near if d is not over or not wrong], look, unsure + dt)
                    if det:  # pelacak ragu, tetapi objek yang sama terlihat tepat di dekatnya
                        x, y, wrong, mark = det[2], det[3], False, None
            if wrong:
                # Yang diikuti ternyata objek lain: batalkan sejak terakhir dipastikan, lalu cari lagi dari sana.
                for j in pending:
                    out[j] = (0.0, *safe)
                pose, w, h = safe
                gone, vel = dt * (len(pending) + 1), (0.0, 0.0)
                out[i] = (0.0, *safe)
                continue

            if sc >= GOOD or det:
                unsure = 0.0
            else:
                # Ragu: boleh diikuti sebentar selama warnanya masih cocok, setelah itu dinyatakan hilang.
                unsure += dt
                if sc < WEAK or unsure > (0.6 if self.group else 0.9) or (not look.reid and look.score(look.of(shot, sp.move(aim, x, y), w, h)) < 0.65):
                    gone, vel = unsure, (0.0, 0.0)
                    out[i] = (0.0, pose, w, h)
                    continue
            old = pose
            if sc >= GOOD:
                w *= max(0.92, min(1.09, (nw / w) ** 0.35)) if nw > 0 else 1
                h *= max(0.92, min(1.09, (nh / h) ** 0.35)) if nh > 0 else 1
            if det:
                # Detektor lebih tepat soal ukuran; pusat digeser sebagian supaya tidak meloncat.
                _, dsc, dx, dy, dw, dh = det
                w, h = w * (dw / w) ** 0.5, h * (dh / h) ** 0.5
                x, y = x + 0.35 * (dx - x), y + 0.35 * (dy - y)
                sc = max(sc, 0.8 * dsc)
            w, h = (max(sp.min_size, min(sp.max_size, v)) for v in (w, h))
            pose = sp.move(aim, x, y)
            step = sp.offset(old, pose)
            vel = (0.6 * vel[0] + 0.4 * step[0], 0.6 * vel[1] + 0.4 * step[1])
            out[i] = (sc, pose, w, h)
            pending.append(i)
            # Contoh baru hanya diambil bila yakin ini masih objek yang sama.
            if det or (not self.group and tries[0][0] >= 0.6 and since_new > 0.8):
                mark = look.of(shot, pose, w, h) if mark is None else mark
                if look.score(mark) >= look.same:
                    pending, safe = [], (pose, w, h)
                    if since_new > 0.8:
                        since_new = 0.0
                        bank = [bank[0], self.template(shot, pose, w, h)]
                        look.add(mark)
        return out

    def nearest(self, shot, pose, w, h, dets, look, gone):
        """Kesinambungan: temuan segolongan yang dekat, seukuran, dan berpenampilan sama; ditolak bila ada saingan setara."""
        s, near = math.sqrt(w * h), []
        for d in dets:
            far, ratio = math.hypot(d[2], d[3]) / s, math.sqrt(d[4] * d[5]) / s
            if d[1] >= 0.4 and far < 0.8 + 1.6 * gone and 0.5 < ratio < 2:
                near.append((0.7 * far + 0.8 * abs(math.log(ratio)) - 0.4 * d[1], d))
        ranked = []
        for cost, d in sorted(near, key=lambda n: n[0])[:4]:
            match = look.score(look.of(shot, self.space.move(pose, d[2], d[3]), d[4], d[5]))
            if match >= look.same:
                ranked.append((cost + 2 * (1 - match), d))
        ranked.sort(key=lambda r: r[0])
        if not ranked or (len(ranked) > 1 and ranked[1][0] - ranked[0][0] < 0.25):
            return None
        return ranked[0][1]

    def find(self, shot, pose, w, h, bank, look, gone):
        """Cari lagi objek yang hilang. Makin lama hilang makin lebar, tetapi harus benar-benar mirip."""
        sp, s = self.space, math.sqrt(w * h)
        reach = min(3 * s + gone * sp.units(20), sp.units(80))
        if self.group:
            half = max(self.det_half(s), reach) if int(gone * 5) % 2 else self.det_half(s)
            dets = self.detections(shot, pose, half, 0.3, self.group)
            near = self.nearest(shot, pose, w, h, dets, look, min(gone, 1.2) if not look.reid else gone)
            if near and (look.reid or gone < 1.2):
                return 0.8 * near[1], sp.move(pose, near[2], near[3]), near[4], near[5]
            if look.reid:
                return None
        # Periksa langsung di sekitar posisi terakhir (dan di tiap temuan detektor).
        cands = [(sp.move(pose, d[2], d[3]), d[4], d[5], 0.5, True) for d in dets if 0.4 < math.sqrt(d[4] * d[5]) / s < 2.5] if self.group else []
        k = 2 if reach > 4 * s and not self.group else 1
        for gy in range(-k, k + 1):
            for gx in range(-k, k + 1):
                cands.append((sp.move(pose, gx * 1.6 * s, gy * 1.6 * s), w, h, 0.62 if gx or gy else 0.55, False))
        best = None
        for p, cw, ch, need, exact in cands:
            cs = math.sqrt(cw * ch)
            area = shot.view(p, 2 * cs, 256)
            for b in bank:
                sc, x, y, _, _ = self.vit.search(b, area)
                if sc < need or (best and sc <= best[0]) or (exact and math.hypot(x, y) > 0.25):
                    continue
                q = p if exact else sp.move(p, x * 2 * cs, y * 2 * cs)
                if look.score(look.of(shot, q, cw, ch)) > look.same:
                    best = (sc, q, cw, ch)
        return best


# ---------- merapikan hasil ----------
def smooth(values, weights, sigma):
    """Haluskan tanpa keterlambatan (kernel simetris), berbobot skor."""
    if sigma <= 0.3 or len(values) < 3:
        return values
    r = int(math.ceil(3 * sigma))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    pad = [(r, r)] + [(0, 0)] * (values.ndim - 1)
    # Ujung dicerminkan terhadap titik ujung supaya awal dan akhir tidak tertarik ke tengah.
    head, tail = 2 * values[0] - values[1:r + 1][::-1], 2 * values[-1] - values[-r - 1:-1][::-1]
    if len(head) < r:
        v = np.pad(values, pad, mode="edge")
    else:
        v = np.concatenate([head, values, tail])
    w = np.pad(weights, (r, r), mode="edge")
    out = np.empty_like(values, dtype=float)
    for i in range(len(values)):
        ww = k * w[i:i + 2 * r + 1]
        out[i] = np.tensordot(ww, v[i:i + 2 * r + 1], 1) / max(1e-9, ww.sum())
    return out


def write(src, space, idx, pos, size, score, grid, stab, i0, yaw0):
    """Posisi di dunia terkunci -> keyframe pada frame `grid`, dalam kerangka stabilisasi yang diminta."""
    at = lambda arr: np.stack([np.interp(grid, idx, arr[:, c]) for c in range(arr.shape[1])], 1)  # noqa: E731
    p, s = at(pos), np.exp(at(size))
    sc = np.interp(grid, idx, score)
    out = []
    for k, i in enumerate(grid):
        if src.is360:
            yaw, pitch = angles(src.motion.mode(int(i), stab).T @ src.motion.shown(int(i), stab, p[k]))
            width = space.deg(s[k, 0])
        else:
            yaw, pitch = (p[k, 0] / space.w - 0.5) * 100, (0.5 - p[k, 1] / space.h) * 100
            width = space.deg(s[k, 0])
        out.append([i / src.fps, yaw, pitch, width, sc[k]])
    if src.is360:
        # Yaw menerus tanpa lompatan di +-180, dimulai dari arah yang diklik pengguna.
        m = int(np.argmin(np.abs(np.asarray(grid) - i0)))
        turn = lambda d: (d + 180) % 360 - 180  # noqa: E731
        out[m][1] = yaw0 + turn(out[m][1] - yaw0)
        for k in range(m + 1, len(out)):
            out[k][1] = out[k - 1][1] + turn(out[k][1] - out[k - 1][1])
        for k in range(m - 1, -1, -1):
            out[k][1] = out[k + 1][1] + turn(out[k][1] - out[k + 1][1])
    return [{"t": round(float(t), 4), "yaw": round(float(y), 3), "pitch": round(max(-90.0, min(90.0, float(q))), 3), "size": round(float(w), 2), "score": round(float(c), 3)} for t, y, q, w, c in out]
