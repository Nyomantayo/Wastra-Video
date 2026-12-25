/** Merapikan naskah supaya dibaca benar oleh TTS (angka, Rp, satuan, singkatan), lalu memotongnya per kalimat. */

const SATUAN = ['nol', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
const SKALA: [number, string][] = [[1e12, 'triliun'], [1e9, 'miliar'], [1e6, 'juta']];
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

/** 25000 -> "dua puluh lima ribu" */
export function terbilang(n: number): string {
  const rest = (r: number) => (r ? ` ${terbilang(r)}` : '');
  if (n < 12) return SATUAN[n]!;
  if (n < 20) return `${SATUAN[n - 10]} belas`;
  if (n < 100) return `${SATUAN[Math.floor(n / 10)]} puluh${rest(n % 10)}`;
  if (n < 200) return `seratus${rest(n - 100)}`;
  if (n < 1000) return `${SATUAN[Math.floor(n / 100)]} ratus${rest(n % 100)}`;
  if (n < 2000) return `seribu${rest(n - 1000)}`;
  if (n < 1e6) return `${terbilang(Math.floor(n / 1000))} ribu${rest(n % 1000)}`;
  for (const [v, name] of SKALA) if (n >= v) return `${terbilang(Math.floor(n / v))} ${name}${rest(n % v)}`;
  return String(n);
}
const digits = (s: string) => [...s].filter((c) => /\d/.test(c)).map((c) => SATUAN[Number(c)]).join(' ');

/** Angka gaya Indonesia: 25.000 | 1.250.000,50 | 3,5 | 2026 | juga 25,000 dan 3.14 bila jelas. */
export function bacaAngka(raw: string): string {
  let int: string, frac = '';
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)) { const [a, b] = raw.split(','); int = a!.replaceAll('.', ''); frac = b ?? ''; }
  else if (/^[1-9]\d{0,2}(,\d{3}){2,}$/.test(raw) || /^[1-9]\d{0,2},000$/.test(raw)) int = raw.replaceAll(',', '');
  else if (/^\d+[.,]\d+$/.test(raw)) { const [a, b] = raw.split(/[.,]/); int = a!; frac = b!; }
  else int = raw.replace(/\D/g, '');
  const words = (int.length > 1 && int.startsWith('0')) || int.length > 15 ? digits(int) : terbilang(Number(int));
  return frac ? `${words} koma ${digits(frac)}` : words;
}

const N = String.raw`\d+(?:[.,]\d+)*`;
const UNITS: [string, string][] = [
  ['km/jam|km/h|kpj', 'kilometer per jam'], ['m/s|m/dtk', 'meter per detik'], ['Mbps', 'megabit per detik'], ['km²|km2', 'kilometer persegi'], ['m²|m2', 'meter persegi'], ['m³|m3', 'meter kubik'],
  ['km', 'kilometer'], ['cm', 'sentimeter'], ['mm', 'milimeter'], ['mdpl', 'meter di atas permukaan laut'], ['m', 'meter'], ['kg', 'kilogram'], ['mg', 'miligram'], ['gr|g', 'gram'], ['ml', 'mililiter'], ['ltr|l|L', 'liter'], ['ha', 'hektare'],
  ['°\\s?C|℃', 'derajat Celsius'], ['°', 'derajat'], ['%', 'persen'], ['TB', 'terabita'], ['GB', 'gigabita'], ['MB', 'megabita'], ['kHz', 'kilohertz'], ['Hz', 'hertz'], ['fps', 'frame per detik'], ['MP', 'megapiksel'], ['px', 'piksel'],
  ['dtk|det', 'detik'], ['mnt', 'menit'], ['rb|k', 'ribu'], ['jt', 'juta'], ['x', 'kali'],
];
/** Singkatan umum; tanda titik di belakangnya ikut dimakan kecuali bila sekaligus mengakhiri kalimat. */
const SINGKATAN: Record<string, string> = {
  dll: 'dan lain-lain', dsb: 'dan sebagainya', dst: 'dan seterusnya', dkk: 'dan kawan-kawan', tsb: 'tersebut', yg: 'yang', dgn: 'dengan', utk: 'untuk', krn: 'karena', tdk: 'tidak', sdh: 'sudah', blm: 'belum',
  jgn: 'jangan', spt: 'seperti', ttg: 'tentang', kpd: 'kepada', sbg: 'sebagai', hrs: 'harus', bs: 'bisa', bgmn: 'bagaimana', skrg: 'sekarang', hlm: 'halaman', vs: 'versus', bpk: 'Bapak',
};
/** Kata Inggris yang lazim di naskah vlog, dieja menurut bunyi Indonesia (tanpa ini suara Indonesia salah membacanya). */
const SERAPAN: Record<string, string> = { like: 'laik', subscribe: 'sabskraib', share: 'syer', follow: 'folow', channel: 'cenel', guys: 'gais', comment: 'komen', drone: 'dron', weekend: 'wiken' };
/** Selalu diikuti nama, jadi titiknya tidak pernah berarti akhir kalimat. */
const GELAR: Record<string, string> = { jl: 'Jalan', jln: 'Jalan', gg: 'Gang', kab: 'Kabupaten', kec: 'Kecamatan', prov: 'Provinsi', bpk: 'Bapak', dr: 'dokter', no: 'nomor' };

function clean(text: string): string {
  return text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u00a0\u2009\u202f\t]/g, ' ').replace(/[“”«»]/g, '"').replace(/[‘’`]/g, "'")
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D\u200B]/gu, ' ').replace(/[*_~#>|]+(?=\s|$)|(?<=\s|^)[*_~>|]+/gm, ' ').replace(/[*_~[\]{}<>\\|]/g, ' ');
}
const tidy = (s: string) => s.replace(/[ ]+/g, ' ').replace(/ ([,.!?;:])/g, '$1').replace(/ ?\n[ \n]*/g, '\n').trim();

export function normalizeIndonesian(input: string): string {
  let s = clean(input);
  const num = (x: string) => bacaAngka(x);
  // Kontak & alamat web
  s = s.replace(/\b((?:[\w-]+\.)+(?:com|id|org|net|io))\b(?!\.\w)/gi, (m) => m.replaceAll('.', ' titik '));
  s = s.replace(/#(?=\p{L})/gu, 'tagar ').replace(/@(?=\w)/g, 'at ');
  s = s.replace(/(?<![\d.,])(\+?62|0)(?=[\d -]{7,})\d*(?:[ -]?\d{2,}){2,}(?![\d.,]*\d)/g, (m) => `${m.startsWith('+') ? 'plus ' : ''}${digits(m)}`);
  // Tanggal & jam
  s = s.replace(/(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?!\d)/g, (m, d, b, y) => (+d >= 1 && +d <= 31 && BULAN[+b - 1] ? `${terbilang(+d)} ${BULAN[+b - 1]} ${terbilang(+y)}` : m));
  const jam = (h: string, m: string) => `${terbilang(+h)}${+m ? ` lewat ${terbilang(+m)}` : ''}`;
  s = s.replace(/\b(?:pkl|pukul)\.?(?= ?\d)/gi, 'pukul').replace(/\b(pukul|jam) ?([01]?\d|2[0-4])[.:]([0-5]\d)(?: ?[-–] ?([01]?\d|2[0-4])[.:]([0-5]\d))?(?!\d)/gi, (_, w, h, m, h2, m2) => `${w} ${jam(h, m)}${h2 ? ` sampai ${jam(h2, m2)}` : ''}`);
  s = s.replace(/(?<![\d.,:])([01]?\d|2[0-4]):([0-5]\d)(?![\d:])/g, (_, h, m) => jam(h, m)).replace(/(?<![\d.,:])0(\d)\.([0-5]\d)(?![\d.])/g, (_, h, m) => jam(h, m));
  // Uang
  const skala = String.raw`(?: ?(ribu|juta|miliar|milyar|triliun|rb|jt|k|M|T)\b)?`;
  const besar = (x?: string) => (x ? ` ${({ rb: 'ribu', k: 'ribu', jt: 'juta', M: 'miliar', T: 'triliun', milyar: 'miliar' } as Record<string, string>)[x] ?? x}` : '');
  const uang = (re: string, nama: string) => { s = s.replace(new RegExp(`(?:${re}) ?(${N})(?: ?[-–] ?(${N}))?${skala}(?:,-)?`, 'g'), (_, a, b, k) => `${num(a)}${b ? ` sampai ${num(b)}` : ''}${besar(k)} ${nama}`); };
  uang(String.raw`\b(?:Rp|RP|rp|IDR)\.?`, 'rupiah');
  uang(String.raw`(?:\b(?:US|USD) ?)?\$|\bUSD`, 'dolar');
  uang('€', 'euro');
  // Bentuk khusus angka
  s = s.replace(/\bke ?- ?(\d+)\b/gi, (_, n) => (+n === 1 ? 'pertama' : `ke${terbilang(+n)}`)).replace(/\b(\d+)-an\b/g, (_, n) => `${terbilang(+n)}an`);
  s = s.replace(/(?<![\d/.,])([1-9]\d?)\/([1-9]\d?)(?![\d/])/g, (_, a, b) => (a === '1' && b === '2' ? 'setengah' : b === '4' ? (a === '1' ? 'seperempat' : `${terbilang(+a)} perempat`) : `${terbilang(+a)} per ${terbilang(+b)}`));
  s = s.replace(new RegExp(`(${N}) ?[xX×] ?(?=\\d)`, 'g'), '$1 kali ').replace(new RegExp(`(${N}(?: ?(?:%|°))?) ?[-–] ?(?=\\d)`, 'g'), '$1 sampai ');
  s = s.replace(/(?<=^|[\s(])[-−](?=\d)/gm, 'minus ');
  for (const [u, w] of UNITS) s = s.replace(new RegExp(`(${N}) ?(?:${u})(?![\\p{L}\\d²³])`, 'gu'), `$1 ${w}`);
  // Singkatan
  s = s.replace(/\bs\.?\/?d\.?(?= ?\d)|\bs\.d\./gi, 'sampai dengan').replace(/\ba\.n\./gi, 'atas nama').replace(/\bNo\. ?(?=\d)/gi, 'nomor ');
  s = s.replace(/\b(jln?|gg|kab|kec|prov|bpk|dr)\. ?(?=\p{Lu})/giu, (_, k: string) => `${GELAR[k.toLowerCase()]} `);
  s = s.replace(new RegExp(`(?<![\\p{L}\\d.])(${Object.keys(SINGKATAN).join('|')})(?![\\p{L}\\d])(\\.?)(?=(\\s*)(\\S?))`, 'giu'), (_, k: string, dot: string, _sp: string, next: string) => SINGKATAN[k.toLowerCase()]! + (dot && (!next || /[\p{Lu}"']/u.test(next)) ? '.' : ''));
  s = s.replace(new RegExp(`(?<![\\p{L}\\d])(${Object.keys(SERAPAN).join('|')})(?![\\p{L}\\d])`, 'giu'), (k) => SERAPAN[k.toLowerCase()]!);
  // Simbol
  s = s.replace(/\s*&\s*/g, ' dan ').replace(/(?<=\d) ?\+ ?(?=\d)/g, ' tambah ').replace(/ ?= ?/g, ' sama dengan ').replace(/(?<=\p{L}) ?\/ ?(?=\p{L})/gu, ' atau ').replace(/%/g, ' persen ');
  s = s.replace(/(?:\.{2,}|…)(?=\s*\p{Ll})/gu, ',').replace(/\.{2,}|…/g, '.').replace(/ [-–—]+ |[–—]/g, ', ');
  // Sisa angka
  s = s.replace(/(?<=\p{L})(?=\d)/gu, ' ').replace(new RegExp(N, 'g'), (m, at: number, all: string) => bacaAngka(m) + (/\p{L}/u.test(all[at + m.length] ?? '') ? ' ' : ''));
  return tidy(s);
}

export function normalizeEnglish(input: string): string {
  return tidy(clean(input).replace(/\s*&\s*/g, ' and ').replace(/(\d) ?%/g, '$1 percent').replace(/(\d) ?km\/h\b/g, '$1 kilometers per hour').replace(/(\d) ?km\b/g, '$1 kilometers').replace(/(\d) ?°(?: ?C\b)?/g, '$1 degrees').replace(/ [-–—]+ |—/g, ', '));
}

export interface Segment { text: string; pause: number }
const MAX_SEGMENT = 260;
export const PAUSE = { sentence: 0.38, paragraph: 0.75, comma: 0.14 };

/** Potong per kalimat (dan per koma bila sangat panjang) beserta jeda sesudahnya, detik. */
export function splitSegments(text: string): Segment[] {
  const out: Segment[] = [];
  for (const par of text.split(/\n+/)) {
    for (const sentence of par.split(/(?<=[.!?…]["')]*)\s+(?=\S)/)) {
      let rest = sentence.trim();
      while (rest.length > MAX_SEGMENT) {
        const head = rest.slice(0, MAX_SEGMENT), cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
        const at = cut > 60 ? cut + 1 : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : MAX_SEGMENT;
        out.push({ text: rest.slice(0, at).trim(), pause: cut > 60 ? PAUSE.comma : 0.02 });
        rest = rest.slice(at).trim();
      }
      if (/[\p{L}\d]/u.test(rest)) out.push({ text: rest, pause: PAUSE.sentence });
    }
    if (out.length) out.at(-1)!.pause = PAUSE.paragraph;
  }
  return out;
}
