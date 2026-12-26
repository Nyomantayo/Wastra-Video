/*
 * reframe.cl - inti render video 360 (dipanggil lewat filter FFmpeg program_opencl).
 *
 * Tiap piksel output diubah menjadi arah pandang, diputar oleh kamera + stabilisasi, lalu
 * langsung diambil dari video sumber asli. Hanya ada satu kali resampling dari 8K ke hasil akhir.
 *
 * Input terakhir selalu "gambar parameter": format gbrpf32, lebar 256, satu baris per frame.
 * Tata letaknya didefinisikan di server/lib/params.ts dan harus sama dengan konstanta di bawah.
 * Kernel dijalankan sekali per plane (Y lalu UV) sehingga semua koordinat dinormalisasi.
 */
#define P_PROJ      0   /* 0 = perspektif umum, 1 = equirect, 2 = video biasa (datar) */
#define P_RHALF     1   /* jari-jari proyeksi pada setengah sisi terpanjang */
#define P_LENS      2   /* 0 = lurus (rectilinear) .. 1 = stereografik (tiny planet) */
#define P_FULLRANGE 3
#define P_SS        4   /* supersampling per sumbu */
#define P_SEAM      5   /* setengah lebar blending sambungan (radian) */
#define P_GAIN_A    6
#define P_GAIN_B    7
#define P_ROT       8   /* 9: arah pandang -> badan kamera */
#define P_LENS_A   17   /* 19: xi fx fy cx cy k1 k2 k3 p1 p2 R[9] */
#define P_LENS_B   36
#define P_EXPOSURE 55
#define P_CONTRAST 56
#define P_SAT      57
#define P_TEMP     58
#define P_TINT     59
#define P_FLATW    60   /* mode datar: bagian gambar yang tampil, satuan lebar gambar (flatView di shared/layers.ts) */
#define P_FLATH    61
#define P_CENSOR_N 62   /* jumlah area sensor */
#define P_TABLE    64   /* 36 bin: koreksi paralaks sambungan (radian) */
#define TABLE_N    36
#define P_HIGHLIGHT 100
#define P_SHADOW   101
#define P_FADE     102
#define P_VIGNETTE 103
#define P_FLATX    104  /* pusat bagian itu dari tengah gambar, lalu cos dan sin kemiringannya */
#define P_FLATY    105
#define P_FLATC    106
#define P_FLATS    107
#define P_STEADY   108  /* 12: ayunan langkah xyz, arah bawah xyz, putaran per baris (linear xyz, kuadrat xyz) */
#define P_WARP     17   /* mode datar, 9: aktif, perbesaran, perspektif x dan y, lengkung lensa, putaran per baris xyz, panjang fokus (warpRow di shared/warp.ts) */
#define P_DITHER   120  /* 0 = apa adanya, 8 atau 10 = bulatkan ke sekian bit dengan butir halus */
#define P_CENSOR   128  /* per area 8 angka: arah tengah xyz, arah kanan xyz, jari-jari (tan), bentuk 0 bulat / 1 kotak */

__constant sampler_t LIN = CLK_NORMALIZED_COORDS_TRUE | CLK_ADDRESS_CLAMP_TO_EDGE | CLK_FILTER_LINEAR;
__constant sampler_t LINX = CLK_NORMALIZED_COORDS_TRUE | CLK_ADDRESS_REPEAT | CLK_FILTER_LINEAR;
__constant sampler_t NEAR = CLK_NORMALIZED_COORDS_FALSE | CLK_ADDRESS_CLAMP_TO_EDGE | CLK_FILTER_NEAREST;

static float prm(__read_only image2d_t p, int i) { return read_imagef(p, NEAR, (int2)(i, 0)).x; }

/*
 * Semua hitungan memakai skala 8-bit (kode / 255) apa pun isi gambarnya. Gambar 16-bit (p010, p016, gray16) menyimpan
 * kode 8-bit x 256, jadi angkanya sedikit berbeda saat dibaca sebagai pecahan.
 */
#define DEEP(img) (get_image_channel_data_type(img) == CLK_UNORM_INT16)
#define SCALE_IN(img) (DEEP(img) ? 65535.0f / 65280.0f : 1.0f)
/* Butir tetap per piksel (interleaved gradient noise), 0..1: memecah garis tangga pada langit tanpa berkedip dan mudah dikompres. */
static float grain_at(float2 q) { float a = 0.06711056f * q.x + 0.00583715f * q.y, b = 52.9829189f * (a - floor(a)); return b - floor(b); }
static float4 rounded(float4 c, float2 at, float bits) {
    if (bits < 1.0f) return c;
    float top = bits > 9.0f ? 1020.0f : 255.0f;
    float4 n = (float4)(grain_at(at), grain_at(at + (float2)(47.0f, 17.0f)), 0.5f, 0.5f);
    return floor(c * top + n) / top;
}
static void put(__write_only image2d_t dst, int2 xy, float4 c, float bits) {
    write_imagef(dst, xy, rounded(c, convert_float2(xy), bits) * (DEEP(dst) ? 65280.0f / 65535.0f : 1.0f));
}

/* Catmull-Rom 4x4 lewat 9 sampel bilinear: tajam saat gambar diperbesar. */
static float4 cubic(__read_only image2d_t img, sampler_t s, float2 uv) {
    float2 sz = convert_float2(get_image_dim(img));
    float2 p = uv * sz - 0.5f, f = p - floor(p), c = floor(p) + 0.5f;
    float2 w0 = f * (-0.5f + f * (1.0f - 0.5f * f));
    float2 w1 = 1.0f + f * f * (-2.5f + 1.5f * f);
    float2 w2 = f * (0.5f + f * (2.0f - 1.5f * f));
    float2 w3 = f * f * (-0.5f + 0.5f * f);
    float2 w12 = w1 + w2, t0 = (c - 1.0f) / sz, t3 = (c + 2.0f) / sz, t12 = (c + w2 / w12) / sz;
    float4 r = read_imagef(img, s, (float2)(t0.x, t0.y)) * (w0.x * w0.y)
             + read_imagef(img, s, (float2)(t12.x, t0.y)) * (w12.x * w0.y)
             + read_imagef(img, s, (float2)(t3.x, t0.y)) * (w3.x * w0.y)
             + read_imagef(img, s, (float2)(t0.x, t12.y)) * (w0.x * w12.y)
             + read_imagef(img, s, (float2)(t12.x, t12.y)) * (w12.x * w12.y)
             + read_imagef(img, s, (float2)(t3.x, t12.y)) * (w3.x * w12.y)
             + read_imagef(img, s, (float2)(t0.x, t3.y)) * (w0.x * w3.y)
             + read_imagef(img, s, (float2)(t12.x, t3.y)) * (w12.x * w3.y)
             + read_imagef(img, s, (float2)(t3.x, t3.y)) * (w3.x * w3.y);
    return clamp(r, 0.0f, 1.0f) * SCALE_IN(img);
}

/* Posisi output (piksel plane) -> arah pada kerangka layar (sebelum diputar kamera). */
static float3 screen_ray(float2 px, float2 dim, float proj, float rhalf, float d) {
    float3 v;
    if (proj > 0.5f) {
        float lon = (px.x / dim.x - 0.5f) * 2.0f * M_PI_F, lat = (px.y / dim.y - 0.5f) * M_PI_F;
        v = (float3)(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
    } else {
        float2 q = (px - 0.5f * dim) / (0.5f * max(dim.x, dim.y)) * rhalf;
        float r = length(q), rr = r / (1.0f + d);
        float th = asin(clamp(rr * d / sqrt(1.0f + rr * rr), -1.0f, 1.0f)) + atan(rr);
        float s = r > 1e-7f ? sin(th) / r : 0.0f;
        v = (float3)(q.x * s, q.y * s, cos(th));
    }
    return v;
}
static float3 turn(float3 v, const float *m) {
    return (float3)(m[0] * v.x + m[1] * v.y + m[2] * v.z,
                    m[3] * v.x + m[4] * v.y + m[5] * v.z,
                    m[6] * v.x + m[7] * v.y + m[8] * v.z);
}

/*
 * Koreksi halus sesudah turn(); b = arah pada badan kamera, s = steadyAt() di shared/camera.ts.
 * 1. Langkah kaki mengayun posisi kamera beberapa sentimeter, dan benda dekat ikut melompat. Arah digeser sebesar ayunan x 1/jarak.
 * 2. Sensor membaca gambar dari baris atas ke bawah selama ~20 ms sambil kamera berputar. Letak baris hampir sebanding
 *    dengan sudut dari poros lensa x sin(arah), jadi putarannya bisa dihitung tanpa tahu koordinat gambarnya.
 */
static float3 steady(float3 b, const float *s) {
    b = normalize(b - (float3)(s[0], s[1], s[2]) * (1.0f + dot(b, (float3)(s[3], s[4], s[5]))));
    float side = length(b.xy), row = side > 1e-5f ? acos(min(fabs(b.z), 1.0f)) * b.y / side : 0.0f;
    float3 r = row * ((float3)(s[6], s[7], s[8]) + row * (float3)(s[9], s[10], s[11]));
    return normalize(b - cross(r, b - 0.5f * cross(r, b)));
}

/*
 * Sensor: bila arah v masuk salah satu area, v digeser ke titik di dalam kotak mosaiknya.
 * Titik contoh s (0..1) disebar ke seluruh kotak, jadi warnanya rata-rata dan bukan satu piksel asli.
 * Video datar memakai v = (posisi pada gambar sumber dalam pecahan lebar, 1) dan jarak lurus pada gambar.
 */
#define CENSOR_CELLS 3.5f
static bool censor(float3 *v, float2 s, bool flat, __read_only image2d_t p) {
    int n = (int)prm(p, P_CENSOR_N);
    for (int i = 0; i < n; i++) {
        int o = P_CENSOR + i * 8;
        float3 c = (float3)(prm(p, o), prm(p, o + 1), prm(p, o + 2)), r = (float3)(prm(p, o + 3), prm(p, o + 4), prm(p, o + 5));
        float3 shift = flat ? (float3)(c.x, c.y, 0.0f) : (float3)(0.0f), w = *v - shift;
        c -= shift;
        float size = prm(p, o + 6), front = dot(w, c);
        if (front <= 0.01f) continue;
        float3 u = cross(c, r);
        float2 q = (float2)(dot(w, r), dot(w, u)) / front;
        bool in = prm(p, o + 7) > 0.5f ? max(fabs(q.x), fabs(q.y)) < size : length(q) < size;
        if (!in) continue;
        float cell = size / CENSOR_CELLS;
        q = (floor(q / cell + 0.5f) - 0.5f + s) * cell;
        w = c + r * q.x + u * q.y;
        *v = flat ? w + shift : normalize(w);
        return true;
    }
    return false;
}

/* Model lensa omnidirectional (Mei): arah -> koordinat gambar ternormalisasi. */
static float2 lens_uv(float3 b, const float *l) {
    float3 p = (float3)(l[10] * b.x + l[11] * b.y + l[12] * b.z,
                        l[13] * b.x + l[14] * b.y + l[15] * b.z,
                        l[16] * b.x + l[17] * b.y + l[18] * b.z);
    float2 q = p.xy / (p.z + l[0]);
    float r2 = dot(q, q), k = 1.0f + r2 * (l[5] + r2 * (l[6] + r2 * l[7]));
    float2 t = (float2)(2.0f * l[8] * q.x * q.y + l[9] * (r2 + 2.0f * q.x * q.x),
                        l[8] * (r2 + 2.0f * q.y * q.y) + 2.0f * l[9] * q.x * q.y);
    q = q * k + t;
    return (float2)(q.x * l[1] + l[3], q.y * l[2] + l[4]);
}

/* Koreksi warna di ruang YUV, sama dengan shader preview di browser. */
static float4 grade(float4 c, bool luma, float2 at, __read_only image2d_t p) {
    float e = prm(p, P_EXPOSURE), k = prm(p, P_CONTRAST), fade = prm(p, P_FADE);
    /* tepi menggelap: 0 di tengah, 1 di sudut; tidak dipakai untuk hasil 360 */
    float edge = 1.0f - 0.8f * prm(p, P_VIGNETTE) * smoothstep(0.35f, 1.0f, length(at - 0.5f) * 1.41421356f);
    bool full = prm(p, P_FULLRANGE) > 0.5f;
    if (luma) {
        float y = full ? c.x : (c.x - 16.0f / 255.0f) * (255.0f / 219.0f);
        y = clamp((y * e - 0.5f) * k + 0.5f, 0.0f, 1.0f);
        float sh = prm(p, P_SHADOW), hi = prm(p, P_HIGHLIGHT);
        y += (sh > 0.0f ? 1.6f : 0.9f) * sh * y * (1.0f - y) * (1.0f - y);
        y += (hi > 0.0f ? 0.9f : 1.6f) * hi * y * y * (1.0f - y);
        y = (y * (1.0f - 0.2f * fade) + 0.1f * fade) * edge;
        c.x = y * (219.0f / 255.0f) + 16.0f / 255.0f;
    } else {
        float2 uv = (c.xy - 128.0f / 255.0f) * (full ? 1.0f : 255.0f / 224.0f);
        float t = prm(p, P_TEMP), g = prm(p, P_TINT);
        uv = uv * (e * k * prm(p, P_SAT)) + (float2)(-0.06f * t + 0.03f * g, 0.06f * t + 0.03f * g);
        uv *= (1.0f - 0.2f * fade) * edge;
        c.xy = clamp(uv, -0.5f, 0.5f) * (224.0f / 255.0f) + 128.0f / 255.0f;
    }
    return c;
}

#define LOAD_VIEW                                                             \
    int2 xy = (int2)(get_global_id(0), get_global_id(1));                     \
    float2 dim = convert_float2(get_image_dim(dst));                          \
    bool luma = get_image_channel_order(dst) == CLK_R;                        \
    float m[9];                                                               \
    for (int i = 0; i < 9; i++) m[i] = prm(par, P_ROT + i);                   \
    float still[12];                                                          \
    for (int i = 0; i < 12; i++) still[i] = prm(par, P_STEADY + i);           \
    float proj = prm(par, P_PROJ), rh = prm(par, P_RHALF), d = prm(par, P_LENS); \
    int ss = (int)prm(par, P_SS);

/*
 * Masukan pertama (kind) hanya gambar kosong 2x2: FFmpeg memberi hasil kernel format yang sama dengan masukan pertamanya,
 * jadi dari sanalah hasil 8-bit atau 16-bit dipilih.
 */
/* Sumber .insv: dua gambar fisheye asli. */
__kernel void reframe_dual(__write_only image2d_t dst, unsigned int index, __read_only image2d_t kind,
                           __read_only image2d_t imgA, __read_only image2d_t imgB,
                           __read_only image2d_t par) {
    LOAD_VIEW
    float la[19], lb[19], tab[TABLE_N];
    for (int i = 0; i < 19; i++) { la[i] = prm(par, P_LENS_A + i); lb[i] = prm(par, P_LENS_B + i); }
    float seam = prm(par, P_SEAM), ga = prm(par, P_GAIN_A), gb = prm(par, P_GAIN_B);
    float black = prm(par, P_FULLRANGE) > 0.5f ? 0.0f : 16.0f / 255.0f;
    float3 probe = screen_ray(convert_float2(xy) + 0.5f, dim, proj, rh, d);
    bool masked = censor(&probe, (float2)(0.5f), false, par);
    if (masked) ss = 4;
    float4 sum = (float4)(0.0f);
    for (int sy = 0; sy < ss; sy++) for (int sx = 0; sx < ss; sx++) {
        float2 sub = ((float2)(sx, sy) + 0.5f) / (float)ss;
        float3 v = screen_ray(convert_float2(xy) + (masked ? 0.5f : sub), dim, proj, rh, d);
        if (masked) censor(&v, sub, false, par);
        float3 b = steady(turn(v, m), still);
        float th = acos(clamp(b.z, -1.0f, 1.0f)), off = th - 0.5f * M_PI_F;
        /* geser halus di sekitar sambungan supaya objek dari kedua lensa bertemu */
        float w = 1.0f - smoothstep(0.0f, 0.55f, fabs(off));
        float warp = 0.0f;
        if (w > 0.0f) {
            float a = (atan2(b.y, b.x) / (2.0f * M_PI_F) + 1.0f) * TABLE_N;
            int i0 = (int)floor(a);
            warp = 0.5f * w * mix(prm(par, P_TABLE + i0 % TABLE_N), prm(par, P_TABLE + (i0 + 1) % TABLE_N), a - floor(a));
        }
        float2 dir = fast_length(b.xy) > 1e-6f ? normalize(b.xy) : (float2)(1.0f, 0.0f);
        float wa = 1.0f - smoothstep(-seam, seam, off);
        float4 c = (float4)(0.0f);
        if (wa > 0.0f) {
            float t = th - warp;
            float2 uv = lens_uv((float3)(dir * sin(t), cos(t)), la);
            float4 s = cubic(imgA, LIN, uv);
            if (luma) s.x = (s.x - black) * ga + black;
            c += s * wa;
        }
        if (wa < 1.0f) {
            float t = th + warp;
            float2 uv = lens_uv((float3)(dir * sin(t), cos(t)), lb);
            float4 s = cubic(imgB, LIN, uv);
            if (luma) s.x = (s.x - black) * gb + black;
            c += s * (1.0f - wa);
        }
        sum += c;
    }
    put(dst, xy, grade(sum / (float)(ss * ss), luma, (convert_float2(xy) + 0.5f) / dim, par), prm(par, P_DITHER));
}

static float3 flat_ray(float2 q, float2 centre, float c, float s) { return (float3)(c * q.x - s * q.y + centre.x, s * q.x + c * q.y + centre.y, 1.0f); }

/*
 * Titik pada bidang rapi -> gambar asli: perspektif, lengkung lensa, goyangan kamera, lalu putaran selama sensor membaca baris demi baris.
 * Sama dengan bend() di shared/warp.ts dan di shader preview.
 */
static float3 bend(float3 v, const float *m, const float *w) {
    float2 q = v.xy * (w[1] / (1.0f + w[2] * v.x + w[3] * v.y));
    q *= 2.0f / (1.0f + sqrt(max(1.0e-3f, 1.0f + 4.0f * w[4] * dot(q, q))));
    float3 p = turn((float3)(q, 1.0f), m);
    p /= p.z;
    float3 r = p.y * (float3)(w[5], w[6], w[7]), u = (float3)(p.xy / w[8], 1.0f);
    u += cross(r, u);
    return (float3)(w[8] * u.xy / u.z, 1.0f);
}

/* Satu gambar sumber: equirect (video 360 yang sudah di-stitch) atau video/gambar biasa. */
__kernel void reframe_single(__write_only image2d_t dst, unsigned int index, __read_only image2d_t kind,
                             __read_only image2d_t img, __read_only image2d_t par) {
    LOAD_VIEW
    bool flat = proj > 1.5f;
    float2 window = (float2)(prm(par, P_FLATW), prm(par, P_FLATH)), centre = (float2)(prm(par, P_FLATX), prm(par, P_FLATY));
    float fc = prm(par, P_FLATC), fs = prm(par, P_FLATS);
    /* posisi pada gambar datar memakai satuan pecahan lebar supaya area sensor tidak gepeng */
    float tall = (float)get_image_height(img) / (float)get_image_width(img);
    float w[9];
    for (int i = 0; i < 9; i++) w[i] = prm(par, P_WARP + i);
    bool warped = flat && w[0] > 0.5f;
    #define PLAIN_RAY(px) flat_ray(((px) / dim - 0.5f) * window, centre, fc, fs)
    #define FLAT_RAY(px) (warped ? bend(PLAIN_RAY(px), m, w) : PLAIN_RAY(px))
    float2 mid = convert_float2(xy) + 0.5f;
    float3 probe = flat ? FLAT_RAY(mid) : screen_ray(mid, dim, proj, rh, d);
    bool masked = censor(&probe, (float2)(0.5f), flat, par);
    if (masked) ss = 4;
    float4 sum = (float4)(0.0f);
    for (int sy = 0; sy < ss; sy++) for (int sx = 0; sx < ss; sx++) {
        float2 sub = ((float2)(sx, sy) + 0.5f) / (float)ss, px = convert_float2(xy) + (masked ? 0.5f : sub);
        float3 v = flat ? FLAT_RAY(px) : screen_ray(px, dim, proj, rh, d);
        if (masked) censor(&v, sub, flat, par);
        if (flat) {
            sum += cubic(img, LIN, (v.xy / v.z) / (float2)(1.0f, tall) + 0.5f);
            continue;
        }
        float3 b = steady(turn(v, m), still);
        float2 uv = (float2)(atan2(b.x, b.z) / (2.0f * M_PI_F) + 0.5f, asin(clamp(b.y, -1.0f, 1.0f)) / M_PI_F + 0.5f);
        sum += cubic(img, LINX, uv);
    }
    put(dst, xy, grade(sum / (float)(ss * ss), luma, mid / dim, par), prm(par, P_DITHER));
}

/* ================= warna sesudah gambar jadi =================
 * Rumusnya kembar dengan TONE di web/src/engine/shaders.ts dan shared/{color,mask}.ts: ubah bersamaan.
 *
 * Menghitung merah, hijau, biru butuh terang dan warna sekaligus, padahal FFmpeg menjalankan kernel per plane dan hanya memberi plane
 * yang bernomor sama dari tiap masukan. Karena itu Y, U, dan V masuk sebagai tiga gambar abu-abu, dan hasilnya satu gambar abu-abu
 * setinggi 1,5 kali: Y di atas, U di kiri bawah, V di kanan bawah. Tata letak parameter: server/lib/grading.ts.
 */
#define C_MODE     0   /* sama dengan P_PROJ */
#define C_RHALF    1
#define C_LENS     2
#define C_FLAT     3   /* lebar, tinggi, pusat x, y, cos, sin */
#define C_GRADE    9   /* exposure contrast saturation temperature tint highlights shadows fade vignette */
#define C_LATE    18   /* 1 = grade dikerjakan di sini (rekaman log) */
#define C_EDGE    19   /* tepi gelap dari warna seluruh video */
#define C_TABLES  20   /* 3 x (baris awal, ukuran): log, klip, seluruh video; ukuran 0 = tidak dipakai */
#define C_BITS    26
#define C_COUNT   27
#define C_MASKS   32
#define MASK_N    32
#define C_WARP   224   /* pembengkokan gambar biasa, 9 angka seperti P_WARP; sesudahnya 9 angka putaran bidangnya */
#define M_ALL     3
#define M_LINE    2
#define M_BOX     1

__constant sampler_t FLATLIN = CLK_NORMALIZED_COORDS_FALSE | CLK_ADDRESS_CLAMP_TO_EDGE | CLK_FILTER_LINEAR;

static float3 to_yuv(float3 c) { float y = dot(c, (float3)(0.2126f, 0.7152f, 0.0722f)); return (float3)(y, (c.z - y) / 1.8556f, (c.x - y) / 1.5748f); }
static float3 to_rgb(float3 k) {
    float r = k.x + 1.5748f * k.z, b = k.x + 1.8556f * k.y;
    return clamp((float3)(r, (k.x - 0.2126f * r - 0.0722f * b) / 0.7152f, b), 0.0f, 1.0f);
}
/* Tabel 3D disimpan sebagai n lembar n x n berjajar ke kanan. */
static float3 table(__read_only image2d_t t, float3 c, float row, float n) {
    float3 p = clamp(c, 0.0f, 1.0f) * (n - 1.0f);
    float z = min(n - 2.0f, floor(p.z)), y = row + p.y + 0.5f;
    return mix(read_imagef(t, FLATLIN, (float2)(z * n + p.x + 0.5f, y)).xyz, read_imagef(t, FLATLIN, (float2)((z + 1.0f) * n + p.x + 0.5f, y)).xyz, p.z - z);
}
static float2 basic(float3 e, float2 lift, float y) {
    y = clamp((y * e.x - 0.5f) * e.y + 0.5f, 0.0f, 1.0f);
    y += (lift.y > 0.0f ? 1.6f : 0.9f) * lift.y * y * (1.0f - y) * (1.0f - y);
    y += (lift.x > 0.0f ? 0.9f : 1.6f) * lift.x * y * y * (1.0f - y);
    return (float2)(y, e.x * e.y * e.z);
}
static float ramp(float lo, float hi, float x) { float u = clamp((x - lo) / (hi - lo), 0.0f, 1.0f); return u * u * (3.0f - 2.0f * u); }

static float area(__read_only image2d_t p, int o, float3 v, bool flat) {
    float shape = prm(p, o);
    if (shape > 2.5f) return 1.0f;
    float3 c = (float3)(prm(p, o + 1), prm(p, o + 2), prm(p, o + 3)), r = (float3)(prm(p, o + 4), prm(p, o + 5), prm(p, o + 6));
    float a = prm(p, o + 7), b = prm(p, o + 8), f = prm(p, o + 9);
    if (shape > 1.5f) return ramp(-b, b, (flat ? dot(v.xy, r.xy) : asin(clamp(dot(v, r), -1.0f, 1.0f))) - a);
    float2 q;
    if (flat) { float2 d = v.xy - c.xy; q = (float2)(d.x * r.x + d.y * r.y, d.y * r.x - d.x * r.y); }
    else {
        q = (float2)(dot(v, r), dot(v, cross(c, r)));
        float n = length(q);
        if (n > 1e-6f) q *= acos(clamp(dot(v, c), -1.0f, 1.0f)) / n;
    }
    if (shape > 0.5f) return ramp(0.0f, f, a - fabs(q.x)) * ramp(0.0f, f, b - fabs(q.y));
    return ramp(0.0f, f, (1.0f - length(q / (float2)(a, b))) * min(a, b));
}
static float picked(__read_only image2d_t p, int o, float3 c) {
    if (prm(p, o + 12) < 0.5f) return 1.0f;
    float top = max(c.x, max(c.y, c.z)), chroma = top - min(c.x, min(c.y, c.z)), light = to_yuv(c).x, sat = 0.0f, hue = 0.0f;
    if (chroma >= 1e-5f) {
        hue = top == c.x ? (c.y - c.z) / chroma * 60.0f : top == c.y ? 120.0f + (c.z - c.x) / chroma * 60.0f : 240.0f + (c.x - c.y) / chroma * 60.0f;
        sat = chroma / max(top, 1e-4f);
    }
    float range = prm(p, o + 14), w = 1.0f, s = prm(p, o + 18), lo = prm(p, o + 16), hi = prm(p, o + 17);
    if (range < 179.5f) w = (1.0f - ramp(range, range + prm(p, o + 15), fabs(fmod(hue - prm(p, o + 13) + 900.0f, 360.0f) - 180.0f))) * ramp(0.015f, 0.05f, chroma);
    w *= ramp(lo - s, lo, sat) * (1.0f - ramp(hi, hi + s, sat));
    lo = prm(p, o + 19); hi = prm(p, o + 20); s = prm(p, o + 21);
    return w * ramp(lo - s, lo, light) * (1.0f - ramp(hi, hi + s, light));
}
static float3 masks(__read_only image2d_t p, float3 c, float3 v, bool flat) {
    int n = (int)prm(p, C_COUNT);
    for (int i = 0; i < n; i++) {
        int o = C_MASKS + i * MASK_N;
        float w = area(p, o, v, flat);
        if (w > 0.0f) w *= picked(p, o, c);
        if (prm(p, o + 10) > 0.5f) w = 1.0f - w;
        w *= prm(p, o + 11);
        if (w <= 0.0f) continue;
        float3 k = to_yuv(c);
        float2 y = basic((float3)(prm(p, o + 22), prm(p, o + 23), prm(p, o + 24)), (float2)(prm(p, o + 27), prm(p, o + 28)), k.x);
        float t = prm(p, o + 25), g = prm(p, o + 26), co = prm(p, o + 29), si = prm(p, o + 30);
        float2 uv = clamp(k.yz * y.y + (float2)(-0.06f * t + 0.03f * g, 0.06f * t + 0.03f * g), -0.5f, 0.5f);
        c = mix(c, to_rgb((float3)(y.x, co * uv.x - si * uv.y, si * uv.x + co * uv.y)), w);
    }
    return c;
}
static float vignette(float amount, float2 at) { return 1.0f - 0.8f * amount * smoothstep(0.35f, 1.0f, length(at - 0.5f) * 1.41421356f); }

/* k = Y, U, V (0..1 dan -0,5..0,5); v = arah atau letak pada gambar sumber untuk area. */
static float3 toned(float3 k, float3 v, float2 at, bool flat, __read_only image2d_t p, __read_only image2d_t lut) {
    float3 c = to_rgb(k);
    if (prm(p, C_TABLES + 1) > 0.5f) c = table(lut, c, prm(p, C_TABLES), prm(p, C_TABLES + 1));
    if (prm(p, C_LATE) > 0.5f) {
        k = to_yuv(c);
        float t = prm(p, C_GRADE + 3), g = prm(p, C_GRADE + 4), fade = prm(p, C_GRADE + 7), edge = vignette(prm(p, C_GRADE + 8), at);
        float2 y = basic((float3)(prm(p, C_GRADE), prm(p, C_GRADE + 1), prm(p, C_GRADE + 2)), (float2)(prm(p, C_GRADE + 5), prm(p, C_GRADE + 6)), k.x);
        float2 uv = clamp((k.yz * y.y + (float2)(-0.06f * t + 0.03f * g, 0.06f * t + 0.03f * g)) * ((1.0f - 0.2f * fade) * edge), -0.5f, 0.5f);
        c = to_rgb((float3)((y.x * (1.0f - 0.2f * fade) + 0.1f * fade) * edge, uv));
    }
    if (prm(p, C_TABLES + 3) > 0.5f) c = table(lut, c, prm(p, C_TABLES + 2), prm(p, C_TABLES + 3));
    c = masks(p, c, v, flat);
    if (prm(p, C_TABLES + 5) > 0.5f) c = table(lut, c, prm(p, C_TABLES + 4), prm(p, C_TABLES + 5));
    return c * vignette(prm(p, C_EDGE), at);
}

/* Titik gambar yang sedang dihitung pada hasil setinggi 1,5 kali; part 0 = Y, 1 = U, 2 = V. */
#define LOAD_PACKED                                                                  \
    int2 xy = (int2)(get_global_id(0), get_global_id(1)), whole = get_image_dim(dst); \
    int2 size = (int2)(whole.x, whole.y / 3 * 2), cell = xy;                          \
    int part = 0;                                                                     \
    float2 dim = convert_float2(size);                                                \
    if (xy.y >= size.y) {                                                             \
        cell.y -= size.y; dim *= 0.5f;                                                \
        part = xy.x < size.x / 2 ? 1 : 2;                                             \
        if (part == 2) cell.x -= size.x / 2;                                          \
    }                                                                                 \
    float2 px = convert_float2(cell) + 0.5f, at = px / dim;                           \
    float mode = prm(tone, C_MODE), rh = prm(tone, C_RHALF), d = prm(tone, C_LENS);   \
    bool flat = mode > 1.5f;                                                          \
    float2 window = (float2)(prm(tone, C_FLAT), prm(tone, C_FLAT + 1)), centre = (float2)(prm(tone, C_FLAT + 2), prm(tone, C_FLAT + 3)); \
    float fc = prm(tone, C_FLAT + 4), fs = prm(tone, C_FLAT + 5);

static void put_part(__write_only image2d_t dst, int2 xy, int part, float3 c, float bits) {
    float3 k = to_yuv(c);
    float v = part == 0 ? k.x * (219.0f / 255.0f) + 16.0f / 255.0f : (part == 1 ? k.y : k.z) * (224.0f / 255.0f) + 128.0f / 255.0f;
    put(dst, xy, (float4)(v, 0.0f, 0.0f, 1.0f), bits);
}

/* Gambar yang sudah jadi (sesudah efek atau buram gerak). */
__kernel void tone_frame(__write_only image2d_t dst, unsigned int index, __read_only image2d_t kind, __read_only image2d_t iy, __read_only image2d_t iu, __read_only image2d_t iv,
                         __read_only image2d_t tone, __read_only image2d_t lut) {
    LOAD_PACKED
    float s = SCALE_IN(iy);
    float3 k = (float3)((read_imagef(iy, LIN, at).x * s - 16.0f / 255.0f) * (255.0f / 219.0f),
                        ((float2)(read_imagef(iu, LIN, at).x, read_imagef(iv, LIN, at).x) * s - 128.0f / 255.0f) * (255.0f / 224.0f));
    float3 v = flat ? flat_ray((at - 0.5f) * window, centre, fc, fs) : screen_ray(px, dim, mode, rh, d);
    if (flat && prm(tone, C_WARP) > 0.5f) {
        float w[9], m[9];
        for (int i = 0; i < 9; i++) { w[i] = prm(tone, C_WARP + i); m[i] = prm(tone, C_WARP + 9 + i); }
        v = bend(v, m, w);
    }
    put_part(dst, xy, part, toned(k, v, at, flat, tone, lut), prm(tone, C_BITS));
}

/*
 * Satu langkah dari rekaman asli ke warna akhir, tanpa gambar perantara: lebih cepat dan hemat memori untuk hasil 8K.
 * Hitungan arahnya sama dengan reframe_dual dan reframe_single.
 */
#define LOAD_VIEW2                                                            \
    float m[9], still[12];                                                    \
    for (int i = 0; i < 9; i++) m[i] = prm(par, P_ROT + i);                   \
    for (int i = 0; i < 12; i++) still[i] = prm(par, P_STEADY + i);           \
    bool full = prm(par, P_FULLRANGE) > 0.5f;                                 \
    int ss = (int)prm(par, P_SS);

static float3 video(float3 c, bool full) {
    return full ? (float3)(c.x, c.yz - 128.0f / 255.0f) : (float3)((c.x - 16.0f / 255.0f) * (255.0f / 219.0f), (c.yz - 128.0f / 255.0f) * (255.0f / 224.0f));
}
/* Bagian yang dihitung halus hanya plane yang sedang ditulis; sisanya cukup bilinear. */
static float3 three(__read_only image2d_t iy, __read_only image2d_t iu, __read_only image2d_t iv, sampler_t s, float2 uv, int part) {
    float k = SCALE_IN(iy);
    if (part == 0) return (float3)(cubic(iy, s, uv).x, (float2)(read_imagef(iu, s, uv).x, read_imagef(iv, s, uv).x) * k);
    return (float3)(read_imagef(iy, s, uv).x * k, cubic(iu, s, uv).x, cubic(iv, s, uv).x);
}

__kernel void tone_dual(__write_only image2d_t dst, unsigned int index, __read_only image2d_t kind,
                        __read_only image2d_t ay, __read_only image2d_t au, __read_only image2d_t av,
                        __read_only image2d_t by, __read_only image2d_t bu, __read_only image2d_t bv,
                        __read_only image2d_t par, __read_only image2d_t tone, __read_only image2d_t lut) {
    LOAD_PACKED
    LOAD_VIEW2
    float la[19], lb[19];
    for (int i = 0; i < 19; i++) { la[i] = prm(par, P_LENS_A + i); lb[i] = prm(par, P_LENS_B + i); }
    float seam = prm(par, P_SEAM), ga = prm(par, P_GAIN_A), gb = prm(par, P_GAIN_B), black = full ? 0.0f : 16.0f / 255.0f;
    float3 mid = screen_ray(px, dim, mode, rh, d), probe = mid, sum = (float3)(0.0f);
    bool masked = censor(&probe, (float2)(0.5f), false, par);
    if (masked) ss = 4;
    for (int sy = 0; sy < ss; sy++) for (int sx = 0; sx < ss; sx++) {
        float2 sub = ((float2)(sx, sy) + 0.5f) / (float)ss;
        float3 v = masked ? mid : screen_ray(convert_float2(cell) + sub, dim, mode, rh, d);
        if (masked) censor(&v, sub, false, par);
        float3 b = steady(turn(v, m), still);
        float th = acos(clamp(b.z, -1.0f, 1.0f)), off = th - 0.5f * M_PI_F, w = 1.0f - smoothstep(0.0f, 0.55f, fabs(off)), warp = 0.0f;
        if (w > 0.0f) {
            float a = (atan2(b.y, b.x) / (2.0f * M_PI_F) + 1.0f) * TABLE_N;
            int i0 = (int)floor(a);
            warp = 0.5f * w * mix(prm(par, P_TABLE + i0 % TABLE_N), prm(par, P_TABLE + (i0 + 1) % TABLE_N), a - floor(a));
        }
        float2 dir = fast_length(b.xy) > 1e-6f ? normalize(b.xy) : (float2)(1.0f, 0.0f);
        float wa = 1.0f - smoothstep(-seam, seam, off);
        float3 c = (float3)(0.0f);
        if (wa > 0.0f) { float t = th - warp; float3 s = three(ay, au, av, LIN, lens_uv((float3)(dir * sin(t), cos(t)), la), part); s.x = (s.x - black) * ga + black; c += s * wa; }
        if (wa < 1.0f) { float t = th + warp; float3 s = three(by, bu, bv, LIN, lens_uv((float3)(dir * sin(t), cos(t)), lb), part); s.x = (s.x - black) * gb + black; c += s * (1.0f - wa); }
        sum += c;
    }
    put_part(dst, xy, part, toned(video(sum / (float)(ss * ss), full), mid, at, false, tone, lut), prm(tone, C_BITS));
}

__kernel void tone_single(__write_only image2d_t dst, unsigned int index, __read_only image2d_t kind,
                          __read_only image2d_t iy, __read_only image2d_t iu, __read_only image2d_t iv,
                          __read_only image2d_t par, __read_only image2d_t tone, __read_only image2d_t lut) {
    LOAD_PACKED
    LOAD_VIEW2
    float tall = (float)get_image_height(iy) / (float)get_image_width(iy), w[9];
    for (int i = 0; i < 9; i++) w[i] = prm(par, P_WARP + i);
    bool warped = flat && w[0] > 0.5f;
    float3 mid = flat ? FLAT_RAY(px) : screen_ray(px, dim, mode, rh, d), probe = mid, sum = (float3)(0.0f);
    bool masked = censor(&probe, (float2)(0.5f), flat, par);
    if (masked) ss = 4;
    for (int sy = 0; sy < ss; sy++) for (int sx = 0; sx < ss; sx++) {
        float2 sub = ((float2)(sx, sy) + 0.5f) / (float)ss, q = convert_float2(cell) + sub;
        float3 v = masked ? mid : flat ? FLAT_RAY(q) : screen_ray(q, dim, mode, rh, d);
        if (masked) censor(&v, sub, flat, par);
        if (flat) { sum += three(iy, iu, iv, LIN, (v.xy / v.z) / (float2)(1.0f, tall) + 0.5f, part); continue; }
        float3 b = steady(turn(v, m), still);
        sum += three(iy, iu, iv, LINX, (float2)(atan2(b.x, b.z) / (2.0f * M_PI_F) + 0.5f, asin(clamp(b.y, -1.0f, 1.0f)) / M_PI_F + 0.5f), part);
    }
    put_part(dst, xy, part, toned(video(sum / (float)(ss * ss), full), mid, at, flat, tone, lut), prm(tone, C_BITS));
}
