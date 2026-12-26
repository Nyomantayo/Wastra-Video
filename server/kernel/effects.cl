/*
 * effects.cl - transisi dan efek gambar.
 *
 * Untuk hasil 360 (E_PANO) semua perpindahan dihitung sebagai putaran atau pembesaran di permukaan bola,
 * jadi tidak pernah ada garis sambungan di belakang penonton atau di atas dan bawahnya.
 * Rumusnya kembar dengan MIX_FS dan FX_FS di web/src/engine/shaders.ts: ubah keduanya bersamaan.
 * Kernel dijalankan sekali per plane (Y lalu UV). Tata letak parameter: server/lib/graph.ts.
 */
#define E_PANO   0
#define E_ASPECT 1   /* lebar / tinggi */
#define E_KIND   2   /* transisi: nomor urut pada TRANSITIONS */
#define E_P      3   /* transisi: 0 .. 1 */
#define F_BLUR   2
#define F_GLOW   3
#define F_SPLIT  4
#define F_GRAIN  5
#define F_GLITCH 6
#define F_SHAKE  7
#define F_TIME   8   /* detik sejak klip mulai */
#define F_FRAME  9

#define K_CIRCLE 8
#define K_ZOOM   9
#define K_BLUR   10
#define K_WHIPL  11
#define K_WHIPR  12
#define K_SPIN   13
#define K_ZBLUR  14
#define K_GLITCH 15
#define K_LEAK   16
#define K_PUSHL  17
#define K_PUSHR  18
#define K_PUSHU  19
#define K_PUSHD  20
#define K_SWIRL  21
#define K_FLASH  22
#define K_PAGE   23
#define K_BLOCKS 24
#define K_DIAG   25
#define K_INK    26
#define K_RIPPLE 27
#define K_BURN   28
#define K_BLINDS 29
#define K_PIXEL  30
#define K_WEAVE  31
#define K_STAR   32

__constant sampler_t MIRROR = CLK_NORMALIZED_COORDS_TRUE | CLK_ADDRESS_MIRRORED_REPEAT | CLK_FILTER_LINEAR;
__constant sampler_t WRAP = CLK_NORMALIZED_COORDS_TRUE | CLK_ADDRESS_REPEAT | CLK_FILTER_LINEAR;
__constant sampler_t NEAR = CLK_NORMALIZED_COORDS_FALSE | CLK_ADDRESS_CLAMP_TO_EDGE | CLK_FILTER_NEAREST;

/* Hitungan memakai skala 8-bit; gambar 16-bit menyimpan kode 8-bit x 256 (lihat reframe.cl). */
#define SCALE_IN(img) (get_image_channel_data_type(img) == CLK_UNORM_INT16 ? 65535.0f / 65280.0f : 1.0f)
#define SCALE_OUT(img) (get_image_channel_data_type(img) == CLK_UNORM_INT16 ? 65280.0f / 65535.0f : 1.0f)

static float prm(__read_only image2d_t p, int i) { return read_imagef(p, NEAR, (int2)(i, 0)).x; }

static uint mixbits(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }
static float rnd(uint a, uint b) { return (float)(mixbits(a * 73856093U ^ b * 19349663U) >> 8) / 16777216.0f; }

static float3 dir_of(float2 uv) {
    float lon = (uv.x - 0.5f) * 2.0f * M_PI_F, lat = (uv.y - 0.5f) * M_PI_F;
    return (float3)(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
}
static float2 uv_of(float3 v) { return (float2)(atan2(v.x, v.z) / (2.0f * M_PI_F) + 0.5f, asin(clamp(v.y, -1.0f, 1.0f)) / M_PI_F + 0.5f); }

static float4 tap(__read_only image2d_t img, float2 uv, bool pano) {
    if (!pano) return read_imagef(img, MIRROR, uv) * SCALE_IN(img);
    return read_imagef(img, WRAP, (float2)(uv.x, clamp(uv.y, 0.0005f, 0.9995f))) * SCALE_IN(img);
}
/* Geser sejauh o; satuan tinggi gambar (datar) atau setengah putaran (bola). */
static float2 nudge(float2 uv, float2 o, bool pano, float aspect) {
    if (!pano) return uv + (float2)(o.x / aspect, o.y);
    float3 v = dir_of(uv), r = fabs(v.y) > 0.999f ? (float3)(1.0f, 0.0f, 0.0f) : normalize((float3)(v.z, 0.0f, -v.x)), u = cross(v, r);
    return uv_of(normalize(v + (r * o.x + u * o.y) * M_PI_F));
}
static float2 spin(float2 uv, float a, bool pano, float aspect) {
    float c = cos(a), s = sin(a);
    if (pano) { float3 v = dir_of(uv); return uv_of((float3)(c * v.x - s * v.y, s * v.x + c * v.y, v.z)); }
    float2 q = (uv - 0.5f) * (float2)(aspect, 1.0f);
    return (float2)((c * q.x - s * q.y) / aspect, s * q.x + c * q.y) + 0.5f;
}
/* k < 1 = mendekat. Di bola: pembesaran stereografik (Mobius), arah depan tetap di tengah. */
static float2 zoom(float2 uv, float k, bool pano) {
    if (!pano) return (uv - 0.5f) * k + 0.5f;
    float3 v = dir_of(uv);
    float2 q = v.xy / (1.0f + v.z + 1e-4f) * k;
    float d = 1.0f + dot(q, q);
    return uv_of((float3)(2.0f * q / d, (2.0f - d) / d));
}
#define GOLDEN 2.39996323f
static float2 disc(int i, int n) { float r = sqrt(((float)i + 0.5f) / (float)n), a = (float)i * GOLDEN; return r * (float2)(cos(a), sin(a)); }

/* Derau halus 3D, 0..1. Dihitung pada arah pandang di bola, jadi tidak punya sambungan. */
static float lump(int3 i) { return rnd((uint)(i.x + 512) + 1031U * (uint)(i.y + 512), (uint)(i.z + 512)); }
static float cloud1(float3 q) {
    float3 f = floor(q), t = q - f;
    int3 i = convert_int3(f);
    t = t * t * (3.0f - 2.0f * t);
    float a = mix(mix(lump(i), lump(i + (int3)(1, 0, 0)), t.x), mix(lump(i + (int3)(0, 1, 0)), lump(i + (int3)(1, 1, 0)), t.x), t.y);
    float b = mix(mix(lump(i + (int3)(0, 0, 1)), lump(i + (int3)(1, 0, 1)), t.x), mix(lump(i + (int3)(0, 1, 1)), lump(i + (int3)(1, 1, 1)), t.x), t.y);
    return mix(a, b, t.z);
}
static float cloud(float3 q) { return (cloud1(q) * 4.0f + cloud1(q * 2.03f + 7.0f) * 2.0f + cloud1(q * 4.1f + 19.0f)) / 7.0f; }
static float unit(float x) { return clamp(x, 0.0f, 1.0f); }
static float frac(float x) { return x - floor(x); }

__kernel void transition(__write_only image2d_t dst, unsigned int index, __read_only image2d_t a, __read_only image2d_t b, __read_only image2d_t par) {
    int2 xy = (int2)(get_global_id(0), get_global_id(1));
    float2 uv = (convert_float2(xy) + 0.5f) / convert_float2(get_image_dim(dst));
    bool luma = get_image_channel_order(dst) == CLK_R, pano = prm(par, E_PANO) > 0.5f;
    float aspect = prm(par, E_ASPECT), p = prm(par, E_P);
    int kind = (int)prm(par, E_KIND);
    float e = p * p * p * (p * (6.0f * p - 15.0f) + 10.0f), speed = 30.0f * p * p * (1.0f - p) * (1.0f - p), bump = sin(M_PI_F * p);
    float4 c = (float4)(0.0f);

    if (kind == K_BLUR) {
        float m = smoothstep(0.3f, 0.7f, p), r = 0.07f * bump;
        for (int i = 0; i < 96; i++) { float2 q = nudge(uv, disc(i, 96) * r, pano, aspect); c += mix(tap(a, q, pano), tap(b, q, pano), m); }
        c /= 96.0f;
    } else if (kind == K_WHIPL || kind == K_WHIPR) {
        float d = kind == K_WHIPL ? 0.6f : -0.6f, m = smoothstep(0.42f, 0.58f, p), len = d * speed * 0.16f;
        for (int i = 0; i < 24; i++) { float o = (((float)i + 0.5f) / 24.0f - 0.5f) * len; c += mix(tap(a, uv + (float2)(e * d + o, 0.0f), pano), tap(b, uv + (float2)((e - 1.0f) * d + o, 0.0f), pano), m); }
        c /= 24.0f;
    } else if (kind == K_SPIN) {
        float m = smoothstep(0.42f, 0.58f, p), len = speed * 0.22f;
        for (int i = 0; i < 24; i++) { float o = (((float)i + 0.5f) / 24.0f - 0.5f) * len; c += mix(tap(a, spin(uv, e * 1.57f + o, pano, aspect), pano), tap(b, spin(uv, (e - 1.0f) * 1.57f + o, pano, aspect), pano), m); }
        c /= 24.0f;
    } else if (kind == K_ZBLUR || kind == K_ZOOM) {
        float m = smoothstep(0.4f, 0.6f, p), len = speed * 0.2f;
        for (int i = 0; i < 24; i++) { float o = (((float)i + 0.5f) / 24.0f - 0.5f) * len; c += mix(tap(a, zoom(uv, exp(-e * 1.4f + o), pano), pano), tap(b, zoom(uv, exp((1.0f - e) * 1.0f + o), pano), pano), m); }
        c /= 24.0f;
    } else if (kind == K_GLITCH) {
        uint n = (uint)floor(p * 9.0f), row = (uint)floor(uv.y * 22.0f), wide = (uint)floor(uv.y * 7.0f);
        float o = rnd(row, n + 11U) > 0.55f ? (rnd(row, n + 37U) - 0.5f) * 0.22f * bump : 0.0f, s = 0.012f * bump;
        bool second = rnd(wide, n + 71U) < smoothstep(0.1f, 0.9f, p);
        float2 q = uv + (float2)(o, 0.0f);
        if (luma) c = second ? tap(b, q, pano) : tap(a, q, pano);
        else {
            float2 u = q + (float2)(s, 0.0f), v = q - (float2)(s, 0.0f);
            c = second ? (float4)(tap(b, u, pano).x, tap(b, v, pano).y, 0.0f, 1.0f) : (float4)(tap(a, u, pano).x, tap(a, v, pano).y, 0.0f, 1.0f);
        }
    } else if (kind == K_LEAK) {
        float x = -0.35f + 1.7f * p, d = uv.x - x + 0.12f * sin(uv.y * 5.0f + p * 3.0f);
        if (pano) d -= floor(d + 0.5f);
        float g = exp(-d * d / 0.09f) * bump;
        c = mix(tap(a, uv, pano), tap(b, uv, pano), smoothstep(0.3f, 0.7f, p));
        if (luma) c.x += (235.0f / 255.0f - c.x) * g * 0.92f;
        else c.xy = mix(c.xy, (float2)(0.36f, 0.66f), g * 0.85f);
    } else if (kind >= K_PUSHL && kind <= K_PUSHD) {
        /* Gambar lama didorong keluar. Pada bola: seluruh dunia berputar, karena di sana tidak ada tepi layar. */
        bool up = kind >= K_PUSHU;
        float way = kind == K_PUSHL || kind == K_PUSHU ? 1.0f : -1.0f, len = speed * (pano ? 0.08f : 0.13f), m = smoothstep(0.42f, 0.58f, p);
        for (int i = 0; i < 24; i++) {
            float o = (((float)i + 0.5f) / 24.0f - 0.5f) * len;
            if (pano) {
                float2 qa, qb;
                if (up) {
                    float3 v = dir_of(uv);
                    float x = way * (e * M_PI_F + o * 3.0f), y = x - way * M_PI_F;
                    qa = uv_of((float3)(v.x, cos(x) * v.y + sin(x) * v.z, cos(x) * v.z - sin(x) * v.y));
                    qb = uv_of((float3)(v.x, cos(y) * v.y + sin(y) * v.z, cos(y) * v.z - sin(y) * v.y));
                } else { qa = uv + (float2)(way * (e * 0.5f + o), 0.0f); qb = uv + (float2)(way * ((e - 1.0f) * 0.5f + o), 0.0f); }
                c += mix(tap(a, qa, pano), tap(b, qb, pano), m);
            } else {
                float x = (up ? uv.y : uv.x) + way * (e + o), y = x - way;
                bool first = way > 0.0f ? x < 1.0f : x >= 0.0f;
                float2 q = up ? (float2)(uv.x, first ? x : y) : (float2)(first ? x : y, uv.y);
                c += first ? tap(a, q, pano) : tap(b, q, pano);
            }
        }
        c /= 24.0f;
    } else if (kind >= K_SWIRL) {
        /* v = arah pandang atau letak di layar, r = jarak dari tengah 0..1, m = bagian gambar baru, dark/g = digelapkan/disinari, hue = warna sinarnya (Y, U, V) */
        float3 v = pano ? dir_of(uv) : (float3)((uv.x - 0.5f) * aspect, uv.y - 0.5f, 0.0f), hue = (float3)(1.0f, 0.0f, 0.0f);
        float r = pano ? acos(clamp(v.z, -1.0f, 1.0f)) / M_PI_F : length(v.xy) / (0.5f * sqrt(aspect * aspect + 1.0f)), m = 0.0f, dark = 0.0f, g = 0.0f;
        float2 qa = uv, qb = uv;
        if (kind == K_SWIRL) {
            float k = unit(1.0f - r);
            m = smoothstep(0.35f, 0.65f, p); qa = spin(uv, 9.0f * e * k * k, pano, aspect); qb = spin(uv, -9.0f * (1.0f - e) * k * k, pano, aspect);
        } else if (kind == K_FLASH) {
            float d = (p - 0.5f) / 0.16f;
            m = p < 0.5f ? 0.0f : 1.0f; g = exp(-d * d); qa = qb = zoom(uv, 1.0f - 0.1f * bump, pano);
        } else if (kind == K_PAGE) {
            /* Lembar kertas melengkung mengelilingi tabung yang bergerak dari kanan ke kiri. */
            float R = 0.09f, f = 1.0f - e * (1.0f + R + 0.12f), x = uv.x, d = x - f, s;
            m = 1.0f;
            if (d > R) dark = 0.45f * exp(-(d - R) / 0.05f) * smoothstep(0.0f, 0.1f, 1.0f - f);
            else if (d >= 0.0f) {
                float t = asin(d / R);
                s = f + R * (M_PI_F - t);
                if (s <= 1.0f) { m = 0.0f; qa.x = s; g = 0.72f; dark = 0.35f * d / R; }
                else if (f + R * t <= 1.0f) { m = 0.0f; qa.x = f + R * t; dark = 0.3f * d / R; }
                else dark = 0.45f * smoothstep(0.0f, 0.1f, 1.0f - f);
            } else {
                s = f + M_PI_F * R - d;
                m = 0.0f;
                if (s <= 1.0f) { qa.x = s; g = 0.72f; } else dark = 0.35f * exp(-(s - 1.0f) / 0.04f) * smoothstep(0.0f, 0.1f, 1.0f - f);
            }
            hue.x = 0.93f;
        } else if (kind == K_BLOCKS) {
            float2 n = (float2)(floor(aspect * 8.0f + 0.5f), 8.0f), w = uv * n, i = min(floor(w), n - 1.0f), l = fabs(w - i - 0.5f) * 2.0f;
            float k = unit((p - 0.62f * rnd((uint)i.x + 40U, (uint)i.y + 9U)) / 0.38f);
            m = max(l.x, l.y) <= k * 1.001f && k > 0.0f ? 1.0f : 0.0f;
        } else if (kind == K_DIAG) {
            float t = pano ? (v.x + v.y) * 0.35355f + 0.5f : (uv.x + uv.y) * 0.5f, k = unit(p * 1.8f - t * 0.8f), s = frac(t * 9.0f);
            m = smoothstep(0.0f, 0.03f, k * 1.03f - s); dark = 0.35f * (1.0f - m) * smoothstep(-0.18f, 0.0f, k - s) * step(0.001f, k);
        } else if (kind == K_INK || kind == K_BURN) {
            float n = cloud(pano ? v * 2.6f + 3.0f : (float3)(v.xy * 4.2f, 0.0f) + 3.0f), z = kind == K_INK ? 0.62f * n + 0.55f * r : n * 0.8f + (pano ? 0.5f + 0.5f * v.z : 1.0f - uv.y) * 0.3f, k = -0.08f + 1.22f * p, d = z - k;
            m = 1.0f - smoothstep(-0.02f, 0.02f, d);
            if (kind == K_INK) dark = 0.75f * exp(-d * d / 0.0025f) * smoothstep(0.0f, 0.12f, p) * smoothstep(0.0f, 0.12f, 1.0f - p);
            else { hue = (float3)(0.62f, -0.27f, 0.27f); g = exp(-d * d / 0.0006f); dark = 0.85f * (1.0f - m) * exp(-d / 0.07f); }
        } else if (kind == K_RIPPLE) {
            float k = 1.0f + 0.22f * bump * sin(r * 34.0f - p * 26.0f) * (1.0f - 0.6f * r);
            m = smoothstep(-0.12f, 0.12f, p * 1.3f - 0.15f - r); qa = qb = zoom(uv, k, pano);
        } else if (kind == K_BLINDS) m = frac(uv.y * 10.0f) < unit(p * 1.6f - uv.y * 0.6f) ? 1.0f : 0.0f;
        else if (kind == K_PIXEL) {
            float cell = 0.004f + 0.09f * bump * bump;
            float2 n = max((float2)(floor(aspect / cell), floor(1.0f / cell)), 2.0f);
            m = smoothstep(0.4f, 0.6f, p); qa = qb = (floor(uv * n) + 0.5f) / n;
        } else if (kind == K_WEAVE) {
            /* Belah ketupat bertangga seperti tenun ikat, terbuka dari tengah layar. */
            float2 w = uv * (float2)(floor(aspect * 5.0f + 0.5f), 5.0f), i = floor(w), l = fabs(floor((w - i) * 14.0f) - 6.5f) / 14.0f;
            float d = l.x + l.y, odd = frac((i.x + i.y) * 0.5f) > 0.25f ? 1.0f - d : d, k = unit(p * 1.7f - r * 0.7f);
            m = odd < k * 1.02f && k > 0.0f ? 1.0f : 0.0f;
        } else {
            float t = atan2(v.y, v.x), s = r * (1.0f + 0.42f * cos(5.0f * (t + 1.5708f) + M_PI_F - p * 2.0f)), k = p * p * 1.75f;
            m = 1.0f - smoothstep(-0.006f, 0.006f, s - k); g = 0.9f * exp(-(s - k) * (s - k) / 0.0002f) * step(0.004f, p);
        }
        c = mix(tap(a, qa, pano), tap(b, qb, pano), m);
        if (luma) c.x = mix(16.0f + (c.x * 255.0f - 16.0f) * (1.0f - dark), 16.0f + 219.0f * hue.x, g) / 255.0f;
        else c.xy = mix(128.0f + (c.xy * 255.0f - 128.0f) * (1.0f - dark), 128.0f + 224.0f * hue.yz, g) / 255.0f;
    } else {
        /* K_CIRCLE pada bola: lingkaran membesar dari arah depan */
        float s = acos(clamp(dir_of(uv).z, -1.0f, 1.0f)) / M_PI_F + (0.5f - p) * 3.0f;
        c = mix(tap(b, uv, pano), tap(a, uv, pano), smoothstep(0.0f, 1.0f, s));
    }
    write_imagef(dst, xy, c * SCALE_OUT(dst));
}

__kernel void fx(__write_only image2d_t dst, unsigned int index, __read_only image2d_t img, __read_only image2d_t par) {
    int2 xy = (int2)(get_global_id(0), get_global_id(1));
    float2 dim = convert_float2(get_image_dim(dst)), uv = (convert_float2(xy) + 0.5f) / dim;
    bool luma = get_image_channel_order(dst) == CLK_R, pano = prm(par, E_PANO) > 0.5f;
    float aspect = prm(par, E_ASPECT), t = prm(par, F_TIME);
    float blur = prm(par, F_BLUR), glow = prm(par, F_GLOW), glitch = prm(par, F_GLITCH), shake = prm(par, F_SHAKE), split = 0.006f * prm(par, F_SPLIT);
    if (shake > 0.0f && !pano) {
        float2 o = (float2)(sin(t * 23.0f) + sin(t * 37.0f + 1.3f), sin(t * 29.0f + 0.7f) + sin(t * 41.0f + 2.1f)) * 0.008f * shake;
        uv = spin((uv - 0.5f) * (1.0f - 0.075f * shake) + 0.5f + o, sin(t * 19.0f) * 0.012f * shake, false, aspect);
    }
    if (glitch > 0.0f) {
        uint n = (uint)floor(t * 11.0f + 0.001f);
        if (rnd(n / 3U, 5U) < 0.25f + 0.5f * glitch) {
            uint row = (uint)floor(uv.y * (8.0f + floor(rnd(n, 3U) * 24.0f)));
            if (rnd(row, n + 17U) > 0.72f) uv.x += (rnd(row, n + 29U) - 0.5f) * 0.16f * glitch;
            split += 0.01f * glitch * rnd(n, 41U);
        }
    }
    float2 shift = luma ? (float2)(0.0f) : (float2)(split, 0.0f);
    #define PIX(q) (luma ? tap(img, (q), pano) : (float4)(tap(img, (q) + shift, pano).x, tap(img, (q) - shift, pano).y, 0.0f, 1.0f))
    float4 c;
    if (blur > 0.0f) {
        c = (float4)(0.0f);
        for (int i = 0; i < 96; i++) c += PIX(nudge(uv, disc(i, 96) * 0.05f * blur, pano, aspect));
        c /= 96.0f;
    } else c = PIX(uv);
    if (glow > 0.0f) {
        float4 g = (float4)(0.0f);
        for (int i = 0; i < 40; i++) {
            float4 s = tap(img, nudge(uv, disc(i, 40) * 0.07f, pano, aspect), pano);
            if (luma) { float y = clamp((s.x - 16.0f / 255.0f) * (255.0f / 219.0f), 0.0f, 1.0f); s.x = y * smoothstep(0.45f, 0.95f, y); }
            g += s;
        }
        g /= 40.0f;
        if (luma) { float y = (c.x - 16.0f / 255.0f) * (255.0f / 219.0f); y = 1.0f - (1.0f - y) * (1.0f - clamp(g.x * 0.9f * glow, 0.0f, 1.0f)); c.x = y * (219.0f / 255.0f) + 16.0f / 255.0f; }
        else c.xy = mix(c.xy, g.xy, 0.3f * glow);
    }
    float grain = prm(par, F_GRAIN);
    if (luma && grain > 0.0f) {
        float cell = max(1.0f, dim.y / 1080.0f), y = c.x;
        uint gx = (uint)(xy.x / cell), gy = (uint)(xy.y / cell), f = (uint)prm(par, F_FRAME);
        c.x += (rnd(gx + gy * 8192U, f) + rnd(gx + gy * 8192U, f + 7919U) - 1.0f) * 0.13f * grain * (1.0f - 0.6f * fabs(2.0f * y - 1.0f));
    }
    write_imagef(dst, xy, c * SCALE_OUT(dst));
}
