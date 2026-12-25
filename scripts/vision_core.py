"""Dasar penglihatan: membaca proxy, memotong pandangan dari panorama, dan menjalankan model ONNX.

Koordinat sama dengan shared/math.ts: x kanan, y BAWAH, z depan; yaw + = kanan, pitch + = atas.
"Bidang" = proyeksi stereografik di sekitar pusat pandangan (satuan ~ radian di dekat pusat). Bentuk objek tetap wajar
sampai pandangan sangat lebar, jadi objek yang memenuhi layar pun masih bisa dilacak.
"""

import math
import os

import cv2
import numpy as np
import onnxruntime as ort

DEG = math.pi / 180
cv2.setNumThreads(max(2, (os.cpu_count() or 4) // 2))


# ---------- rotasi ----------
def rot_y(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rot_x(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rot_z(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def direction(yaw, pitch):
    """Derajat -> vektor arah."""
    y, p = yaw * DEG, pitch * DEG
    return np.array([math.sin(y) * math.cos(p), -math.sin(p), math.cos(y) * math.cos(p)])


def angles(v):
    """Vektor arah -> (yaw, pitch) derajat."""
    return math.atan2(v[0], v[2]) / DEG, -math.asin(max(-1.0, min(1.0, float(v[1] / np.linalg.norm(v))))) / DEG


def upright(v):
    """Pandangan tegak lurus horizon ke arah v; kolom = kanan, bawah, depan."""
    yaw, pitch = angles(v)
    return rot_y(yaw * DEG) @ rot_x(pitch * DEG)


def plane_to_dir(x, y):
    rr = x * x + y * y
    return np.stack([4 * x, 4 * y, 4 - rr], -1) / (4 + rr)[..., None] if isinstance(rr, np.ndarray) else np.array([4 * x, 4 * y, 4 - rr]) / (4 + rr)


def dir_to_plane(v):
    d = max(1e-6, 1 + v[2])
    return 2 * v[0] / d, 2 * v[1] / d


def plane_size(deg):
    """Lebar sudut (derajat) -> lebar di bidang."""
    return 4 * math.tan(min(deg, 300) * DEG / 4)


def size_deg(w):
    return 4 * math.atan(w / 4) / DEG


# ---------- sumber gambar ----------
class Motion:
    """Isi motion2.bin (susunannya di shared/camera.ts): gerakan kamera per frame. rot(i) = dunia terkunci -> badan kamera."""

    def __init__(self, path, fps):
        self.data = np.fromfile(path, np.float32).reshape(-1, 14).astype(np.float64) if path else None
        self.fps = fps

    def _q(self, i):
        q = self.data[max(0, min(len(self.data) - 1, i))]
        w, x, y, z = q[:4] / np.linalg.norm(q[:4])
        return np.array([
            [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
            [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
            [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
        ])

    def rot(self, i):
        return self._q(i).T if self.data is not None else np.eye(3)

    def mode(self, i, stab):
        """Kerangka mode stabilisasi yang diminta -> dunia terkunci."""
        if self.data is None or stab == "lock":
            return np.eye(3)
        if stab == "follow":
            return rot_y(self.data[max(0, min(len(self.data) - 1, i)), 4])
        return self._q(i)

    def shown(self, i, stab, v):
        """Arah di dunia terkunci -> arah di gambar yang sudah diredam langkahnya, kebalikan steady() di server/kernel/reframe.cl."""
        if self.data is None or stab == "off":
            return v
        d = self.data[max(0, min(len(self.data) - 1, i))]
        b = self._q(i).T @ v
        side = math.hypot(b[0], b[1])
        row = math.acos(min(1.0, abs(b[2]))) * b[1] / side if side > 1e-5 else 0.0
        v = self._q(i) @ (b + np.cross(row * (d[8:11] + row * d[11:14]), b))
        v = v + d[5:8] * (0.3 + 0.2 * v[1])
        return v / np.linalg.norm(v)


class Video:
    """Pembaca frame proxy. Proxy punya keyframe tiap 15 frame dan tanpa B-frame, jadi loncatan tepat dan cepat."""

    def __init__(self, path, frames):
        self.cap = cv2.VideoCapture(path, cv2.CAP_FFMPEG, [cv2.CAP_PROP_HW_ACCELERATION, cv2.VIDEO_ACCELERATION_NONE])
        if not self.cap.isOpened():
            raise RuntimeError("proxy tidak bisa dibuka")
        self.count = int(self.cap.get(cv2.CAP_PROP_FRAME_COUNT)) or frames
        self.w = int(self.cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        self.h = int(self.cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        self.pos = 0

    def _to(self, i):
        if not (self.pos <= i <= self.pos + 40):
            self.cap.set(cv2.CAP_PROP_POS_FRAMES, i)
            self.pos = i
        while self.pos < i:
            if not self.cap.grab():
                return False
            self.pos += 1
        return True

    def read(self, i):
        if not self._to(i):
            return None
        ok, img = self.cap.read()
        self.pos += 1
        return img if ok else None

    def walk(self, frames):
        """Pasangan (i, gambar) untuk daftar indeks naik atau turun. Mundur dibaca per potongan supaya hemat RAM."""
        if len(frames) < 2 or frames[1] > frames[0]:
            for i in frames:
                img = self.read(i)
                if img is not None:
                    yield i, img
            return
        for k in range(0, len(frames), 10):
            part = frames[k:k + 10]
            imgs = [(i, self.read(i)) for i in reversed(part)]
            while imgs:
                i, img = imgs.pop()
                if img is not None:
                    yield i, img


_grids: dict = {}


def _grid(n, m):
    """Titik tengah piksel ternormalisasi (-1..1 pada sisi lebar) untuk gambar n x m."""
    if (n, m) not in _grids:
        if len(_grids) > 12:
            _grids.clear()
        x = (np.arange(n, dtype=np.float32) + 0.5) * 2 / n - 1
        y = ((np.arange(m, dtype=np.float32) + 0.5) * 2 - m) / n
        _grids[(n, m)] = np.meshgrid(x, y)
    return _grids[(n, m)]


class Shot:
    """Satu frame, beserta versi kecilnya supaya pandangan lebar tidak berbintik."""

    def __init__(self, img, rot=None):
        self.levels = [img]
        self.rot = rot  # None = video biasa

    def level(self, k):
        while len(self.levels) <= k:
            self.levels.append(cv2.resize(self.levels[-1], None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA))
        return self.levels[k]

    def view(self, basis, half, n, m=None):
        """Pandangan n x m; setengah lebarnya `half` satuan bidang. Video biasa: basis = (x, y) piksel, half dalam piksel."""
        m = m or n
        gx, gy = _grid(n, m)
        h0, w0 = self.levels[0].shape[:2]
        if self.rot is None:
            k = max(0, min(4, int(math.log2(max(1e-6, 2 * half / n)) + 0.35)))
            img = self.level(k)
            sx, sy = img.shape[1] / w0, img.shape[0] / h0
            M = np.array([[2 * half / n * sx, 0, (basis[0] - half) * sx], [0, 2 * half / n * sy, (basis[1] - half * m / n) * sy]])
            return cv2.warpAffine(img, M, (n, m), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_CONSTANT, borderValue=(114, 114, 114))
        k = max(0, min(4, int(math.log2(max(1e-6, 2 * half / n * w0 / (2 * math.pi))) + 0.35)))
        img = self.level(k)
        h, w = img.shape[:2]
        R = (self.rot @ basis).astype(np.float32)
        x, y = gx * np.float32(half), gy * np.float32(half)
        z = 1 - (x * x + y * y) / 4
        bx, by, bz = (R[r, 0] * x + R[r, 1] * y + R[r, 2] * z for r in range(3))
        lon = np.arctan2(bx, bz)
        lat = np.arctan2(by, np.sqrt(bx * bx + bz * bz))
        mx = lon * np.float32(w / (2 * math.pi)) + np.float32(w / 2 - 0.5)
        my = lat * np.float32(h / math.pi) + np.float32(h / 2 - 0.5)
        return cv2.remap(img, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)


# ---------- model ----------
# Model bisa dipakai bersama oleh beberapa salinan kode, sama seperti TOOLS di server/lib/paths.ts.
MODELS = os.path.join(os.environ.get("WASTRA_TOOLS") or os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "models")
_sessions: dict = {}


def session(name, threads):
    if name not in _sessions:
        o = ort.SessionOptions()
        o.intra_op_num_threads = threads
        o.log_severity_level = 3
        o.add_session_config_entry("session.intra_op.allow_spinning", "0")
        _sessions[name] = ort.InferenceSession(os.path.join(MODELS, name), o, providers=["CPUExecutionProvider"])
    return _sessions[name]


_MEAN = np.array([0.485, 0.456, 0.406], np.float32) * 255
_STD = np.array([0.229, 0.224, 0.225], np.float32) * 255


def _vit_blob(bgr):
    return ((bgr[:, :, ::-1].astype(np.float32) - _MEAN) / _STD).transpose(2, 0, 1)[None]


_HANN = (lambda w: np.outer(w, w).astype(np.float32))(np.hanning(18)[1:-1])


class Vit:
    """VitTrack: cari potongan contoh di dalam area pencarian yang dua kali lebih lebar."""

    def __init__(self):
        self.net = session("object_tracking_vittrack_2023sep.onnx", 4)

    @staticmethod
    def template(bgr128):
        return _vit_blob(bgr128)

    def search(self, template, bgr256, window=1.0):
        """-> (skor, x, y, w, h); posisi dan ukuran ternormalisasi -1..1 terhadap area pencarian."""
        conf, size, off = self.net.run(None, {"template": template, "search": _vit_blob(bgr256)})
        conf = conf[0, 0]
        k = int(np.argmax(conf * (_HANN * window + (1 - window))))
        r, c = divmod(k, 16)
        # keluaran kedua = ukuran, ketiga = geseran di dalam petak
        x, y = (c + off[0, 0, r, c]) / 16, (r + off[0, 1, r, c]) / 16
        return float(conf[r, c]), 2 * float(x) - 1, 2 * float(y) - 1, 2 * float(size[0, 0, r, c]), 2 * float(size[0, 1, r, c])


COCO = {0: "person", 1: "bicycle", 2: "car", 3: "motorcycle", 5: "bus", 7: "truck", 8: "boat", 14: "bird", 15: "cat", 16: "dog", 17: "horse", 18: "sheep", 19: "cow"}
# Mobil bak sering tertukar antara car/truck/bus antar frame, jadi dianggap satu golongan.
GROUP = {0: "person", 1: "bike", 3: "bike", 2: "car", 5: "car", 7: "car", 8: "boat", 14: "animal", 15: "animal", 16: "animal", 17: "animal", 18: "animal", 19: "animal"}


def nms(boxes, scores, iou):
    keep = cv2.dnn.NMSBoxes([[float(b[0] - b[2] / 2), float(b[1] - b[3] / 2), float(b[2]), float(b[3])] for b in boxes], [float(s) for s in scores], 0.0, iou)
    return [int(k) for k in np.array(keep).reshape(-1)]


class Yolox:
    def __init__(self):
        self.net = session("object_detection_yolox_2022nov.onnx", 6)
        g, s = [], []
        for st in (8, 16, 32):
            n = 640 // st
            yy, xx = np.mgrid[0:n, 0:n]
            g.append(np.stack([xx, yy], -1).reshape(-1, 2))
            s.append(np.full((n * n, 1), st))
        self.g, self.s = np.concatenate(g), np.concatenate(s)

    def detect(self, bgr640, conf=0.35, classes=tuple(COCO)):
        """-> daftar (kelas, skor, x, y, w, h) ternormalisasi -1..1."""
        out = self.net.run(None, {"images": bgr640[:, :, ::-1].astype(np.float32).transpose(2, 0, 1)[None]})[0][0]
        cls = list(classes)
        sc = out[:, 4:5] * out[:, 5:][:, cls]
        best = sc.argmax(1)
        top = sc[np.arange(len(sc)), best]
        idx = np.flatnonzero(top > conf)
        if not len(idx):
            return []
        xy = (out[idx, :2] + self.g[idx]) * self.s[idx] / 320 - 1
        wh = np.exp(out[idx, 2:4]) * self.s[idx] / 320
        boxes = np.concatenate([xy, wh], 1)
        res = []
        for c in np.unique(best[idx]):
            sel = np.flatnonzero(best[idx] == c)
            for k in nms(boxes[sel], top[idx][sel], 0.5):
                res.append((cls[c], float(top[idx][sel][k]), *map(float, boxes[sel][k])))
        return res


class Yunet:
    def __init__(self):
        self.net = session("face_detection_yunet_2023mar.onnx", 1)
        self.g = []
        for st in (8, 16, 32):
            n = 640 // st
            yy, xx = np.mgrid[0:n, 0:n]
            self.g.append((st, np.stack([xx, yy], -1).reshape(-1, 2)))

    def detect(self, bgr640, conf=0.6):
        """-> daftar (skor, x, y, w, h) ternormalisasi -1..1."""
        out = self.net.run(None, {"input": bgr640.astype(np.float32).transpose(2, 0, 1)[None]})
        boxes, scores = [], []
        for k, (st, g) in enumerate(self.g):
            s = np.sqrt(np.clip(out[k][0, :, 0], 0, 1) * np.clip(out[3 + k][0, :, 0], 0, 1))
            i = np.flatnonzero(s > conf)
            if len(i):
                b = out[6 + k][0, i]
                boxes.append(np.concatenate([(g[i] + b[:, :2]) * st / 320 - 1, np.exp(b[:, 2:]) * st / 320], 1))
                scores.append(s[i])
        if not boxes:
            return []
        boxes, scores = np.concatenate(boxes), np.concatenate(scores)
        return [(float(scores[k]), *map(float, boxes[k])) for k in nms(boxes, scores, 0.3)]


class Reid:
    """Sidik penampilan orang (baju, postur): titik dalam ruang ciri, orang yang sama berdekatan."""

    def __init__(self):
        self.net = session("person_reid_youtu_2021nov.onnx", 5)

    def look(self, bgr):
        x = cv2.resize(bgr, (128, 256), interpolation=cv2.INTER_LINEAR)
        f = self.net.run(None, {self.net.get_inputs()[0].name: _vit_blob(x)})[0].ravel()
        return f / np.linalg.norm(f)


_nets: dict = {}


def net(cls):
    """Satu salinan tiap model, dimuat saat pertama dipakai."""
    if cls not in _nets:
        _nets[cls] = cls()
    return _nets[cls]
