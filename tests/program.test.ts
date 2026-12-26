/** FFmpeg yang dipasang lewat Chocolatey atau Scoop: yang ada di PATH hanya perantaranya. */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { realProgram } from '../server/lib/program.ts';

const base = mkdtempSync(join(tmpdir(), 'wastra-program-')), skip = process.platform !== 'win32' && 'hanya Windows';
const put = (...at: string[]) => { const file = join(base, ...at); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, ''); return file; };

test('perantara Scoop dan Chocolatey diganti program aslinya', { skip }, () => {
  const scoop = put('scoop', 'apps', 'ffmpeg', 'current', 'bin', 'ffmpeg.exe');
  put('scoop', 'shims', 'ffmpeg.exe'); writeFileSync(join(base, 'scoop', 'shims', 'ffmpeg.shim'), `path = "${scoop}"\r\n`);
  assert.equal(realProgram('ffmpeg', join(base, 'scoop', 'shims')), scoop);
  // Program yang tidak menjawab --shimgen-noop: dicari di folder paketnya. hostname.exe hanya mewakili sebuah program kecil.
  const pack = put('chocolatey', 'lib', 'ffmpeg-full', 'tools', 'ffmpeg-9.1-full_build', 'bin', 'ffmpeg.exe');
  mkdirSync(join(base, 'chocolatey', 'bin')); copyFileSync('C:/Windows/System32/hostname.exe', join(base, 'chocolatey', 'bin', 'ffmpeg.exe'));
  assert.equal(realProgram('ffmpeg', join(base, 'chocolatey', 'bin')), pack);
});
test('program biasa dipakai apa adanya', { skip }, () => {
  const own = put('alat', 'ffmpeg.exe');
  assert.equal(realProgram('ffmpeg', `${join(base, 'kosong')};${join(base, 'alat')};${join(base, 'scoop', 'shims')}`), own);
  assert.equal(realProgram(own, ''), own);
  assert.equal(realProgram('ffmpeg', join(base, 'kosong')), 'ffmpeg');
});
