#!/usr/bin/env node
// Packages the Chrome extension for one server. No dependencies.
//   node apps/extension/pack.mjs <output.zip | output-folder>
//   EXTENSION_SERVER_URL=https://hub.example.com   (default below)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), 'src');
const out = process.argv[2];
if (!out) throw new Error('Usage: pack.mjs <output.zip | output-folder>');
const server = new URL(process.env.EXTENSION_SERVER_URL || 'https://creative.digital-activation.com');
if (server.protocol !== 'https:' && server.hostname !== 'localhost') throw new Error('EXTENSION_SERVER_URL must be https');

const files = readdirSync(src, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(src, path.join(e.parentPath, e.name))).sort().map((name) => {
  let data = readFileSync(path.join(src, name));
  // Match patterns cannot contain a port.
  if (/\.(js|json)$/.test(name)) data = Buffer.from(data.toString().replaceAll('__SERVER_MATCH__', `${server.protocol}//${server.hostname}/*`).replaceAll('__SERVER__', server.origin));
  return { name: name.split(path.sep).join('/'), data };
});

if (!out.endsWith('.zip')) {
  for (const f of files) { mkdirSync(path.dirname(path.join(out, f.name)), { recursive: true }); writeFileSync(path.join(out, f.name), f.data); }
} else {
  const local = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(`ist-creative-hub-extension/${f.name}`), body = deflateRawSync(f.data);
    const meta = Buffer.alloc(26); // version, flags, method, time, date, crc, sizes, name length, extra length
    meta.writeUInt16LE(20, 0); meta.writeUInt16LE(0x800, 2); meta.writeUInt16LE(8, 4); meta.writeUInt16LE(0x21, 8);
    meta.writeUInt32LE(crc32(f.data), 10); meta.writeUInt32LE(body.length, 14); meta.writeUInt32LE(f.data.length, 18); meta.writeUInt16LE(name.length, 22);
    local.push(Buffer.from('PK\x03\x04', 'latin1'), meta, name, body);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), meta, tail, name);
    offset += 30 + name.length + body.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, Buffer.concat([...local, dir, end]));
}
console.log(`Extension for ${server.origin} -> ${out}`);
