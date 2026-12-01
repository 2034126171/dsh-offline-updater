/** Small filesystem helpers (JSON state, bounded reads, existence checks). */

import { mkdir, open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function pathExists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

export async function readJson(target, fallback) {
  try {
    return JSON.parse(await readFile(target, 'utf8'));
  } catch {
    return fallback;
  }
}

export async function readJsonBounded(target, maxBytes = 1024 * 1024) {
  const info = await stat(target);
  if (info.size > maxBytes) throw new Error(`file is larger than ${maxBytes} bytes: ${target}`);
  return JSON.parse(await readFile(target, 'utf8'));
}

export async function readTextBounded(target, maxBytes = 1024 * 1024) {
  const info = await stat(target);
  if (info.size > maxBytes) return '';
  const handle = await open(target, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(info.size, maxBytes));
    await handle.read(buffer, 0, buffer.length, 0);
    return buffer.toString('utf8');
  } finally {
    await handle.close();
  }
}

export async function writeJsonAtomic(target, value) {
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, target);
}