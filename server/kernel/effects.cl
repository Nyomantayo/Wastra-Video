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
