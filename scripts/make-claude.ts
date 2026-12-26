/**
 * Membuat Wastra-Video.mcpb, ekstensi untuk Claude Desktop. Dipasang dari Settings > Desktop app > Extensions, tanpa mengedit berkas pengaturan.
 * Isinya scripts/claude/index.mjs, daftar alat dari server/mcp.ts, logo, dan keterangannya. Jalankan: npm run claude
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createMcpServer } from '../server/mcp.ts';

const ROOT = join(import.meta.dirname, '..');

/** Daftar alat dan panduannya, untuk ditampilkan selama aplikasinya belum menyala. */
export async function snapshot() {
  const [here, there] = InMemoryTransport.createLinkedPair(), client = new Client({ name: 'make-claude', version: '1' });
  await createMcpServer('http://127.0.0.1:0').connect(there);
  await client.connect(here);
  const lists = { 'tools/list': await client.listTools(), 'prompts/list': await client.listPrompts(), 'resources/list': await client.listResources(), 'resources/templates/list': await client.listResourceTemplates() };
  const initialize = { capabilities: client.getServerCapabilities()!, serverInfo: client.getServerVersion()!, instructions: client.getInstructions() };
  await client.close();
  return { versions: SUPPORTED_PROTOCOL_VERSIONS, initialize, lists, known: { 'prompts/get': 1, 'resources/read': 1, 'completion/complete': 1, 'logging/setLevel': 1 } };
}

export async function makeExtension(dir: string, file: string): Promise<void> {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }, saved = await snapshot();
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(ROOT, 'scripts/claude/index.mjs'), join(dir, 'index.mjs'));
  copyFileSync(join(ROOT, 'LICENSE'), join(dir, 'LICENSE'));
  writeFileSync(join(dir, 'alat.json'), JSON.stringify(saved));
  const c = createCanvas(512, 512), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(await loadImage(join(ROOT, 'assets/brand/logo.png')), 0, 0, 512, 512);
  writeFileSync(join(dir, 'icon.png'), c.toBuffer('image/png'));
  const url = 'https://github.com/Nyomantayo/Wastra-Video';
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
    manifest_version: '0.3', name: 'wastra-video', display_name: 'Wastra Video', version,
    description: 'Edit video biasa dan 360 derajat di Wastra Video dengan bahasa sehari-hari.',
    long_description: 'Claude melihat rekamanmu, menyusun scene, mengarahkan kamera, menambahkan voice over, teks, dan musik, lalu mengekspor. Hasilnya langsung terlihat di jendela Wastra Video.\n\n**Wastra Video harus menyala** selama Claude bekerja: klik dua kali start.bat di foldernya.\n\nPotongan gambar dari videomu yang dilihat Claude dikirim ke Anthropic. File videonya tetap di komputermu.',
    author: { name: 'Wastra Video contributors', url }, repository: { type: 'git', url: `${url}.git` }, homepage: url, support: `${url}/issues`,
    icon: 'icon.png', license: 'MIT', keywords: ['video', '360', 'insta360', 'editor'],
    server: { type: 'node', entry_point: 'index.mjs', mcp_config: { command: 'node', args: ['${__dirname}/index.mjs'], env: {} } },
    tools: saved.lists['tools/list'].tools.map((t) => ({ name: t.name, description: t.title ?? t.name })), tools_generated: true, prompts_generated: true,
    compatibility: { platforms: ['win32'], runtimes: { node: '>=18.0.0' } },
  }, null, 2));
  rmSync(`${file}.zip`, { force: true });
  execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe'), ['-a', '-cf', `${file}.zip`, '-C', dir, 'manifest.json', 'index.mjs', 'alat.json', 'icon.png', 'LICENSE']);
  renameSync(`${file}.zip`, file);
}

if (import.meta.main) {
  const file = join(ROOT, 'Wastra-Video.mcpb');
  await makeExtension(join(ROOT, 'dist/claude'), file);
  console.log(`${file} (${Math.round(statSync(file).size / 1000)} KB)`);
}
