"""
Memisahkan orang (atau benda utama) dari latarnya, frame demi frame, menjadi topeng putih-hitam yang tidak berkedip.

Pemakaian: python matte_worker.py '<json>'
  json: {model: 'orang'|'teliti', dir, gpu: folder onnxruntime-directml | null, decode: [...], encode: [...], w, h, count}
  decode = perintah FFmpeg yang mengeluarkan bgr24 w x h; encode = perintah FFmpeg yang membaca gray w x h dari stdin.
Keluaran (JSON per baris): {"device": ...}, {"done": n}, lalu {"ok": true} atau {"error": ...}

Model (dijalankan dengan ONNX Runtime, tanpa kode dari pembuat modelnya):
  orang  = Longpipe xl (MIT), khusus orang, cepat
  teliti = BiRefNet lite 1024 (MIT), benda apa pun yang paling menonjol, lebih rapi dan jauh lebih lambat
"""
import json
import subprocess
import sys


EMPTY = 0.003  # bagian gambar yang tertutup orangnya, pada frame yang paling penuh


def say(**k):
    print(json.dumps(k), flush=True)


def session(ort, path, gpu):
    so = ort.SessionOptions()
    so.log_severity_level = 3
    if gpu and "DmlExecutionProvider" in ort.get_available_providers():
        so.enable_mem_pattern = False  # syarat DirectML
        try:
            s = ort.InferenceSession(path, so, providers=["DmlExecutionProvider", "CPUExecutionProvider"])
            # Memori GPU baru dipesan saat model pertama kali jalan, jadi dicoba dulu sekali di sini.
            i = s.get_inputs()[0]
            s.run(None, {i.name: np.zeros(i.shape, np.float16 if "16" in i.type else np.float32)})
            return s, "gpu"
        except Exception as e:  # GPU terlalu tua atau memorinya kurang: tetap jalan, hanya lebih lambat
            say(note=str(e)[:200])
    so.enable_mem_pattern = True
    return ort.InferenceSession(path, so, providers=["CPUExecutionProvider"]), "cpu"


class People:
    """Longpipe: gambar 0..1 di kanvas tetap dengan sisi kosong hitam."""

    def __init__(self, ort, dir, gpu, w, h):
        self.s, self.device = session(ort, f"{dir}/longpipe_xl_{'landscape' if w >= h else 'portrait'}.onnx", gpu)
        self.H, self.W = self.s.get_inputs()[0].shape[2:]
        k = min(self.W / w, self.H / h)
        self.size = max(1, min(self.W, round(w * k))), max(1, min(self.H, round(h * k)))
        self.at = (self.H - self.size[1]) // 2, (self.W - self.size[0]) // 2

    def __call__(self, f):
        x = np.zeros((self.H, self.W, 3), np.uint8)
        (y0, x0), (nw, nh) = self.at, self.size
        x[y0:y0 + nh, x0:x0 + nw] = cv2.resize(f, self.size, interpolation=cv2.INTER_AREA)
        a = self.s.run(None, {"rgb": (x[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32) / 255)})[0][0, 0]
        return a[y0:y0 + nh, x0:x0 + nw]


class Anything:
    """BiRefNet: gambar persegi 1024 dengan normalisasi ImageNet; keluarannya logit."""

    def __init__(self, ort, dir, gpu, w, h):
        self.s, self.device = session(ort, f"{dir}/birefnet_lite_fp16.onnx", gpu)
        self.name = self.s.get_inputs()[0].name
        self.half = "16" in self.s.get_inputs()[0].type
        self.mean, self.std = np.array([.485, .456, .406], np.float32), np.array([.229, .224, .225], np.float32)

    def __call__(self, f):
        x = cv2.resize(f, (1024, 1024), interpolation=cv2.INTER_AREA)[:, :, ::-1].astype(np.float32) / 255
        x = ((x - self.mean) / self.std).transpose(2, 0, 1)[None].astype(np.float16 if self.half else np.float32)
        y = self.s.run(None, {self.name: x})[-1][0, 0].astype(np.float32)
        return 1 / (1 + np.exp(-np.clip(y, -30, 30)))


class Calm:
    """
    Meredam kedip: topeng frame sebelum dan sesudah digeser mengikuti gerakan gambar, lalu diambil nilai tengah dari ketiganya.
    Salah tebak yang hanya muncul satu frame hilang, sedangkan gerakan nyata tidak tertunda karena kedua tetangganya ikut dipakai.
    Di tempat yang gerakannya tidak bisa diikuti (gambar buram, tertutup, ganti adegan) topengnya dibiarkan apa adanya.
    """

    def __init__(self, w, h):
        k = min(1.0, 640 / max(w, h))
        self.size, self.full = (max(16, round(w * k)), max(16, round(h * k))), (w, h)
        self.k = w / self.size[0], h / self.size[1]
        self.dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_FAST)
        self.gx, self.gy = [g.astype(np.float32) for g in np.meshgrid(np.arange(self.size[0]), np.arange(self.size[1]))]
        self.items = []

    def pulled(self, a, b):
        """Topeng b digeser ke posisi a; nilainya sama dengan a di tempat yang gerakannya tidak dapat dipercaya."""
        v = self.dis.calc(a[0], b[0], None)
        mx, my = self.gx + v[..., 0], self.gy + v[..., 1]
        miss = cv2.blur(cv2.absdiff(cv2.remap(b[0], mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE), a[0]), (5, 5))
        big = [cv2.resize(m, self.full, interpolation=cv2.INTER_LINEAR) * k for m, k in ((mx + .5, self.k[0]), (my + .5, self.k[1]))]
        w = cv2.remap(b[1], big[0] - .5, big[1] - .5, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        trust = cv2.resize((miss < 12).astype(np.uint8), self.full, interpolation=cv2.INTER_NEAREST)
        return np.where(trust > 0, w, a[1])

    def middle(self, i):
        a = self.items[i]
        b = self.pulled(a, self.items[i - 1]) if i > 0 else a[1]
        c = self.pulled(a, self.items[i + 1]) if i + 1 < len(self.items) else a[1]
        return np.maximum(np.minimum(a[1], b), np.minimum(np.maximum(a[1], b), c))

    def push(self, frame, mask):
        """Hasilnya terlambat satu frame karena menunggu frame sesudahnya."""
        self.items.append((cv2.cvtColor(cv2.resize(frame, self.size, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY), mask))
        if len(self.items) < 2:
            return None
        out = self.middle(len(self.items) - 2)
        self.items = self.items[-2:]
        return out

    def last(self):
        return self.middle(len(self.items) - 1) if self.items else None


def main(o):
    w, h, count = o["w"], o["h"], o["count"]
    model = (People if o["model"] == "orang" else Anything)(ort, o["dir"], bool(o["gpu"]), w, h)
    say(device=model.device)
    dec = subprocess.Popen(o["decode"], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, bufsize=0)
    enc = subprocess.Popen(o["encode"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, bufsize=0)
    calm, size, done, seen = Calm(w, h), w * h * 3, 0, 0.0

    def write(a):
        enc.stdin.write(a.tobytes())

    try:
        while done < count:
            buf = bytearray()
            while len(buf) < size:
                part = dec.stdout.read(size - len(buf))
                if not part:
                    break
                buf += part
            if len(buf) < size:
                break
            f = np.frombuffer(buf, np.uint8).reshape(h, w, 3)
            a = (cv2.resize(model(f), (w, h), interpolation=cv2.INTER_LINEAR).clip(0, 1) * 255).round().astype(np.uint8)
            out = calm.push(f, a)
            if out is not None:
                write(out)
                seen = max(seen, float(out.mean()) / 255)
            done += 1
            if done % 5 == 0:
                say(done=done)
        out = calm.last()
        if out is None:
            raise RuntimeError("Tidak ada gambar yang terbaca")
        write(out)
        seen = max(seen, float(out.mean()) / 255)
        # Rekaman yang ujungnya kurang satu dua frame ditutup dengan topeng terakhir supaya panjangnya tetap cocok.
        for _ in range(count - done):
            write(out)
    finally:
        dec.kill()
        enc.stdin.close()
    if enc.wait() != 0:
        raise RuntimeError("Topeng tidak bisa disimpan")
    # Tidak ada yang bisa dipertahankan: tanpa peringatan ini klipnya mendadak kosong dan pemakai tidak tahu sebabnya.
    say(ok=True) if seen > EMPTY else say(empty=True)


if __name__ == "__main__":
    # -I mematikan folder skrip dan folder kerja dari jalur impor, jadi hanya folder yang disebut di sini yang ditambahkan.
    opt = json.loads(sys.argv[1])
    if opt["gpu"]:
        sys.path.insert(0, opt["gpu"])
    import cv2
    import numpy as np
    import onnxruntime as ort
    ort.set_default_logger_severity(3)
    try:
        main(opt)
    except Exception as e:
        say(error=f"{type(e).__name__}: {e}"[:400])
        sys.exit(1)
