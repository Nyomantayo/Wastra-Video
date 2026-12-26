/*
 * compose.cl - menempelkan satu lapisan (teks, gambar, teks otomatis, video kecil) di atas gambar dasar.
 *
 * Lapisan diletakkan pada "layar" berukuran L_VW x L_VH piksel. Untuk hasil biasa layar itu adalah
 * kanvasnya; untuk hasil 360 layar itu bidang datar yang melayang di arah L_C, jadi tulisan tetap
 * lurus saat ditonton. Posisi boleh pecahan piksel sehingga lapisan yang mengikuti objek bergerak halus.
 * Tata letak parameter harus sama dengan server/lib/graph.ts (Graph.layerRow).
 */
#define L_PANO   0
#define L_ALPHA  1
#define L_X      2   /* pojok kiri atas, piksel layar */
#define L_Y      3
#define L_W      4
#define L_H      5
#define L_VW     6
#define L_VH     7
#define L_RADIUS 8   /* sudut membulat, piksel layar (video kecil) */
#define L_BORDER 9   /* tebal garis tepi */
#define L_COLOR 10   /* 3: warna garis tepi Y, U, V (0..1, rentang terbatas) */
#define L_C     13   /* 3: arah tengah layar (hasil 360) */
#define L_R     16   /* 3: arah kanan layar */
#define L_TAN   19   /* tan(setengah lebar layar) */
#define L_COS   20   /* putaran lapisan terhadap titik tengahnya */
#define L_SIN   21
#define L_SOFT  22   /* lebar tepi yang memudar ke dalam, piksel layar (video kecil) */
#define L_BLUR  23   /* simpangan baku buram, piksel layar */
#define L_FROM  24   /* bagian lebar yang tampil: dari .. sampai (0..1) */
#define L_TO    25
#define L_FLIPX 26   /* 1 = dicerminkan */
#define L_FLIPY 27
#define L_BLEND 28   /* cara bercampur, urutan BLENDS di shared/project.ts; hanya pada gambar dasar RGB */
#define L_OUT   29   /* kegelapan di luar lubang sorotan */

__constant sampler_t LIN = CLK_NORMALIZED_COORDS_TRUE | CLK_ADDRESS_CLAMP_TO_EDGE | CLK_FILTER_LINEAR;
__constant sampler_t NEAR = CLK_NORMALIZED_COORDS_FALSE | CLK_ADDRESS_CLAMP_TO_EDGE | CLK_FILTER_NEAREST;

/* Hitungan memakai skala 8-bit; gambar yuv 16-bit menyimpan kode 8-bit x 256 (lihat reframe.cl), sedangkan RGB 16-bit memakai rentang penuh. */
#define DEEP(img) (get_image_channel_data_type(img) == CLK_UNORM_INT16 && !isRgb(get_image_channel_order(img)))
#define SCALE_IN(img) (DEEP(img) ? 65535.0f / 65280.0f : 1.0f)
#define SCALE_OUT(img) (DEEP(img) ? 65280.0f / 65535.0f : 1.0f)

static bool isRgb(int order) { return order == CLK_RGBA || order == CLK_BGRA; }
static float prm(__read_only image2d_t p, int i) { return read_imagef(p, NEAR, (int2)(i, 0)).x; }

/* Piksel hasil -> titik pada layar lapisan (piksel layar). */
static float2 spot(int2 xy, float2 dim, __read_only image2d_t p) {
    float2 at = (convert_float2(xy) + 0.5f) / dim, view = (float2)(prm(p, L_VW), prm(p, L_VH));
    if (prm(p, L_PANO) < 0.5f) return at * view;
    float lon = (at.x - 0.5f) * 2.0f * M_PI_F, lat = (at.y - 0.5f) * M_PI_F;
    float3 v = (float3)(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
    float3 c = (float3)(prm(p, L_C), prm(p, L_C + 1), prm(p, L_C + 2)), r = (float3)(prm(p, L_R), prm(p, L_R + 1), prm(p, L_R + 2));
    float front = dot(v, c);
    if (front < 0.05f) return (float2)(-1e6f);
    return (float2)(dot(v, r), dot(v, cross(c, r))) / front / prm(p, L_TAN) * 0.5f * view.x + 0.5f * view;
}

/* Nilai "kosong" tiap jenis gambar: rentang terbatas untuk Y dan UV, nol untuk RGB (dipakai saat ada mode campuran). */
static float4 zeroOf(int order) { return order == CLK_R ? (float4)(16.0f / 255.0f) : isRgb(order) ? (float4)(0.0f, 0.0f, 0.0f, 1.0f) : (float4)(128.0f / 255.0f); }

/* Rumus W3C (sama dengan globalCompositeOperation kanvas): dasar b, lapisan s. */
static float4 blended(float4 b, float4 s, int mode) {
    if (mode == 1) return b * s;
    if (mode == 2) return b + s - b * s;
    if (mode == 3) return select(1.0f - 2.0f * (1.0f - b) * (1.0f - s), 2.0f * b * s, isless(b, (float4)(0.5f)));
    if (mode == 5) {
        float4 d = select(sqrt(b), ((16.0f * b - 12.0f) * b + 4.0f) * b, islessequal(b, (float4)(0.25f)));
        return select(b + (2.0f * s - 1.0f) * (d - b), b - (1.0f - 2.0f * s) * b * (1.0f - b), islessequal(s, (float4)(0.5f)));
    }
    return s;
}
/* Tempelkan warna `top` (sudah dikali alfa, tanpa nilai kosong) di atas `under`. */
static float4 over(float4 under, float4 top, float a, float4 zero, int mode) {
    if (mode == 0 || a <= 0.0f) return (under - zero) * (1.0f - a) + top + zero;
    if (mode == 4) return clamp(under + top, 0.0f, 1.0f);
    return under * (1.0f - a) + a * clamp(blended(under, clamp(top / a, 0.0f, 1.0f), mode), 0.0f, 1.0f);
}

#define LOAD_LAYER                                                                   \
    int order = get_image_channel_order(dst), mode = (int)prm(par, L_BLEND);         \
    float blur = prm(par, L_BLUR), rim = 1.0f + 3.0f * blur;                         \
    int2 xy = (int2)(get_global_id(0), get_global_id(1));                            \
    float4 under = read_imagef(base, NEAR, xy) * SCALE_IN(base);                     \
    float alpha = prm(par, L_ALPHA);                                                 \
    float2 size = (float2)(prm(par, L_W), prm(par, L_H));                            \
    float2 q = (float2)(-1e6f);                                                      \
    if (alpha > 0.0f) {                                                              \
        float2 r = spot(xy, convert_float2(get_image_dim(dst)), par) - (float2)(prm(par, L_X), prm(par, L_Y)) - 0.5f * size; \
        float co = prm(par, L_COS), si = prm(par, L_SIN);                            \
        q = (float2)(co * r.x + si * r.y, co * r.y - si * r.x) + 0.5f * size;        \
    }                                                                                \
    if (q.x < -rim || q.y < -rim || q.x > size.x + rim || q.y > size.y + rim) {      \
        write_imagef(dst, xy, under * SCALE_OUT(dst));                               \
        return;                                                                      \
    }                                                                                \
    float2 part = (float2)(prm(par, L_FROM), prm(par, L_TO)) * size.x, turn = (float2)(prm(par, L_FLIPX), prm(par, L_FLIPY));

/* Animasi sapuan: hanya sebagian lebarnya yang tampil. */
static float shown(float2 q, float2 size, float2 part) {
    if (part.x <= 0.0f && part.y >= size.x) return 1.0f;
    return clamp(q.x - part.x + 0.5f, 0.0f, 1.0f) * clamp(part.y - q.x + 0.5f, 0.0f, 1.0f);
}
static float2 uvOf(float2 q, float2 size, float2 turn) { float2 uv = q / size; return turn.x + turn.y > 0.0f ? mix(uv, 1.0f - uv, turn) : uv; }
/* Titik buram Gauss tersebar mengikuti sudut emas; jaraknya sampai 2,4 simpangan baku. */
#define TAPS 96
static float3 tapAt(int i, float blur) {
    float k = (i + 0.5f) / TAPS, r = 2.4f * sqrt(k), a = i * 2.39996323f;
    return (float3)(cos(a) * r * blur, sin(a) * r * blur, exp(-0.5f * r * r));
}

/* Teks/gambar: warna sudah dikalikan transparansinya, transparansi pada gambar terpisah. */
static float spriteAt(__read_only image2d_t img, __read_only image2d_t mask, float2 q, float2 size, float2 part, float2 turn, float4 zero, float4 *top) {
    float inside = clamp(min(min(q.x, size.x - q.x), min(q.y, size.y - q.y)) + 0.5f, 0.0f, 1.0f) * shown(q, size, part);
    float2 uv = uvOf(q, size, turn);
    *top = (read_imagef(img, LIN, uv) * SCALE_IN(img) - zero) * inside;
    return read_imagef(mask, LIN, uv).x * inside;
}
__kernel void compose_sprite(__write_only image2d_t dst, unsigned int index, __read_only image2d_t base,
                             __read_only image2d_t img, __read_only image2d_t mask, __read_only image2d_t par) {
    LOAD_LAYER
    float4 zero = zeroOf(order), top;
    float a = 0.0f;
    if (blur > 0.3f) {
        float4 sum = 0.0f, c;
        float all = 0.0f;
        for (int i = 0; i < TAPS; i++) { float3 t = tapAt(i, blur); a += t.z * spriteAt(img, mask, q + t.xy, size, part, turn, zero, &c); sum += t.z * c; all += t.z; }
        top = sum / all; a /= all;
    } else a = spriteAt(img, mask, q, size, part, turn, zero, &top);
    write_imagef(dst, xy, over(under, top * alpha, a * alpha, zero, mode) * SCALE_OUT(dst));
}

/* Video kecil: sudut membulat dan garis tepi dihitung langsung. */
static float videoAt(__read_only image2d_t img, __read_only image2d_t p, float2 q, float2 size, float2 part, float2 turn, int order, float4 *color) {
    float radius = prm(p, L_RADIUS), border = prm(p, L_BORDER);
    float2 e = fabs(q - 0.5f * size) - 0.5f * size + radius;
    float d = length(max(e, 0.0f)) + min(max(e.x, e.y), 0.0f) - radius;
    float soft = prm(p, L_SOFT);
    float4 c = read_imagef(img, LIN, uvOf(q, size, turn)) * SCALE_IN(img);
    if (border > 0.0f) {
        float4 line = order == CLK_R ? (float4)(prm(p, L_COLOR)) : isRgb(order) ? (float4)(prm(p, L_COLOR), prm(p, L_COLOR + 1), prm(p, L_COLOR + 2), 1.0f) : (float4)(prm(p, L_COLOR + 1), prm(p, L_COLOR + 2), 0.0f, 1.0f);
        c = mix(c, line, clamp(d + border + 0.5f, 0.0f, 1.0f));
    }
    *color = c;
    return (soft > 1.0f ? smoothstep(0.0f, soft, -d) : clamp(0.5f - d, 0.0f, 1.0f)) * shown(q, size, part);
}
__kernel void compose_video(__write_only image2d_t dst, unsigned int index, __read_only image2d_t base,
                            __read_only image2d_t img, __read_only image2d_t par) {
    LOAD_LAYER
    float4 c, zero = zeroOf(order);
    float a = 0.0f;
    if (blur > 0.3f) {
        float4 sum = 0.0f;
        float all = 0.0f;
        for (int i = 0; i < TAPS; i++) { float3 t = tapAt(i, blur); float v = t.z * videoAt(img, par, q + t.xy, size, part, turn, order, &c); a += v; sum += v * c; all += t.z; }
        c = sum / max(a, 1e-5f); a /= all;
    } else a = videoAt(img, par, q, size, part, turn, order, &c);
    a *= alpha;
    write_imagef(dst, xy, (mode ? over(under, (c - zero) * a, a, zero, mode) : mix(under, c, a)) * SCALE_OUT(dst));
}
/* Video kecil yang dipotong mengikuti bentuk (hati, bintang, ...). Topengnya gambar terpisah. */
__kernel void compose_masked(__write_only image2d_t dst, unsigned int index, __read_only image2d_t base,
                             __read_only image2d_t img, __read_only image2d_t mask, __read_only image2d_t par) {
    LOAD_LAYER
    float4 zero = zeroOf(order), sum = 0.0f;
    float a = 0.0f, all = 0.0f;
    int n = blur > 0.3f ? TAPS : 1;
    for (int i = 0; i < n; i++) {
        float3 t = n > 1 ? tapAt(i, blur) : (float3)(0.0f, 0.0f, 1.0f);
        float2 w = q + t.xy;
        float v = t.z * read_imagef(mask, LIN, w / size).x * clamp(min(min(w.x, size.x - w.x), min(w.y, size.y - w.y)) + 0.5f, 0.0f, 1.0f) * shown(w, size, part);
        a += v; sum += v * (read_imagef(img, LIN, uvOf(w, size, turn)) * SCALE_IN(img) - zero); all += t.z;
    }
    write_imagef(dst, xy, over(under, sum / all * alpha, a / all * alpha, zero, mode) * SCALE_OUT(dst));
}
/* Sorotan: sekeliling lubang digelapkan sampai ke tepi gambar. */
__kernel void compose_spot(__write_only image2d_t dst, unsigned int index, __read_only image2d_t base,
                           __read_only image2d_t hole, __read_only image2d_t par) {
    int order = get_image_channel_order(dst);
    int2 xy = (int2)(get_global_id(0), get_global_id(1));
    float4 under = read_imagef(base, NEAR, xy) * SCALE_IN(base), zero = zeroOf(order);
    float2 size = (float2)(prm(par, L_W), prm(par, L_H)), r = spot(xy, convert_float2(get_image_dim(dst)), par) - (float2)(prm(par, L_X), prm(par, L_Y)) - 0.5f * size;
    float co = prm(par, L_COS), si = prm(par, L_SIN);
    float2 q = (float2)(co * r.x + si * r.y, co * r.y - si * r.x) + 0.5f * size;
    float open = q.x > 0.0f && q.y > 0.0f && q.x < size.x && q.y < size.y ? read_imagef(hole, LIN, q / size).x : 0.0f, a = prm(par, L_ALPHA) * prm(par, L_OUT) * (1.0f - open);
    float4 c = order == CLK_R ? (float4)(prm(par, L_COLOR)) : isRgb(order) ? (float4)(prm(par, L_COLOR), prm(par, L_COLOR + 1), prm(par, L_COLOR + 2), 1.0f) : (float4)(prm(par, L_COLOR + 1), prm(par, L_COLOR + 2), 0.0f, 1.0f);
    write_imagef(dst, xy, over(under, (c - zero) * a, a, zero, (int)prm(par, L_BLEND)) * SCALE_OUT(dst));
}

/* Buram gerak: rata-rata beberapa gambar langsung di GPU (mean3 .. mean8). */
#define M_ARG(i) , __read_only image2d_t s##i
#define M_READ(i) + read_imagef(s##i, NEAR, xy)
#define MEAN(n, args, reads)                                                          \
    __kernel void mean##n(__write_only image2d_t dst, unsigned int index args) {      \
        int2 xy = (int2)(get_global_id(0), get_global_id(1));                         \
        write_imagef(dst, xy, (reads) / n##.0f);                                      \
    }
MEAN(3, M_ARG(0) M_ARG(1) M_ARG(2), M_READ(0) M_READ(1) M_READ(2))
MEAN(4, M_ARG(0) M_ARG(1) M_ARG(2) M_ARG(3), M_READ(0) M_READ(1) M_READ(2) M_READ(3))
MEAN(5, M_ARG(0) M_ARG(1) M_ARG(2) M_ARG(3) M_ARG(4), M_READ(0) M_READ(1) M_READ(2) M_READ(3) M_READ(4))
MEAN(6, M_ARG(0) M_ARG(1) M_ARG(2) M_ARG(3) M_ARG(4) M_ARG(5), M_READ(0) M_READ(1) M_READ(2) M_READ(3) M_READ(4) M_READ(5))
MEAN(7, M_ARG(0) M_ARG(1) M_ARG(2) M_ARG(3) M_ARG(4) M_ARG(5) M_ARG(6), M_READ(0) M_READ(1) M_READ(2) M_READ(3) M_READ(4) M_READ(5) M_READ(6))
MEAN(8, M_ARG(0) M_ARG(1) M_ARG(2) M_ARG(3) M_ARG(4) M_ARG(5) M_ARG(6) M_ARG(7), M_READ(0) M_READ(1) M_READ(2) M_READ(3) M_READ(4) M_READ(5) M_READ(6) M_READ(7))
