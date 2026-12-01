/** Offline plugin inventory, update checks and safe replacement. */

import { mkdir, mkdtemp, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { checkSource, describeSource, inferSource, normalizeSource } from './sources.js';
import { extractTarball } from './tar.js';
import { pathExists, readJson, readJsonBounded, writeJsonAtomic } from './fsutil.js';
import { safeName } from './versions.js';

const SELF_NAME = 'dsh-offline-updater';
const MAX_DOWNLOAD = 80 * 1024 * 1024;
const MAX_BACKUPS = 3;

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function unique(values) {
  return [...new Set(values.filter(Boolean).map((value) => resolve(String(value))))];
}

function inPnpmStore(target) {
  return target.includes(`${sep}.pnpm${sep}`);
}

function canonicalSource(source) {
  if (!source || source.kind === 'auto') return '';
  if (source.kind === 'none') return 'none';
  if (source.kind === 'npm') return `npm:${source.name}`;
  if (source.kind === 'github') {
    return `github:${source.owner}/${source.repo}${source.ref ? `#${source.ref}` : ''}`;
  }
  if (source.kind === 'tarball') return `tar:${source.url}`;
  return '';
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const count = Math.max(1, Math.min(limit, items.length));
  async function run() {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: count }, run));
  return results;
}

async function findPackageRoot(directory) {
  if (await pathExists(join(directory, 'package.json'))) return directory;
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const directories = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  if (directories.length === 1) {
    const candidate = join(directory, directories[0].name);
    if (await pathExists(join(candidate, 'package.json'))) return candidate;
  }
  return null;
}

async function download(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'dsh-offline-updater/0.1.0' },
    });
    if (!response.ok) throw new Error(`下载失败：HTTP ${response.status} ${response.statusText}`);
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > MAX_DOWNLOAD) throw new Error(`压缩包过大（${declared} 字节），已拒绝下载。`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_DOWNLOAD) throw new Error(`压缩包过大（${buffer.length} 字节），已拒绝下载。`);
    return buffer;
  } finally {
    clearTimeout(timer);
  }
}

export function createUpdater(options) {
  const config = options?.config ?? {};
  const log = options?.log ?? console;
  const packageRoot = options?.packageRoot;

  const dataDir = config.dataDir
    ? resolve(String(config.dataDir))
    : process.env.DSH_PROFILE_DIR
      ? join(process.env.DSH_PROFILE_DIR, '.dsh-offline-updater')
      : join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'offline-updater');

  const sourcesFile = join(dataDir, 'sources.json');
  const historyFile = join(dataDir, 'history.json');

  let queue = Promise.resolve();
  let busy = false;

  function exclusive(task) {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function roots() {
    const configured = Array.isArray(config.roots) ? config.roots : [];
    const discovered = [];
    if (process.env.DSH_PROFILE_DIR) {
      discovered.push(join(process.env.DSH_PROFILE_DIR, 'node_modules'));
      // Profile plugins are often hoisted one level above the profile directory.
      discovered.push(join(dirname(process.env.DSH_PROFILE_DIR), 'node_modules'));
    }
    if (packageRoot) discovered.push(dirname(packageRoot));
    if (process.env.DSH_HOME) {
      discovered.push(join(process.env.DSH_HOME, 'node_modules'));
      discovered.push(join(process.env.DSH_HOME, 'profiles', 'node_modules'));
    }
    return unique([...configured, ...discovered]);
  }

  async function loadSources() {
    return readJson(sourcesFile, {});
  }

  async function loadHistory() {
    const history = await readJson(historyFile, { entries: [] });
    return Array.isArray(history?.entries) ? history : { entries: [] };
  }

  async function lastEntry(name) {
    const history = await loadHistory();
    for (let index = history.entries.length - 1; index >= 0; index -= 1) {
      if (history.entries[index].name === name) return history.entries[index];
    }
    return null;
  }

  async function candidateDirectories(root) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    const directories = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const directory = join(root, entry.name);
      if (entry.name.startsWith('@')) {
        const scoped = await readdir(directory, { withFileTypes: true }).catch(() => []);
        for (const child of scoped) {
          if (child.name.startsWith('.')) continue;
          if (!child.isDirectory() && !child.isSymbolicLink()) continue;
          directories.push(join(directory, child.name));
        }
      } else {
        directories.push(directory);
      }
    }
    return directories;
  }

  async function scan() {
    const sources = await loadSources();
    const found = new Map();
    for (const root of roots()) {
      for (const directory of await candidateDirectories(root)) {
        let pkg;
        try {
          pkg = await readJsonBounded(join(directory, 'package.json'));
        } catch {
          continue;
        }
        if (!pkg || typeof pkg.name !== 'string' || pkg.name === SELF_NAME) continue;
        const hasPatch = Boolean(pkg.dsh?.bundle?.patch) || (await pathExists(join(directory, 'cordis.patch.yml')));
        if (!pkg.dsh && !hasPatch) continue;
        if (found.has(pkg.name)) continue;

        let realDirectory = directory;
        let linked = false;
        try {
          const resolved = await realpath(directory);
          linked = resolved !== directory;
          realDirectory = resolved;
        } catch {
          // keep the path as-is when it cannot be resolved
        }

        let override = null;
        let sourceError;
        if (typeof sources[pkg.name] === 'string' && sources[pkg.name].trim()) {
          try {
            override = normalizeSource(sources[pkg.name], pkg.name);
          } catch (error) {
            sourceError = error instanceof Error ? error.message : String(error);
          }
        }
        const source = override ?? inferSource(pkg) ?? { kind: 'npm', name: pkg.name };

        found.set(pkg.name, {
          name: pkg.name,
          version: typeof pkg.version === 'string' ? pkg.version : '0.0.0',
          description: typeof pkg.description === 'string' ? pkg.description : '',
          directory,
          realDirectory,
          linked,
          root,
          managed: inPnpmStore(realDirectory),
          source,
          sourceError,
          override: Boolean(override),
          pkg,
        });
      }
    }
    return [...found.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  function publicRecord(record) {
    return {
      name: record.name,
      version: record.version,
      description: record.description,
      path: record.linked ? `${record.directory} -> ${record.realDirectory}` : record.realDirectory,
      realPath: record.realDirectory,
      linked: record.linked,
      managed: record.managed,
      source: describeSource(record.source),
      override: record.override,
      sourceError: record.sourceError ?? null,
      canUpdate: !record.managed && !record.realDirectory.includes('app.asar'),
    };
  }

  async function list() {
    const records = await scan();
    const history = await loadHistory();
    const last = new Map();
    for (const entry of history.entries) last.set(entry.name, entry);
    return {
      dataDir,
      roots: roots(),
      plugins: records.map((record) => ({
        ...publicRecord(record),
        backup: last.has(record.name)
          ? {
              version: last.get(record.name).from,
              updatedTo: last.get(record.name).to,
              at: last.get(record.name).at,
            }
          : null,
      })),
    };
  }

  async function resolveFor(record, sources) {
    if (record.sourceError) return { error: record.sourceError };
    const raw = sources[record.name];
    if (typeof raw === 'string' && raw.trim()) {
      try {
        return { source: normalizeSource(raw, record.name) };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    }
    return { source: record.source };
  }

  async function checkInternal(records, names, sources, options2 = {}) {
    const wanted = names?.length ? new Set(names) : null;
    const selected = wanted ? records.filter((record) => wanted.has(record.name)) : records;
    const results = await mapLimit(selected, Number(config.concurrency) || 4, async (record) => {
      const resolved = await resolveFor(record, sources);
      const base = { name: record.name, current: record.version, source: describeSource(resolved.source ?? record.source) };
      if (resolved.error) return { ...base, status: 'error', latest: null, note: resolved.error };
      if (resolved.source.kind === 'none' || resolved.source.kind === 'auto') {
        return { ...base, status: 'unknown', latest: null, note: '未设置可用的更新源。' };
      }
      const entry = await lastEntry(record.name);
      try {
        const check = await checkSource(record, resolved.source, {
          registry: config.registry,
          githubToken: config.githubToken || process.env.GITHUB_TOKEN,
          knownSha: entry?.sha,
          timeoutMs: Number(config.timeoutMs) || 20000,
        });
        return { ...base, ...check };
      } catch (error) {
        return {
          ...base,
          status: 'error',
          latest: null,
          note: error instanceof Error ? error.message : String(error),
        };
      }
    });
    return results;
  }

  async function check(names) {
    return exclusive(async () => {
      busy = true;
      try {
        const records = await scan();
        const results = await checkInternal(records, names, await loadSources());
        return { results };
      } finally {
        busy = false;
      }
    });
  }

  async function pruneBackups(record) {
    const prefix = `.offline-updater-backup-${safeName(record.name)}-`;
    const parent = dirname(record.realDirectory);
    const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
    const candidates = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
      const full = join(parent, entry.name);
      try {
        const info = await stat(full);
        candidates.push({ path: full, time: info.mtimeMs });
      } catch {
        // ignore
      }
    }
    candidates.sort((left, right) => right.time - left.time);
    for (const stale of candidates.slice(MAX_BACKUPS)) {
      await rm(stale.path, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async function replaceWith(record, packageRoot2, check, toVersion) {
    const target = record.realDirectory;
    if (inPnpmStore(target)) {
      throw new Error(
        '该插件由 pnpm 管理（位于 .pnpm 存储中），直接替换会破坏包管理器状态。请用 DSH 的插件更新或重新安装，而不是离线替换。',
      );
    }
    if (target.includes('app.asar')) throw new Error('这是 DSH 安装目录内的内置插件，不能替换。');

    const parent = dirname(target);
    const backup = join(parent, `.offline-updater-backup-${safeName(record.name)}-${stamp()}`);
    const staged = join(parent, `.offline-updater-new-${safeName(record.name)}-${stamp()}`);
    let movedOld = false;
    try {
      await rename(packageRoot2, staged).catch(async (error) => {
        // Renaming across devices is not expected (staging lives beside the target),
        // but fall back to a copy so the update can still proceed.
        log.warn?.(`[${SELF_NAME}] rename staging failed: ${error?.message ?? error}`);
        await mkdir(staged, { recursive: true });
        const { cp } = await import('node:fs/promises');
        await cp(packageRoot2, staged, { recursive: true });
        await rm(packageRoot2, { recursive: true, force: true });
      });

      await rename(target, backup);
      movedOld = true;
      try {
        await rename(staged, target);
      } catch (error) {
        await rename(backup, target).catch(() => undefined);
        movedOld = false;
        throw new Error(`替换失败，已恢复原目录：${error instanceof Error ? error.message : String(error)}`);
      }
    } catch (error) {
      if (movedOld) await rename(backup, target).catch(() => undefined);
      await rm(staged, { recursive: true, force: true }).catch(() => undefined);
      if (error instanceof Error && error.message.includes('EPERM')) {
        throw new Error('文件被占用，无法替换。请先完全退出并重启 DSH，再重试本次更新。');
      }
      throw error;
    }

    const history = await loadHistory();
    history.entries.push({
      name: record.name,
      target,
      linkPath: record.directory,
      backupPath: backup,
      from: record.version,
      to: toVersion || check.latest?.version || '',
      source: describeSource(record.source),
      sha: check.latest?.commit ?? check.latest?.sha,
      at: new Date().toISOString(),
    });
    if (history.entries.length > 100) history.entries = history.entries.slice(-100);
    await writeJsonAtomic(historyFile, history).catch((error) => {
      log.warn?.(`[${SELF_NAME}] history write failed: ${error?.message ?? error}`);
    });
    await pruneBackups(record).catch(() => undefined);
    return backup;
  }

  async function update(request = {}) {
    if (request.confirm !== true) throw new Error('更新会替换插件目录，需要 confirm: true。');
    return exclusive(async () => {
      busy = true;
      try {
        const records = await scan();
        const wanted = request.all ? records : records.filter((record) => (request.names ?? []).includes(record.name));
        if (!wanted.length) throw new Error('没有匹配的插件。');
        const sources = await loadSources();
        const checked = await checkInternal(records, wanted.map((record) => record.name), sources);
        const byName = new Map(checked.map((entry) => [entry.name, entry]));
        const results = [];

        for (const record of wanted) {
          const check = byName.get(record.name);
          if (!check || check.status === 'error') {
            results.push({ name: record.name, ok: false, message: check?.note ?? '检查更新失败。' });
            continue;
          }
          if (check.status === 'current' && request.force !== true) {
            results.push({ name: record.name, ok: true, skipped: true, message: '已是最新版本。' });
            continue;
          }
          if (!check.latest?.url) {
            results.push({ name: record.name, ok: false, message: check.note || '没有可下载的新版本。' });
            continue;
          }
          if (check.status === 'unknown' && request.force !== true) {
            results.push({ name: record.name, ok: false, message: `${check.note} 如确认要更新，请使用 force。` });
            continue;
          }

          const parent = dirname(record.realDirectory);
          let staging = null;
          try {
            const buffer = await download(check.latest.url, Number(config.downloadTimeoutMs) || 120000);
            staging = await mkdtemp(join(parent, '.offline-updater-download-'));
            await extractTarball(buffer, staging, { strip: 1 });
            let packageRoot2 = await findPackageRoot(staging);
            if (!packageRoot2) {
              await rm(staging, { recursive: true, force: true });
              staging = await mkdtemp(join(parent, '.offline-updater-download-'));
              await extractTarball(buffer, staging, { strip: 0 });
              packageRoot2 = await findPackageRoot(staging);
            }
            if (!packageRoot2) throw new Error('压缩包里没有 package.json。');

            const pkg = await readJsonBounded(join(packageRoot2, 'package.json'));
            if (pkg.name !== record.name) {
              throw new Error(`压缩包内包名是 ${pkg.name || '(空)'}，与已安装插件 ${record.name} 不一致，已拒绝替换。`);
            }
            if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
              throw new Error('压缩包 package.json 缺少有效的 version。');
            }
            const patch = pkg.dsh?.bundle?.patch;
            if (!pkg.dsh && !(await pathExists(join(packageRoot2, 'cordis.patch.yml')))) {
              throw new Error('压缩包不是 DSH 插件包（缺少 dsh 字段或 cordis.patch.yml）。');
            }
            if (patch && !(await pathExists(join(packageRoot2, patch)))) {
              throw new Error(`压缩包缺少 bundle patch：${patch}`);
            }

            const backup = await replaceWith(record, packageRoot2, check, pkg.version);
            if (packageRoot2 !== staging) await rm(staging, { recursive: true, force: true }).catch(() => undefined);
            staging = null;
            results.push({
              name: record.name,
              ok: true,
              from: record.version,
              to: pkg.version,
              backupPath: backup,
              restartRequired: true,
              message: `已更新 ${record.version} -> ${pkg.version}，重启 DSH 后生效。`,
            });
          } catch (error) {
            results.push({
              name: record.name,
              ok: false,
              message: error instanceof Error ? error.message : String(error),
            });
          } finally {
            if (staging) await rm(staging, { recursive: true, force: true }).catch(() => undefined);
          }
        }
        return { results };
      } finally {
        busy = false;
      }
    });
  }

  async function rollback(request = {}) {
    if (request.confirm !== true) throw new Error('回滚会替换插件目录，需要 confirm: true。');
    const name = String(request.name ?? '');
    if (!name) throw new Error('需要插件名。');
    return exclusive(async () => {
      busy = true;
      try {
        const history = await loadHistory();
        let index = -1;
        for (let cursor = history.entries.length - 1; cursor >= 0; cursor -= 1) {
          const entry = history.entries[cursor];
          if (entry.name === name && entry.backupPath) {
            index = cursor;
            break;
          }
        }
        if (index < 0) throw new Error(`没有 ${name} 的可用备份。`);
        const entry = history.entries[index];
        if (!(await pathExists(entry.backupPath))) throw new Error('备份目录已不存在，无法回滚。');

        const target = entry.target;
        let trash = null;
        if (await pathExists(target)) {
          trash = join(dirname(target), `.offline-updater-rolledback-${safeName(name)}-${stamp()}`);
          await rename(target, trash);
        }
        try {
          await rename(entry.backupPath, target);
        } catch (error) {
          if (trash) await rename(trash, target).catch(() => undefined);
          throw new Error(`回滚失败：${error instanceof Error ? error.message : String(error)}`);
        }
        if (trash) await rm(trash, { recursive: true, force: true }).catch(() => undefined);
        history.entries.splice(index, 1);
        await writeJsonAtomic(historyFile, history).catch((error) => {
          log.warn?.(`[${SELF_NAME}] history write failed: ${error?.message ?? error}`);
        });
        return { name, restoredTo: entry.from, restartRequired: true };
      } finally {
        busy = false;
      }
    });
  }

  async function setSource(name, rawSource) {
    if (!name) throw new Error('需要插件名。');
    const source = normalizeSource(rawSource, name);
    const sources = await loadSources();
    const canonical = canonicalSource(source);
    if (!canonical) delete sources[name];
    else sources[name] = canonical;
    await writeJsonAtomic(sourcesFile, sources);
    return { name, source: canonical || 'auto' };
  }

  return {
    dataDir,
    list: () => list(),
    check: (names) => check(names),
    update,
    rollback,
    setSource,
    isBusy: () => busy,
  };
}