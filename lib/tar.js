/** Minimal safe tar reader used for npm and GitHub tarballs. */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const MAX_UNPACKED = 256 * 1024 * 1024;

function isGzip(buffer) {
  return buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
}

function readString(buffer, start, length) {
  let end = start;
  const limit = Math.min(start + length, buffer.length);
  while (end < limit && buffer[end] !== 0) end += 1;
  return buffer.subarray(start, end).toString('utf8');
}

function readOctal(buffer, start, length) {
  const first = buffer[start];
  if (first & 0x80) {
    let value = 0;
    for (let index = start; index < start + length; index += 1) {
      const byte = index === start ? buffer[index] & 0x7f : buffer[index];
      value = value * 256 + byte;
    }
    return value;
  }
  const text = readString(buffer, start, length).trim();
  return text ? Number.parseInt(text, 8) || 0 : 0;
}

function cstring(buffer) {
  const end = buffer.indexOf(0);
  return (end < 0 ? buffer : buffer.subarray(0, end)).toString('utf8');
}

function applyPax(data, target) {
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space < 0) return;
    const length = Number.parseInt(data.subarray(offset, space).toString('utf8'), 10);
    if (!Number.isFinite(length) || length <= 0 || offset + length > data.length) return;
    const record = data.subarray(space + 1, offset + length).toString('utf8');
    const equals = record.indexOf('=');
    if (equals > 0) {
      const key = record.slice(0, equals);
      let value = record.slice(equals + 1);
      if (value.endsWith('\n')) value = value.slice(0, -1);
      target[key] = value;
    }
    offset += length;
  }
}

function safeParts(rawPath) {
  const normalized = String(rawPath).replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)) {
    throw new Error(`tarball contains an absolute path: ${rawPath}`);
  }
  const parts = normalized.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..')) {
    throw new Error(`tarball contains a parent traversal path: ${rawPath}`);
  }
  return parts;
}

/**
 * Extract a .tar, .tar.gz or .tgz buffer into `destination`.
 * `strip` removes leading path components (npm uses one "package" component).
 */
export async function extractTarball(input, destination, options = {}) {
  const strip = Number.isInteger(options.strip) ? options.strip : 1;
  let archive = input;
  if (isGzip(archive)) {
    archive = gunzipSync(archive, { maxOutputLength: MAX_UNPACKED });
  }
  if (archive.length > MAX_UNPACKED) throw new Error('tarball is too large after decompression');

  let offset = 0;
  let longName = '';
  let pax = {};
  let globalPax = {};
  let files = 0;
  let bytes = 0;

  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512);
    let empty = true;
    for (let index = 0; index < 512; index += 1) {
      if (header[index] !== 0) {
        empty = false;
        break;
      }
    }
    if (empty) break;

    const rawName = readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    const type = String.fromCharCode(header[156] || 0x30);
    const size = readOctal(header, 124, 12);
    if (!Number.isFinite(size) || size < 0) throw new Error('tarball has an invalid entry size');

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > archive.length) throw new Error('tarball is truncated');
    const data = archive.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === 'x') {
      applyPax(data, pax);
      continue;
    }
    if (type === 'g') {
      applyPax(data, globalPax);
      continue;
    }
    if (type === 'L') {
      longName = cstring(data);
      continue;
    }
    if (type === 'K') continue;

    const meta = { ...globalPax, ...pax };
    const combined = meta.path || longName || (prefix ? `${prefix}/${rawName}` : rawName);
    longName = '';
    pax = {};

    let parts;
    try {
      parts = safeParts(combined);
    } catch (error) {
      throw error;
    }
    parts = parts.slice(strip);
    if (!parts.length) continue;
    const target = join(destination, ...parts);

    if (type === '5') {
      await mkdir(target, { recursive: true });
      continue;
    }
    if (type !== '0' && type !== '\0' && type !== '7') continue;
    if (target === destination) continue;

    await mkdir(dirname(target), { recursive: true });
    const mode = (readOctal(header, 100, 8) & 0o777) || 0o644;
    await writeFile(target, data, { mode });
    files += 1;
    bytes += size;
  }

  return { files, bytes };
}