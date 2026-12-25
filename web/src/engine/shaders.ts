/**
 * Shader preview. Arah pandang, sensor, dan grade() adalah salinan dari server/kernel/reframe.cl; MIX_FS dan FX_FS dari effects.cl:
 * ubah keduanya bersamaan supaya preview tetap sama dengan hasil ekspor.
 */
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

/** Acak yang sama persis dengan kernel OpenCL. */
const RANDOM = `
uint mixbits(uint x) { x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u; return x; }
float rnd(uint a, uint b) { return float(mixbits(a * 73856093u ^ b * 19349663u) >> 8u) / 16777216.0; }
vec2 disc(int i, int n) { float r = sqrt((float(i) + 0.5) / float(n)), a = float(i) * 2.39996323; return r * vec2(cos(a), sin(a)); }
vec2 mirror(vec2 p) { return 1.0 - abs(mod(p, 2.0) - 1.0); }
vec2 spinAt(vec2 p, float a, float aspect) { float c = cos(a), s = sin(a); vec2 q = (p - 0.5) * vec2(aspect, 1.0); return vec2((c * q.x - s * q.y) / aspect, s * q.x + c * q.y) + 0.5; }
vec3 toYuv(vec3 c) { float y = dot(c, vec3(0.2126, 0.7152, 0.0722)); return vec3(y, (c.b - y) / 1.8556, (c.r - y) / 1.5748); }
vec3 toRgb(vec3 k) { float r = k.x + 1.5748 * k.z, b = k.x + 1.8556 * k.y; return clamp(vec3(r, (k.x - 0.2126 * r - 0.0722 * b) / 0.7152, b), 0.0, 1.0); }`;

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

/** Panorama equirect -> pandangan kamera virtual. */
export const VIEW_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform float proj, rhalf, lens;
uniform mat3 rot;
uniform vec3 still[4];
uniform int ss;
${GRADE}
${TABLE}
${FRAME}
${CENSOR}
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
// Ayunan langkah dan rolling shutter; sama dengan steady() di server/kernel/reframe.cl.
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

/** Video/gambar biasa; view = lebar, tinggi, dan pusat bagian yang tampil (flatView), turn = cos dan sin kemiringannya. */
export const FLAT_FS = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D img;
uniform vec4 view;
uniform vec2 turn;
uniform vec3 under;
/* pembengkokan: warp = aktif, perbesaran, perspektif x dan y; bulge = lengkung lensa; hold = goyangan; sweep = putaran per baris dan panjang fokus */
uniform vec4 warp;
uniform float bulge;
uniform mat3 hold;
uniform vec4 sweep;
${GRADE}
${TABLE}
${FRAME}
${CENSOR}
/* sama dengan bend() di shared/warp.ts dan reframe.cl */
vec2 bend(vec2 v) {
  vec2 q = v * (warp.y / (1.0 + warp.z * v.x + warp.w * v.y));
  q *= 2.0 / (1.0 + sqrt(max(1.0e-3, 1.0 + 4.0 * bulge * dot(q, q))));
  vec3 p = hold * vec3(q, 1.0);
  p /= p.z;
  vec3 u = vec3(p.xy / sweep.w, 1.0);
  u += cross(p.y * sweep.xyz, u);
  return sweep.w * u.xy / u.z;
}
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
void main() {
  vec3 c = texture(img, vec2(uv.x, 1.0 - uv.y)).rgb;
  color = vec4(max(c - dim * dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0), 1.0);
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
