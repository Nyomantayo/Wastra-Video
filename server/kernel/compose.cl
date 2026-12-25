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

__constant sampler_t LIN = CLK_NORMALIZED_COORDS_TRUE | CLK_ADDRESS_CLAMP_TO_EDGE | CLK_FILTER_LINEAR;
__constant sampler_t NEAR = CLK_NORMALIZED_COORDS_FALSE | CLK_ADDRESS_CLAMP_TO_EDGE | CLK_FILTER_NEAREST;

/* Hitungan memakai skala 8-bit; gambar 16-bit menyimpan kode 8-bit x 256 (lihat reframe.cl). */
#define SCALE_IN(img) (get_image_channel_data_type(img) == CLK_UNORM_INT16 ? 65535.0f / 65280.0f : 1.0f)
#define SCALE_OUT(img) (get_image_channel_data_type(img) == CLK_UNORM_INT16 ? 65280.0f / 65535.0f : 1.0f)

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

#define LOAD_LAYER                                                                   \
    int2 xy = (int2)(get_global_id(0), get_global_id(1));                            \
    bool luma = get_image_channel_order(dst) == CLK_R;                               \
    float4 under = read_imagef(base, NEAR, xy) * SCALE_IN(base);                     \
    float alpha = prm(par, L_ALPHA);                                                 \
    float2 size = (float2)(prm(par, L_W), prm(par, L_H));                            \
    float2 q = (float2)(-1e6f);                                                      \
    if (alpha > 0.0f) {                                                              \
        float2 r = spot(xy, convert_float2(get_image_dim(dst)), par) - (float2)(prm(par, L_X), prm(par, L_Y)) - 0.5f * size; \
        float co = prm(par, L_COS), si = prm(par, L_SIN);                            \
        q = (float2)(co * r.x + si * r.y, co * r.y - si * r.x) + 0.5f * size;        \
    }                                                                                \
    if (q.x < -1.0f || q.y < -1.0f || q.x > size.x + 1.0f || q.y > size.y + 1.0f) {  \
        write_imagef(dst, xy, under * SCALE_OUT(dst));                               \
        return;                                                                      \
    }

/* Teks/gambar: warna sudah dikalikan transparansinya, transparansi pada gambar terpisah. */
__kernel void compose_sprite(__write_only image2d_t dst, unsigned int index, __read_only image2d_t base,
                             __read_only image2d_t img, __read_only image2d_t mask, __read_only image2d_t par) {
    LOAD_LAYER
    float inside = clamp(min(min(q.x, size.x - q.x), min(q.y, size.y - q.y)) + 0.5f, 0.0f, 1.0f) * alpha;
    float4 zero = luma ? (float4)(16.0f / 255.0f) : (float4)(128.0f / 255.0f);
    float a = read_imagef(mask, LIN, q / size).x * inside;
    float4 top = (read_imagef(img, LIN, q / size) * SCALE_IN(img) - zero) * inside;
    write_imagef(dst, xy, ((under - zero) * (1.0f - a) + top + zero) * SCALE_OUT(dst));
}

/* Video kecil: sudut membulat dan garis tepi dihitung langsung. */
__kernel void compose_video(__write_only image2d_t dst, unsigned int index, __read_only image2d_t base,
                            __read_only image2d_t img, __read_only image2d_t par) {
    LOAD_LAYER
    float radius = prm(par, L_RADIUS), border = prm(par, L_BORDER);
    float2 e = fabs(q - 0.5f * size) - 0.5f * size + radius;
    float d = length(max(e, 0.0f)) + min(max(e.x, e.y), 0.0f) - radius;
    float soft = prm(par, L_SOFT), a = (soft > 1.0f ? smoothstep(0.0f, soft, -d) : clamp(0.5f - d, 0.0f, 1.0f)) * alpha;
    float4 c = read_imagef(img, LIN, q / size) * SCALE_IN(img);
    if (border > 0.0f) {
        float4 line = luma ? (float4)(prm(par, L_COLOR)) : (float4)(prm(par, L_COLOR + 1), prm(par, L_COLOR + 2), 0.0f, 1.0f);
        c = mix(c, line, clamp(d + border + 0.5f, 0.0f, 1.0f));
    }
    write_imagef(dst, xy, mix(under, c, a) * SCALE_OUT(dst));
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
