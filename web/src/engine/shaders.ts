/**
 * Shader preview. Arah pandang, sensor, dan grade() adalah salinan dari server/kernel/reframe.cl; MIX_FS dan FX_FS dari effects.cl:
 * ubah keduanya bersamaan supaya preview tetap sama dengan hasil ekspor.
 */
import { SHADOW_GLSL } from '../../../shared/shadow.ts';

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
#define PI 3.14159265358979
`;

export const QUAD_VS = `${HEAD}
layout(location=0) in vec2 corner;
uniform vec4 rect;   // x, y, lebar, tinggi pada layar 0..1 (y ke bawah)
out vec2 uv;
void main() {
  uv = corner;
  vec2 p = rect.xy + corner * rect.zw;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;

const GRADE = `
uniform float exposure, contrast, saturation, temperature, tint, highlights, shadows, fade, vignette;
// Dihitung di ruang YUV BT.709 seperti di kernel, supaya clamp-nya identik. at = posisi di dalam bingkai 0..1.
vec3 grade(vec3 c, vec2 at) {
  float edge = 1.0 - 0.8 * vignette * smoothstep(0.35, 1.0, length(at - 0.5) * 1.41421356);
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec2 k = vec2((c.b - y) / 1.8556, (c.r - y) / 1.5748);
  y = clamp((y * exposure - 0.5) * contrast + 0.5, 0.0, 1.0);
  y += (shadows > 0.0 ? 1.6 : 0.9) * shadows * y * (1.0 - y) * (1.0 - y);
  y += (highlights > 0.0 ? 0.9 : 1.6) * highlights * y * y * (1.0 - y);
  y = (y * (1.0 - 0.2 * fade) + 0.1 * fade) * edge;
  k = k * (exposure * contrast * saturation) + vec2(-0.06 * temperature + 0.03 * tint, 0.06 * temperature + 0.03 * tint);
  k = clamp(k * ((1.0 - 0.2 * fade) * edge), -0.5, 0.5);
  float r = y + 1.5748 * k.y, b = y + 1.8556 * k.x;
  return clamp(vec3(r, (y - 0.2126 * r - 0.0722 * b) / 0.7152, b), 0.0, 1.0);
}`;

/** Tabel warna gabungan (shared/color.ts) sesudah grade; tableN = 0 bila tidak dipakai. */
const TABLE = `
uniform sampler3D table;
uniform float tableN;
vec3 tone(vec3 c) { return tableN < 1.0 ? c : texture(table, clamp(c, 0.0, 1.0) * ((tableN - 1.0) / tableN) + 0.5 / tableN).rgb; }`;

const YUV = `
vec3 toYuv(vec3 c) { float y = dot(c, vec3(0.2126, 0.7152, 0.0722)); return vec3(y, (c.b - y) / 1.8556, (c.r - y) / 1.5748); }
vec3 toRgb(vec3 k) { float r = k.x + 1.5748 * k.z, b = k.x + 1.8556 * k.y; return clamp(vec3(r, (k.x - 0.2126 * r - 0.0722 * b) / 0.7152, b), 0.0, 1.0); }`;

/** Acak yang sama persis dengan kernel OpenCL. */
const RANDOM = `
uint mixbits(uint x) { x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u; return x; }
float rnd(uint a, uint b) { return float(mixbits(a * 73856093u ^ b * 19349663u) >> 8u) / 16777216.0; }
vec2 disc(int i, int n) { float r = sqrt((float(i) + 0.5) / float(n)), a = float(i) * 2.39996323; return r * vec2(cos(a), sin(a)); }
vec2 mirror(vec2 p) { return 1.0 - abs(mod(p, 2.0) - 1.0); }
vec2 spinAt(vec2 p, float a, float aspect) { float c = cos(a), s = sin(a); vec2 q = (p - 0.5) * vec2(aspect, 1.0); return vec2((c * q.x - s * q.y) / aspect, s * q.x + c * q.y) + 0.5; }
${YUV}`;

const FRAME = `
uniform vec2 dim;      // ukuran bingkai dalam piksel
uniform float corner;  // jari-jari sudut dalam piksel
float frameAlpha(vec2 uv) {
  if (corner <= 0.0) return 1.0;
  vec2 q = abs(uv - 0.5) * dim - 0.5 * dim + corner;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
  return clamp(0.5 - d, 0.0, 1.0);
}`;

/** Area sensor: arah v di dalam area digeser ke titik di dalam kotak mosaiknya. */
const CENSOR = `
uniform int censorN;
uniform vec4 censorC[16];  // arah tengah, jari-jari
uniform vec4 censorR[16];  // arah kanan, bentuk (1 = kotak)
bool censor(inout vec3 v, vec2 s, bool plain) {
  for (int i = 0; i < censorN; i++) {
    vec3 c = censorC[i].xyz, r = censorR[i].xyz, shift = plain ? vec3(c.xy, 0.0) : vec3(0.0), w = v - shift;
    c -= shift;
    float size = censorC[i].w, front = dot(w, c);
    if (front <= 0.01) continue;
    vec3 u = cross(c, r);
    vec2 q = vec2(dot(w, r), dot(w, u)) / front;
    if ((censorR[i].w > 0.5 ? max(abs(q.x), abs(q.y)) : length(q)) >= size) continue;
    float cell = size / 3.5;
    q = (floor(q / cell + 0.5) - 0.5 + s) * cell;
    w = c + r * q.x + u * q.y;
    v = plain ? w + shift : normalize(w);
    return true;
  }
  return false;
}`;

/** Titik bingkai -> arah pandang kamera virtual. */
const RAY = `
uniform float proj, rhalf, lens;
vec3 screenRay(vec2 px) {
  vec3 v;
  if (proj > 0.5) {
    float lon = (px.x / dim.x - 0.5) * 2.0 * PI, lat = (px.y / dim.y - 0.5) * PI;
    v = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
  } else {
    vec2 q = (px - 0.5 * dim) / (0.5 * max(dim.x, dim.y)) * rhalf;
    float r = length(q), rr = r / (1.0 + lens);
    float th = asin(clamp(rr * lens / sqrt(1.0 + rr * rr), -1.0, 1.0)) + atan(rr);
    float s = r > 1e-7 ? sin(th) / r : 0.0;
    v = vec3(q * s, cos(th));
  }
  return v;
}
`;

/** Panorama equirect -> pandangan kamera virtual. */
export const VIEW_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform mat3 rot;
uniform vec3 still[4];
uniform int ss;
${GRADE}
${TABLE}
${FRAME}
${CENSOR}
${RAY}// Ayunan langkah dan rolling shutter; sama dengan steady() di server/kernel/reframe.cl.
vec3 steady(vec3 b) {
  b = normalize(b - still[0] * (1.0 + dot(b, still[1])));
  float side = length(b.xy), row = side > 1e-5 ? acos(min(abs(b.z), 1.0)) * b.y / side : 0.0;
  vec3 r = row * (still[2] + row * still[3]);
  return normalize(b - cross(r, b - 0.5 * cross(r, b)));
}
vec2 toUv(vec3 v) {
  vec3 b = steady(rot * v);
  return vec2(atan(b.x, b.z) / (2.0 * PI) + 0.5, asin(clamp(b.y, -1.0, 1.0)) / PI + 0.5);
}
// Catmull-Rom lewat 9 sampel bilinear, sama dengan cubic() di kernel. Tanpa mipmap, jadi sambungan u = 0/1 tidak bergaris.
vec4 cubic(vec2 p0) {
  vec2 sz = vec2(textureSize(img, 0));
  vec2 p = p0 * sz - 0.5, f = p - floor(p), c = floor(p) + 0.5;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t0 = (c - 1.0) / sz, t3 = (c + 2.0) / sz, t12 = (c + w2 / w12) / sz;
  vec4 r = textureLod(img, vec2(t0.x, t0.y), 0.0) * (w0.x * w0.y)
         + textureLod(img, vec2(t12.x, t0.y), 0.0) * (w12.x * w0.y)
         + textureLod(img, vec2(t3.x, t0.y), 0.0) * (w3.x * w0.y)
         + textureLod(img, vec2(t0.x, t12.y), 0.0) * (w0.x * w12.y)
         + textureLod(img, vec2(t12.x, t12.y), 0.0) * (w12.x * w12.y)
         + textureLod(img, vec2(t3.x, t12.y), 0.0) * (w3.x * w12.y)
         + textureLod(img, vec2(t0.x, t3.y), 0.0) * (w0.x * w3.y)
         + textureLod(img, vec2(t12.x, t3.y), 0.0) * (w12.x * w3.y)
         + textureLod(img, vec2(t3.x, t3.y), 0.0) * (w3.x * w3.y);
  return clamp(r, 0.0, 1.0);
}
void main() {
  vec2 px = uv * dim;
  vec3 sum = vec3(0.0), mid = screenRay(px), probe = mid;
  if (censor(probe, vec2(0.5), false)) {
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
      vec3 v = mid;
      censor(v, (vec2(i, j) + 0.5) / 4.0, false);
      sum += textureLod(img, toUv(v), 0.0).rgb;
    }
    sum /= 16.0;
  } else if (ss <= 1) sum = cubic(toUv(mid)).rgb;
  else {
    for (int j = 0; j < ss; j++) for (int i = 0; i < ss; i++)
      sum += textureLod(img, toUv(screenRay(px + (vec2(i, j) + 0.5) / float(ss) - 0.5)), 0.0).rgb;
    sum /= float(ss * ss);
  }
  float a = frameAlpha(uv);
  color = vec4(tone(grade(sum, uv)) * a, a);
}`;

/** Pembengkokan gambar biasa: dipakai gambarnya sendiri dan area warna yang menempel padanya. */
const BEND = `
/* pembengkokan: warp = aktif, perbesaran, perspektif x dan y; bulge = lengkung lensa; hold = goyangan; sweep = putaran per baris dan panjang fokus */
uniform vec4 warp;
uniform float bulge;
uniform mat3 hold;
uniform vec4 sweep;
/* sama dengan bend() di shared/warp.ts dan reframe.cl */
vec2 bend(vec2 v) {
  vec2 q = v * (warp.y / (1.0 + warp.z * v.x + warp.w * v.y));
  q *= 2.0 / (1.0 + sqrt(max(1.0e-3, 1.0 + 4.0 * bulge * dot(q, q))));
  vec3 p = hold * vec3(q, 1.0);
  p /= p.z;
  vec3 u = vec3(p.xy / sweep.w, 1.0);
  u += cross(p.y * sweep.xyz, u);
  return sweep.w * u.xy / u.z;
}`;

/** Video/gambar biasa; view = lebar, tinggi, dan pusat bagian yang tampil (flatView), turn = cos dan sin kemiringannya. */
export const FLAT_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform vec4 view;
uniform vec2 turn;
uniform vec3 under;
${GRADE}
${TABLE}
${FRAME}
${CENSOR}
${BEND}
/* bagian tembus pandang (logo PNG) diisi warna latar, sama dengan ekspor */
vec3 solid(vec4 c) { return mix(under, c.rgb, c.a); }
void main() {
  vec2 size = vec2(textureSize(img, 0)), unit = vec2(1.0, size.y / size.x), q = (uv - 0.5) * view.xy;
  q = vec2(turn.x * q.x - turn.y * q.y, turn.y * q.x + turn.x * q.y) + view.zw;
  if (warp.x > 0.5) q = bend(q);
  vec3 sum = vec3(0.0), mid = vec3(q, 1.0), probe = mid;
  if (censor(probe, vec2(0.5), true)) {
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
      vec3 v = mid;
      censor(v, (vec2(i, j) + 0.5) / 4.0, true);
      sum += solid(textureLod(img, v.xy / v.z / unit + 0.5, 0.0));
    }
    sum /= 16.0;
  } else sum = solid(texture(img, q / unit + 0.5));
  float a = frameAlpha(uv);
  color = vec4(tone(grade(sum, uv)) * a, a);
}`;

/**
 * Warna sesudah gambar jadi: rekaman log, grade klip log, tabel klip, area, lalu warna grup dan seluruh video.
 * Kembar dengan toned() di server/kernel/reframe.cl dan shared/{color,mask}.ts; tata letak angka area: maskBlock().
 */
export const TONE_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform sampler3D logT, clipT, afterT;
uniform vec3 sizes;     // ukuran tabel log, klip, seluruh video; 0 = tidak dipakai
uniform float late, edge, plain;  // late = grade dikerjakan di sini, plain = video biasa
uniform vec4 view;
uniform vec2 turn;
uniform int maskN, show;  // show = area yang diperlihatkan batasnya, -1 = tidak ada
uniform vec4 m[56];
${GRADE}
${FRAME}
${RAY}
${YUV}
${BEND}
vec3 look(sampler3D t, float n, vec3 c) { return n < 1.0 ? c : texture(t, clamp(c, 0.0, 1.0) * ((n - 1.0) / n) + 0.5 / n).rgb; }
float ramp(float lo, float hi, float x) { float u = clamp((x - lo) / (hi - lo), 0.0, 1.0); return u * u * (3.0 - 2.0 * u); }
float area(int o, vec3 v) {
  float shape = m[o].x;
  if (shape > 2.5) return 1.0;
  vec3 c = m[o].yzw, r = m[o + 1].xyz;
  float a = m[o + 1].w, b = m[o + 2].x, f = m[o + 2].y;
  if (shape > 1.5) return ramp(-b, b, (plain > 0.5 ? dot(v.xy, r.xy) : asin(clamp(dot(v, r), -1.0, 1.0))) - a);
  vec2 q;
  if (plain > 0.5) { vec2 d = v.xy - c.xy; q = vec2(d.x * r.x + d.y * r.y, d.y * r.x - d.x * r.y); }
  else {
    q = vec2(dot(v, r), dot(v, cross(c, r)));
    float n = length(q);
    if (n > 1e-6) q *= acos(clamp(dot(v, c), -1.0, 1.0)) / n;
  }
  if (shape > 0.5) return ramp(0.0, f, a - abs(q.x)) * ramp(0.0, f, b - abs(q.y));
  return ramp(0.0, f, (1.0 - length(q / vec2(a, b))) * min(a, b));
}
float picked(int o, vec3 c) {
  if (m[o + 3].x < 0.5) return 1.0;
  float top = max(c.x, max(c.y, c.z)), chroma = top - min(c.x, min(c.y, c.z)), light = toYuv(c).x, sat = 0.0, hue = 0.0;
  if (chroma >= 1e-5) {
    hue = top == c.x ? (c.y - c.z) / chroma * 60.0 : top == c.y ? 120.0 + (c.z - c.x) / chroma * 60.0 : 240.0 + (c.x - c.y) / chroma * 60.0;
    sat = chroma / max(top, 1e-4);
  }
  float range = m[o + 3].z, w = 1.0, s = m[o + 4].z, lo = m[o + 4].x, hi = m[o + 4].y;
  if (range < 179.5) w = (1.0 - ramp(range, range + m[o + 3].w, abs(mod(hue - m[o + 3].y + 900.0, 360.0) - 180.0))) * ramp(0.015, 0.05, chroma);
  w *= ramp(lo - s, lo, sat) * (1.0 - ramp(hi, hi + s, sat));
  lo = m[o + 4].w; hi = m[o + 5].x; s = m[o + 5].y;
  return w * ramp(lo - s, lo, light) * (1.0 - ramp(hi, hi + s, light));
}
float weight(int o, vec3 c, vec3 v) {
  float w = area(o, v);
  if (w > 0.0) w *= picked(o, c);
  return (m[o + 2].z > 0.5 ? 1.0 - w : w) * m[o + 2].w;
}
void main() {
  vec3 c = look(logT, sizes.x, texture(img, vec2(uv.x, 1.0 - uv.y)).rgb), v;
  if (late > 0.5) c = grade(c, uv);
  c = look(clipT, sizes.y, c);
  if (plain > 0.5) { vec2 q = (uv - 0.5) * view.xy; q = vec2(turn.x * q.x - turn.y * q.y, turn.y * q.x + turn.x * q.y) + view.zw; v = vec3(warp.x > 0.5 ? bend(q) : q, 1.0); }
  else v = screenRay(uv * dim);
  float seen = 1.0;
  for (int i = 0; i < maskN; i++) {
    int o = i * 8;
    float w = weight(o, c, v);
    if (i == show) { seen = w; continue; }
    if (w <= 0.0) continue;
    // 22 terang, 23 kontras, 24 kepekatan, 25 suhu, 26 rona, 27 sorotan, 28 bayangan, 29 cos dan 30 sin putaran warna
    float ex = m[o + 5].z, co = m[o + 5].w, sa = m[o + 6].x, t = m[o + 6].y, g = m[o + 6].z, hi = m[o + 6].w, sh = m[o + 7].x, y;
    vec3 k = toYuv(c);
    y = clamp((k.x * ex - 0.5) * co + 0.5, 0.0, 1.0);
    y += (sh > 0.0 ? 1.6 : 0.9) * sh * y * (1.0 - y) * (1.0 - y);
    y += (hi > 0.0 ? 0.9 : 1.6) * hi * y * y * (1.0 - y);
    vec2 u = clamp(k.yz * (ex * co * sa) + vec2(-0.06 * t + 0.03 * g, 0.06 * t + 0.03 * g), -0.5, 0.5);
    c = mix(c, toRgb(vec3(y, m[o + 7].y * u.x - m[o + 7].z * u.y, m[o + 7].z * u.x + m[o + 7].y * u.y)), w);
  }
  c = look(afterT, sizes.z, c) * (1.0 - 0.8 * edge * smoothstep(0.35, 1.0, length(uv - 0.5) * 1.41421356));
  // Yang tidak ikut diubah tampil kelabu gelap; batasnya dibuat terlihat dengan garis tipis.
  if (show >= 0) { float y = toYuv(c).x; c = mix(vec3(y * 0.45 + 0.02), c, seen); c = mix(c, vec3(1.0, 0.45, 0.2), 0.55 * (1.0 - smoothstep(0.0, 0.03, abs(seen - 0.5)))); }
  float a = frameAlpha(uv);
  color = vec4(c * a, a);
}`;

/** Gambar tempelan (PNG, foto) dengan warnanya sendiri; bagian tembus pandangnya tetap. */
export const TINT_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
${TABLE}
void main() { vec4 c = texture(img, uv); color = vec4(tone(c.rgb) * c.a, c.a); }`;

/** Pertajam luma seperti filter unsharp FFmpeg, lalu potong sudutnya. */
export const SHARP_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform float amount;
${FRAME}
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
void main() {
  vec2 p = vec2(uv.x, 1.0 - uv.y), px = 1.0 / dim;
  vec3 c = texture(img, p).rgb;
  float blur = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++)
    blur += dot(texture(img, p + vec2(i, j) * px).rgb, LUMA) * float((2 - abs(i)) * (2 - abs(j))) / 16.0;
  float a = frameAlpha(uv);
  color = vec4(clamp(c + amount * (dot(c, LUMA) - blur), 0.0, 1.0) * a, a);
}`;

/** Efek klip (kernel fx) lalu tabel warnanya. */
export const FX_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform float blur, glow, split, grain, glitch, shake, time;
uniform int frame;
${RANDOM}
${TABLE}
${FRAME}
vec3 tap(vec2 p) { p = mirror(p); return toYuv(texture(img, vec2(p.x, 1.0 - p.y)).rgb); }
void main() {
  float aspect = dim.x / dim.y, t = time, wide = 0.006 * split;
  vec2 p = uv;
  if (shake > 0.0) {
    vec2 o = vec2(sin(t * 23.0) + sin(t * 37.0 + 1.3), sin(t * 29.0 + 0.7) + sin(t * 41.0 + 2.1)) * 0.008 * shake;
    p = spinAt((p - 0.5) * (1.0 - 0.075 * shake) + 0.5 + o, sin(t * 19.0) * 0.012 * shake, aspect);
  }
  if (glitch > 0.0) {
    uint n = uint(floor(t * 11.0 + 0.001));
    if (rnd(n / 3u, 5u) < 0.25 + 0.5 * glitch) {
      uint row = uint(floor(clamp(p.y, 0.0, 1.0) * (8.0 + floor(rnd(n, 3u) * 24.0))));
      if (rnd(row, n + 17u) > 0.72) p.x += (rnd(row, n + 29u) - 0.5) * 0.16 * glitch;
      wide += 0.01 * glitch * rnd(n, 41u);
    }
  }
  vec2 s = vec2(wide, 0.0);
  vec3 c = vec3(0.0);
  int count = blur > 0.0 ? 96 : 1;
  for (int i = 0; i < count; i++) {
    vec2 q = p;
    if (blur > 0.0) q += disc(i, 96) * 0.05 * blur / vec2(aspect, 1.0);
    vec3 k = tap(q);
    if (wide > 0.0) k = vec3(k.x, tap(q + s).y, tap(q - s).z);
    c += k;
  }
  c /= float(count);
  if (glow > 0.0) {
    vec3 g = vec3(0.0);
    for (int i = 0; i < 40; i++) { vec3 k = tap(p + disc(i, 40) * 0.07 / vec2(aspect, 1.0)); k.x *= smoothstep(0.45, 0.95, k.x); g += k; }
    g /= 40.0;
    c.x = 1.0 - (1.0 - c.x) * (1.0 - clamp(g.x * 0.9 * glow, 0.0, 1.0));
    c.yz = mix(c.yz, g.yz, 0.3 * glow);
  }
  if (grain > 0.0) {
    uvec2 at = uvec2(uv * dim / max(1.0, dim.y / 1080.0));
    uint f = uint(frame), id = at.x + at.y * 8192u;
    c.x += (rnd(id, f) + rnd(id, f + 7919u) - 1.0) * 0.15 * grain * (1.0 - 0.6 * abs(2.0 * c.x - 1.0));
  }
  float a = frameAlpha(uv);
  color = vec4(tone(toRgb(c)) * a, a);
}`;

/** Layar hijau: rumus filter chromakey dan despill FFmpeg, supaya tepinya sama dengan hasil ekspor. */
export const KEY_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform vec2 dim;
uniform vec3 key;
uniform float similarity, soft, spill;
${RANDOM}
void main() {
  vec2 p = vec2(uv.x, 1.0 - uv.y), want = toYuv(key).yz;
  vec3 c = texture(img, p).rgb;
  float d = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++)
    d += length((toYuv(texture(img, p + vec2(i, j) * 2.0 / dim).rgb).yz - want) * (224.0 / 255.0)) / sqrt(2.0);
  d /= 9.0;
  float a = soft > 0.0001 ? clamp((d - similarity) / soft, 0.0, 1.0) : step(similarity, d);
  if (key.b > key.g) c.b -= spill * max(c.b - 0.5 * (c.r + c.g), 0.0);
  else c.g -= spill * max(c.g - 0.5 * (c.r + c.b), 0.0);
  color = vec4(clamp(c, 0.0, 1.0) * a, a);
}`;

/** Orang tanpa latarnya: gambar jadi x topengnya. Kebalikan rentang topeng sama dengan cutout() di server/lib/graph.ts. */
export const LIFT_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img, mask;
uniform vec2 ramp;
${FRAME}
void main() {
  vec2 p = vec2(uv.x, 1.0 - uv.y);
  float a = clamp((texture(mask, p).r - ramp.x) / (ramp.y - ramp.x), 0.0, 1.0) * frameAlpha(uv);
  color = vec4(texture(img, p).rgb * a, a);
}`;
export const SHADOW_FS = `${HEAD}
in vec2 uv;
out vec4 color;${SHADOW_GLSL}`;

export const FILL_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform vec3 from, to;
uniform vec2 dim;
uniform float angle;  // seperti linear-gradient CSS: 0 = ke atas, 180 = ke bawah
void main() {
  vec2 dir = vec2(sin(angle), -cos(angle));
  float len = abs(dim.x * dir.x) + abs(dim.y * dir.y);
  float t = clamp(dot((uv - 0.5) * dim, dir) / len + 0.5, 0.0, 1.0);
  color = vec4(mix(from, to, t), 1.0);
}`;

/** Layar datar yang berdiri di dunia 360 (teks, gambar, atau video biasa), dilihat dari pandangan penonton. */
export const BOARD_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform vec2 dim, span;  // span = setengah lebar dan tinggi layar pada jarak 1
uniform float rhalf, flip;
uniform mat3 rot;        // arah pandang -> arah layar
void main() {
  vec3 v = rot * vec3((uv * dim - 0.5 * dim) / (0.5 * max(dim.x, dim.y)) * rhalf, 1.0);
  if (v.z <= 1e-4) discard;
  vec2 p = v.xy / v.z / span;
  if (abs(p.x) > 1.0 || abs(p.y) > 1.0) discard;
  color = textureLod(img, vec2(p.x, mix(p.y, -p.y, flip)) * 0.5 + 0.5, 0.0);
}`;

export const COPY_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform float dim;  // hanya luma yang digelapkan, warna tetap
uniform float top;  // 255 = bulatkan ke 8-bit dengan butir halus seperti rounded() di kernel, 0 = apa adanya
uniform float zebra;  // 1 = garis miring pada bagian yang hilang detailnya
void main() {
  vec3 c = texture(img, vec2(uv.x, 1.0 - uv.y)).rgb;
  c = max(c - dim * dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  if (top > 0.0) c = floor(c * top + fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))))) / top;
  if (zebra > 0.5) {
    float stripe = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 10.0));
    if (max(c.r, max(c.g, c.b)) > 0.985) c = mix(c, vec3(1.0, 0.15, 0.1), stripe);
    else if (max(c.r, max(c.g, c.b)) < 0.012) c = mix(c, vec3(0.15, 0.45, 1.0), stripe);
  }
  color = vec4(c, 1.0);
}`;

export const BLUR_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform vec2 step1;
uniform float sigma;
void main() {
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = -12; i <= 12; i++) {
    float x = float(i), w = exp(-0.5 * x * x / (sigma * sigma));
    sum += texture(img, vec2(uv.x, 1.0 - uv.y) + step1 * x).rgb * w;
    total += w;
  }
  color = vec4(sum / total, 1.0);
}`;

/** Transisi, meniru filter xfade FFmpeg. progress berjalan 1 -> 0 seperti di xfade. */
export const MIX_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D a, b;
uniform int type;
uniform float progress;
uniform vec2 dim;
${RANDOM}
vec3 A(vec2 p) { return texture(a, vec2(p.x, 1.0 - p.y)).rgb; }
vec3 B(vec2 p) { return texture(b, vec2(p.x, 1.0 - p.y)).rgb; }
vec3 AB(vec2 p, vec2 q, float m) { return mix(A(mirror(p)), B(mirror(q)), m); }
float lump(ivec3 i) { return rnd(uint(i.x + 512) + 1031u * uint(i.y + 512), uint(i.z + 512)); }
float cloud1(vec3 q) {
  vec3 f = floor(q), t = q - f;
  ivec3 i = ivec3(f);
  t = t * t * (3.0 - 2.0 * t);
  float x = mix(mix(lump(i), lump(i + ivec3(1, 0, 0)), t.x), mix(lump(i + ivec3(0, 1, 0)), lump(i + ivec3(1, 1, 0)), t.x), t.y);
  float y = mix(mix(lump(i + ivec3(0, 0, 1)), lump(i + ivec3(1, 0, 1)), t.x), mix(lump(i + ivec3(0, 1, 1)), lump(i + ivec3(1, 1, 1)), t.x), t.y);
  return mix(x, y, t.z);
}
float cloud(vec3 q) { return (cloud1(q) * 4.0 + cloud1(q * 2.03 + 7.0) * 2.0 + cloud1(q * 4.1 + 19.0)) / 7.0; }
float unit(float x) { return clamp(x, 0.0, 1.0); }
/** Transisi 21 ke atas: letak sampel, bagian gambar baru, digelapkan, dan disinari. Kembar dengan cabang K_SWIRL .. K_STAR di effects.cl. */
vec3 shaped(float p, float e, float bump, float aspect) {
  vec3 v = vec3((uv.x - 0.5) * aspect, uv.y - 0.5, 0.0), hue = vec3(1.0, 0.0, 0.0);
  float r = length(v.xy) / (0.5 * sqrt(aspect * aspect + 1.0)), m = 0.0, dark = 0.0, g = 0.0;
  vec2 qa = uv, qb = uv;
  if (type == 21) {
    float k = unit(1.0 - r);
    m = smoothstep(0.35, 0.65, p); qa = spinAt(uv, 9.0 * e * k * k, aspect); qb = spinAt(uv, -9.0 * (1.0 - e) * k * k, aspect);
  } else if (type == 22) {
    float d = (p - 0.5) / 0.16;
    m = p < 0.5 ? 0.0 : 1.0; g = exp(-d * d); qa = qb = (uv - 0.5) * (1.0 - 0.1 * bump) + 0.5;
  } else if (type == 23) {
    float R = 0.09, f = 1.0 - e * (1.0 + R + 0.12), x = uv.x, d = x - f, s;
    m = 1.0;
    if (d > R) dark = 0.45 * exp(-(d - R) / 0.05) * smoothstep(0.0, 0.1, 1.0 - f);
    else if (d >= 0.0) {
      float t = asin(d / R);
      s = f + R * (PI - t);
      if (s <= 1.0) { m = 0.0; qa.x = s; g = 0.72; dark = 0.35 * d / R; }
      else if (f + R * t <= 1.0) { m = 0.0; qa.x = f + R * t; dark = 0.3 * d / R; }
      else dark = 0.45 * smoothstep(0.0, 0.1, 1.0 - f);
    } else {
      s = f + PI * R - d;
      m = 0.0;
      if (s <= 1.0) { qa.x = s; g = 0.72; } else dark = 0.35 * exp(-(s - 1.0) / 0.04) * smoothstep(0.0, 0.1, 1.0 - f);
    }
    hue.x = 0.93;
  } else if (type == 24) {
    vec2 n = vec2(floor(aspect * 8.0 + 0.5), 8.0), w = uv * n, i = min(floor(w), n - 1.0), l = abs(w - i - 0.5) * 2.0;
    float k = unit((p - 0.62 * rnd(uint(i.x) + 40u, uint(i.y) + 9u)) / 0.38);
    m = max(l.x, l.y) <= k * 1.001 && k > 0.0 ? 1.0 : 0.0;
  } else if (type == 25) {
    float t = (uv.x + uv.y) * 0.5, k = unit(p * 1.8 - t * 0.8), s = fract(t * 9.0);
    m = smoothstep(0.0, 0.03, k * 1.03 - s); dark = 0.35 * (1.0 - m) * smoothstep(-0.18, 0.0, k - s) * step(0.001, k);
  } else if (type == 26 || type == 28) {
    float n = cloud(vec3(v.xy * 4.2, 0.0) + 3.0), z = type == 26 ? 0.62 * n + 0.55 * r : n * 0.8 + (1.0 - uv.y) * 0.3, k = -0.08 + 1.22 * p, d = z - k;
    m = 1.0 - smoothstep(-0.02, 0.02, d);
    if (type == 26) dark = 0.75 * exp(-d * d / 0.0025) * smoothstep(0.0, 0.12, p) * smoothstep(0.0, 0.12, 1.0 - p);
    else { hue = vec3(0.62, -0.27, 0.27); g = exp(-d * d / 0.0006); dark = 0.85 * (1.0 - m) * exp(-d / 0.07); }
  } else if (type == 27) {
    float k = 1.0 + 0.22 * bump * sin(r * 34.0 - p * 26.0) * (1.0 - 0.6 * r);
    m = smoothstep(-0.12, 0.12, p * 1.3 - 0.15 - r); qa = qb = (uv - 0.5) * k + 0.5;
  } else if (type == 29) m = fract(uv.y * 10.0) < unit(p * 1.6 - uv.y * 0.6) ? 1.0 : 0.0;
  else if (type == 30) {
    float cell = 0.004 + 0.09 * bump * bump;
    vec2 n = max(vec2(floor(aspect / cell), floor(1.0 / cell)), 2.0);
    m = smoothstep(0.4, 0.6, p); qa = qb = (floor(uv * n) + 0.5) / n;
  } else if (type == 31) {
    vec2 w = uv * vec2(floor(aspect * 5.0 + 0.5), 5.0), i = floor(w), l = abs(floor((w - i) * 14.0) - 6.5) / 14.0;
    float d = l.x + l.y, odd = fract((i.x + i.y) * 0.5) > 0.25 ? 1.0 - d : d, k = unit(p * 1.7 - r * 0.7);
    m = odd < k * 1.02 && k > 0.0 ? 1.0 : 0.0;
  } else {
    float t = atan(v.y, v.x), s = r * (1.0 + 0.42 * cos(5.0 * (t + 1.5708) + PI - p * 2.0)), k = p * p * 1.75;
    m = 1.0 - smoothstep(-0.006, 0.006, s - k); g = 0.9 * exp(-(s - k) * (s - k) / 0.0002) * step(0.004, p);
  }
  return toRgb(mix(toYuv(AB(qa, qb, m)) * (1.0 - dark), hue, g));
}
vec3 fadeTo(vec3 bg) {
  const float phase = 0.2;
  vec3 x = mix(bg, A(uv), smoothstep(1.0 - phase, 1.0, progress));
  vec3 y = mix(B(uv), bg, smoothstep(phase, 1.0, progress));
  return mix(y, x, progress);
}
void main() {
  float P = progress;
  vec3 c;
  if (type == 1) c = mix(B(uv), A(uv), P);
  // xfade memakai Y=0 dan Y=255 walau videonya rentang terbatas (16-235): hitamnya lebih gelap, putihnya lebih terang.
  else if (type == 2) c = fadeTo(vec3(-16.0 / 219.0));
  else if (type == 3) c = fadeTo(vec3(239.0 / 219.0));
  else if (type == 4) c = uv.x > P ? B(uv) : A(uv);
  else if (type == 5) c = uv.x > 1.0 - P ? A(uv) : B(uv);
  else if (type == 6) { float x = uv.x + 1.0 - P; c = x < 1.0 ? A(vec2(x, uv.y)) : B(vec2(x - 1.0, uv.y)); }
  else if (type == 7) { float x = uv.x - 1.0 + P; c = x >= 0.0 ? A(vec2(x, uv.y)) : B(vec2(x + 1.0, uv.y)); }
  else if (type == 8) {
    float s = length((uv - 0.5) * dim) / length(0.5 * dim) + (P - 0.5) * 3.0;
    c = mix(B(uv), A(uv), smoothstep(0.0, 1.0, s));
  }
  else if (type == 9) {
    float zf = smoothstep(0.5, 1.0, P);
    c = mix(B(uv), A((uv - 0.5) * zf + 0.5), smoothstep(0.0, 0.5, P));
  }
  else if (type >= 10) {
    // Kembar dengan kernel transition di effects.cl.
    float p = 1.0 - P, aspect = dim.x / dim.y, e = p * p * p * (p * (6.0 * p - 15.0) + 10.0), speed = 30.0 * p * p * P * P, bump = sin(PI * p);
    c = vec3(0.0);
    if (type == 10) {
      float m = smoothstep(0.3, 0.7, p), r = 0.07 * bump;
      for (int i = 0; i < 96; i++) { vec2 q = uv + disc(i, 96) * r / vec2(aspect, 1.0); c += AB(q, q, m); }
      c /= 96.0;
    } else if (type <= 14) {
      float m = type == 14 ? smoothstep(0.4, 0.6, p) : smoothstep(0.42, 0.58, p), d = type == 11 ? 0.6 : -0.6, len = type == 13 ? speed * 0.22 : type == 14 ? speed * 0.2 : d * speed * 0.16;
      for (int i = 0; i < 24; i++) {
        float o = ((float(i) + 0.5) / 24.0 - 0.5) * len;
        if (type == 13) c += AB(spinAt(uv, e * 1.57 + o, aspect), spinAt(uv, (e - 1.0) * 1.57 + o, aspect), m);
        else if (type == 14) c += AB((uv - 0.5) * exp(-e * 1.4 + o) + 0.5, (uv - 0.5) * exp(1.0 - e + o) + 0.5, m);
        else c += AB(uv + vec2(e * d + o, 0.0), uv + vec2((e - 1.0) * d + o, 0.0), m);
      }
      c /= 24.0;
    } else if (type == 15) {
      uint n = uint(floor(p * 9.0)), row = uint(floor(uv.y * 22.0)), wide = uint(floor(uv.y * 7.0));
      float o = rnd(row, n + 11u) > 0.55 ? (rnd(row, n + 37u) - 0.5) * 0.22 * bump : 0.0, m = rnd(wide, n + 71u) < smoothstep(0.1, 0.9, p) ? 1.0 : 0.0;
      vec2 q = uv + vec2(o, 0.0), s = vec2(0.012 * bump, 0.0);
      c = toRgb(vec3(toYuv(AB(q, q, m)).x, toYuv(AB(q + s, q + s, m)).y, toYuv(AB(q - s, q - s, m)).z));
    } else if (type >= 21) c = shaped(p, e, bump, aspect);
    else if (type >= 17) {
      bool up = type >= 19;
      float way = type == 17 || type == 19 ? 1.0 : -1.0, len = speed * 0.13;
      for (int i = 0; i < 24; i++) {
        float x = (up ? uv.y : uv.x) + way * (e + ((float(i) + 0.5) / 24.0 - 0.5) * len), y = x - way;
        bool first = way > 0.0 ? x < 1.0 : x >= 0.0;
        vec2 q = up ? vec2(uv.x, first ? x : y) : vec2(first ? x : y, uv.y);
        c += first ? A(mirror(q)) : B(mirror(q));
      }
      c /= 24.0;
    } else {
      float d = uv.x - (-0.35 + 1.7 * p) + 0.12 * sin(uv.y * 5.0 + p * 3.0), g = exp(-d * d / 0.09) * bump;
      vec3 k = toYuv(AB(uv, uv, smoothstep(0.3, 0.7, p)));
      k.x += (1.0 - k.x) * g * 0.92;
      k.yz = mix(k.yz, vec2(-0.1616, 0.1799), g * 0.85);
      c = toRgb(k);
    }
  }
  else c = B(uv);
  color = vec4(c, 1.0);
}`;
