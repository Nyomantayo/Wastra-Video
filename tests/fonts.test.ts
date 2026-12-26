import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { addFonts, BUILTIN_FONTS, fontFace } from '../shared/fonts.ts';
import { drawCaption, type TextContext } from '../shared/text.ts';
import { Captions } from '../shared/project.ts';
import { allFonts, fontFile, readFont, useFont } from '../server/lib/fonts.ts';

test('semua file font bawaan ada dan terbaca, dengan gaya yang benar', () => {
  for (const f of BUILTIN_FONTS) for (const x of f.faces) {
    const file = join(import.meta.dirname, '..', 'assets', 'fonts', `${x.face}.ttf`);
    assert.ok(existsSync(file), `${x.face} tidak ada`);
    const b = readFileSync(file);
    assert.ok(readFont((at, len) => b.subarray(at, at + len)), `${x.face} tidak terbaca`);
  }
});
test('tiap font benar-benar menggambar hurufnya sendiri', () => {
  const ctx = createCanvas(8, 8).getContext('2d'), width = (font: string) => { ctx.font = font; return ctx.measureText('Hamburgefonstiv 0123').width; }, plain = width('100px "tidak-ada-sama-sekali", sans-serif');
  for (const f of BUILTIN_FONTS) for (const x of f.faces) assert.notEqual(width(`100px "${x.face}", sans-serif`), plain, `${x.face} jatuh ke font pengganti`);
});
test('gaya yang tidak tersedia memakai yang terdekat; font asing memakai Inter', () => {
  assert.equal(fontFace({ font: 'Poppins', bold: true, italic: true }), 'Poppins-700i');
  assert.equal(fontFace({ font: 'Caveat', bold: true, italic: true }), 'Caveat-700');
  assert.equal(fontFace({ font: 'DM Serif Display', bold: true, italic: true }), 'DMSerifDisplay-400i');
  assert.equal(fontFace({ font: 'Anton', bold: true, italic: false }), 'Anton-400');
  assert.equal(fontFace({ font: 'Tidak Ada', bold: true, italic: false }), 'Inter-700');
});
test('nama font bawaan tidak bisa ditimpa', () => {
  addFonts([{ name: 'Inter', source: 'mine', faces: [{ face: 'palsu', bold: false, italic: false }] }]);
  assert.equal(fontFace({ font: 'Inter', bold: false, italic: false }), 'Inter-400');
});
test('font komputer ikut terdaftar dan bisa dipakai', { skip: process.platform !== 'win32' }, () => {
  const system = allFonts().filter((f) => f.source === 'system');
  assert.ok(system.length > 20, `hanya ${system.length}`);
  assert.ok(!system.some((f) => /wingdings|webdings|marlett/i.test(f.name)), 'font simbol tidak ditawarkan');
  const arial = system.find((f) => f.name === 'Arial')!;
  assert.equal(arial.faces.length, 4);
  assert.ok(useFont('Arial'));
  assert.ok(existsSync(fontFile('Arial-700')));
  assert.equal(useFont('Font Yang Tidak Ada'), false);
});
test('file rusak ditolak', () => {
  assert.equal(readFont(() => Buffer.from('bukan font')), null);
});
test('teks otomatis memakai font pilihan', () => {
  const seen: string[] = [], ctx = createCanvas(400, 200).getContext('2d') as unknown as TextContext, spy = new Proxy(ctx, { set: (t, k, v) => { if (k === 'font') seen.push(v); return Reflect.set(t, k, v); }, get: (t, k) => { const v = Reflect.get(t, k); return typeof v === 'function' ? v.bind(t) : v; } });
  drawCaption(spy, Captions.parse({ style: 'klasik', font: 'Oswald' }), 'halo', 0, 400, 200);
  drawCaption(spy, Captions.parse({ style: 'klasik' }), 'halo', 0, 400, 200);
  assert.match(seen[0]!, /"Oswald-700"/);
  assert.match(seen.at(-1)!, /"Inter-700"/);
});
