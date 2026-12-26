/** Offline plugin inventory, update checks and safe replacement. */

import { mkdir, mkdtemp, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { checkSource, classifyRecordedSpec, describeSource, inferSource, normalizeSource, sourceFromRecorded } from './sources.js';
import { extractTarball } from './tar.js';
import { pathExists, readJson, readJsonBounded, writeJsonAtomic } from './fsutil.js';
import { dependencySpecs, probeDependencies } from './deps.js';
import { evaluateCompatibility } from './compat.js';
import { safeName } from './versions.js';

const SELF_NAME = 'dsh-offline-updater';
const MAX_DOWNLOAD = 80 * 1024 * 1024;
const MAX_BACKUPS = 3;

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/** The exact shape `stamp()` produces, e.g. `2026-12-18T15-04-00-343Z`. */
const BACKUP_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

/**
 * Is `entryName` a backup directory that belongs to `pluginName`?
 *
 * A plain `startsWith(prefix)` is not enough: the prefix for `dsh-plugin` is
 * `.offline-updater-backup-dsh-plugin-`, which is also the start of the backup
 * of `dsh-plugin-wallpaper-engine`. Matching the timestamp suffix exactly keeps
 * one plugin's backups (and rollback targets) from being attributed to another
 * plugin whose name merely begins with the same characters.
 */
function isBackupOf(entryName, pluginName) {
  const prefix = `.offline-updater-backup-${safeName(pluginName)}-`;
  if (!entryName.startsWith(prefix)) return false;
  return BACKUP_STAMP.test(entryName.slice(prefix.length));
}

/**
 * The file Node would load for a package: `exports["."]` (string or `default`),
 * else `main`. Returns an empty string when the package declares neither, in
 * which case there is no declared entry to enforce.
 */
function resolveEntryFile(pkg) {
  const exported = pkg?.exports;
  let entry = '';
  if (typeof exported === 'string') entry = exported;
  else if (exported && typeof exported === 'object') {
    const root = exported['.'] ?? exported;
    if (typeof root === 'string') entry = root;
    else if (root && typeof root === 'object') {
      entry = root.default ?? root.import ?? root.require ?? '';
    }
  }
  if (!entry && typeof pkg?.main === 'string') entry = pkg.main;
  if (typeof entry !== 'string' || !entry.trim()) return '';
  return entry.trim().replace(/^\.\//, '');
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

const NPM_INSTALL_ARGS = [
  'install',
  '--omit=dev',
  '--no-audit',
  '--no-fund',
  '--no-package-lock',
  // Peer dependencies are the Host's job (cordis, react, DSH packages); an
  // offline plugin must not pull its own copies, nor fail when a peer is not on
  // the registry.
  '--legacy-peer-deps',
  '--loglevel=error',
];

/**
 * Run `npm install` inside one plugin directory so its declared `dependencies`
 * land in `<plugin>/node_modules` — the one place Node is guaranteed to look,
 * whatever directory the plugin was hoisted into.
 *
 * Only the arguments above are passed; nothing from the request reaches the
 * command line. The npm executable is resolved by the OS (`.cmd` shims on
 * Windows need a shell), and the parent environment is passed through so the
 * user's registry, proxy and cache settings still apply.
 */
function runNpmInstall(directory, options = {}) {
  const timeoutMs = Number(options.timeoutMs) || 600000;
  // On Windows npm is a `.cmd` shim, which Node cannot spawn without a shell.
  // Go through cmd.exe explicitly with one fixed command line instead of
  // `shell: true` + an argument array (which triggers DEP0190).
  const command = process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : 'npm';
  const args = process.platform === 'win32'
    ? ['/d', '/s', '/c', `npm ${NPM_INSTALL_ARGS.join(' ')}`]
    : NPM_INSTALL_ARGS;
  return new Promise((resolveResult, rejectResult) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd: directory,
        env: { ...process.env, npm_config_yes: 'true' },
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      rejectResult(error);
      return;
    }
    let output = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      output += `\n等待 npm 超过 ${Math.round(timeoutMs / 1000)} 秒，已终止。`;
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }, timeoutMs);
    timer.unref?.();
    const append = (chunk) => {
      output = (output + chunk.toString('utf8')).slice(-8000);
      options.onOutput?.(output);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      rejectResult(new Error(`无法启动 npm：${error.code || error.message}。请确认 npm 在 PATH 中。`));
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolveResult({ code: code ?? -1, output: output.trim() });
    });
  });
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
  /** Provided by the Host half: asks DSH to reload one bundle in place. */
  const reloadPlugin = typeof options?.reloadPlugin === 'function' ? options.reloadPlugin : null;
  /** Provided by the Host half: reads DSH's live Loader state (which plugins are enabled/running). */
  const runtimeStatus = typeof options?.runtimeStatus === 'function' ? options.runtimeStatus : null;
  /** Provided by the Host half: the running DSH / Node / platform facts versions are judged against. */
  const runtimeFacts = typeof options?.runtimeFacts === 'function' ? options.runtimeFacts : null;

  const dataDir = config.dataDir
    ? resolve(String(config.dataDir))
    : process.env.DSH_PROFILE_DIR
      ? join(process.env.DSH_PROFILE_DIR, '.dsh-offline-updater')
      : join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'offline-updater');

  const sourcesFile = join(dataDir, 'sources.json');
  const historyFile = join(dataDir, 'history.json');
  const settingsFile = join(dataDir, 'settings.json');

  let queue = Promise.resolve();
  let busy = false;
  let progress = null;

  const STEPS = ['准备', '下载', '解压', '校验', '替换', '完成'];
  const SETTINGS_DEFAULTS = { sidebarEntry: true, tabEntry: true };

  function publish(next) {
    progress = { ...(progress ?? {}), ...next };
  }

  function getProgress() {
    return progress;
  }

  async function readSettings() {
    const stored = await readJson(settingsFile, {});
    return { ...SETTINGS_DEFAULTS, ...(stored && typeof stored === 'object' ? stored : {}) };
  }

  async function writeSettings(patch) {
    const current = await readSettings();
    const next = { ...current, ...(patch && typeof patch === 'object' ? patch : {}) };
    if (typeof next.sidebarEntry !== 'boolean') next.sidebarEntry = current.sidebarEntry;
    if (typeof next.tabEntry !== 'boolean') next.tabEntry = current.tabEntry;
    await writeJsonAtomic(settingsFile, next);
    return next;
  }

  function exclusive(task) {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Describe one scan root in terms of what it belongs to, so the page can group
   * plugins by the profile (or workspace) they were installed into.
   *
   * @param root absolute `node_modules` directory.
   * @returns `{ id, label, kind }`; `id` is stable and used as the group key.
   */
  function describeRoot(root) {
    const normalised = resolve(root).replace(/[\\/]+$/, '');
    const home = process.env.DSH_HOME ? resolve(process.env.DSH_HOME) : '';
    const profileDir = process.env.DSH_PROFILE_DIR ? resolve(process.env.DSH_PROFILE_DIR) : '';

    // A named profile's own node_modules: profiles/<name>/node_modules
    const profilesDir = home ? join(home, 'profiles') : '';
    if (profilesDir) {
      const relative = normalised.slice(profilesDir.length).replace(/^[\\/]/, '');
      const parts = relative.split(/[\\/]/).filter(Boolean);
      if (normalised.startsWith(profilesDir) && parts.length === 2 && parts[1] === 'node_modules') {
        return { id: `profile:${parts[0]}`, label: `${parts[0]} 配置`, kind: 'profile', name: parts[0] };
      }
      if (normalised === join(profilesDir, 'node_modules')) {
        return { id: 'shared', label: '所有配置共享', kind: 'shared', name: '' };
      }
    }

    if (profileDir && normalised === join(profileDir, 'node_modules')) {
      const name = basename(profileDir);
      return { id: `profile:${name}`, label: `${name} 配置`, kind: 'profile', name };
    }
    if (home && normalised === join(home, 'node_modules')) {
      return { id: 'home', label: 'DSH 主目录', kind: 'home', name: '' };
    }
    if (packageRoot && normalised === resolve(dirname(packageRoot))) {
      return { id: 'workspace', label: '本插件所在目录', kind: 'workspace', name: '' };
    }
    return { id: `custom:${normalised}`, label: normalised, kind: 'custom', name: '' };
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
      const home = process.env.DSH_HOME;
      discovered.push(join(home, 'node_modules'));
      discovered.push(join(home, 'profiles', 'node_modules'));
      // Each named profile keeps its own node_modules; plugins installed into a
      // specific profile live there and nowhere else.
      const profiles = join(home, 'profiles');
      try {
        for (const entry of readdirSync(profiles, { withFileTypes: true })) {
          // `profiles/node_modules` is a shared hoist directory, not a profile.
          if (!entry.isDirectory() || entry.name === 'node_modules') continue;
          discovered.push(join(profiles, entry.name, 'node_modules'));
        }
      } catch {
        // No profiles directory yet: the fixed roots above still apply.
      }
    }
    return unique([...configured, ...discovered]);
  }

  async function loadSources() {
    return readJson(sourcesFile, {});
  }

  /**
   * Read every profile's manifest once, so a plugin can be matched to the
   * dependency spec DSH recorded for it. This is the only place the install
   * origin (npm / Git / local link) is written down; package.json's `repository`
   * field only says where the code is hosted, not how the plugin was installed.
   *
   * @returns Map of profile name -> its `dependencies` object.
   */
  async function loadProfileManifests() {
    const home = process.env.DSH_HOME ? resolve(process.env.DSH_HOME) : null;
    const dirs = [];
    if (home) {
      const profiles = join(home, 'profiles');
      try {
        for (const entry of readdirSync(profiles, { withFileTypes: true })) {
          if (entry.isDirectory() && entry.name !== 'node_modules') dirs.push({ name: entry.name, dir: join(profiles, entry.name) });
        }
      } catch {
        /* no profiles directory */
      }
    }
    if (process.env.DSH_PROFILE_DIR) {
      const dir = resolve(process.env.DSH_PROFILE_DIR);
      if (!dirs.some((item) => resolve(item.dir) === dir)) dirs.push({ name: basename(dir), dir });
    }
    const manifests = new Map();
    for (const item of dirs) {
      const manifest = await readJson(join(item.dir, 'package.json'), null);
      if (manifest && typeof manifest === 'object' && manifest.dependencies && typeof manifest.dependencies === 'object') {
        manifests.set(item.name, manifest.dependencies);
      }
    }
    return manifests;
  }

  /**
   * Find the dependency spec recorded for a plugin: first in its own profile's
   * manifest, then in any other profile (shared hoists are declared once).
   * Returns `{ profile, spec }` or null.
   */
  function recordedSpecFor(name, group, manifests) {
    const profileName = group.kind === 'profile' ? group.id.replace(/^profile:/, '') : null;
    if (profileName && manifests.has(profileName)) {
      const deps = manifests.get(profileName);
      if (Object.hasOwn(deps, name)) return { profile: profileName, spec: deps[name] };
    }
    for (const [profile, deps] of manifests) {
      if (Object.hasOwn(deps, name)) return { profile, spec: deps[name] };
    }
    return null;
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
    const manifests = await loadProfileManifests();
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

        const group = describeRoot(root);
        const recorded = recordedSpecFor(pkg.name, group, manifests);
        // The install origin is what the profile manifest recorded (npm / Git /
        // local link). Package.json's `repository` only says where the code is
        // hosted — almost every npm package points at GitHub — so it must not be
        // used as the origin.
        let origin = recorded
          ? {
              kind: classifyRecordedSpec(recorded.spec).kind,
              spec: recorded.spec,
              profile: recorded.profile,
              transitive: false,
              parent: null,
            }
          : null;
        // A package not listed directly can still be a dependency pulled in by a
        // direct dependency (for example a meta bundle's sub-plugins); its origin
        // is the same registry the parent came from.
        if (!origin) {
          for (const [profile, deps] of manifests) {
            for (const [parentName, parentSpec] of Object.entries(deps)) {
              if (parentName === pkg.name) continue;
              const parentDir = join(root, ...parentName.split('/'));
              const parentPkg = await readJson(join(parentDir, 'package.json'), null).catch(() => null);
              if (parentPkg && parentPkg.dependencies && Object.hasOwn(parentPkg.dependencies, pkg.name)) {
                const parentKind = classifyRecordedSpec(parentSpec).kind;
                origin = {
                  kind: parentKind === 'npm' ? 'npm' : parentKind,
                  spec: `${parentName}@${parentPkg.dependencies[pkg.name]}`,
                  profile,
                  transitive: true,
                  parent: `${parentName}@${parentPkg.version ?? ''}`,
                };
                break;
              }
            }
            if (origin) break;
          }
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

        // Update source precedence: explicit override, then the recorded install
        // origin when it can be fetched (npm range or GitHub spec), then inferred
        // from package metadata. A transitive dependency is fetched through its
        // parent, so it is judged like the parent's origin.
        let source;
        let sourceBasis;
        if (override) {
          source = override;
          sourceBasis = 'override';
        } else {
          const fromRecorded = origin
            ? origin.kind === 'npm'
              ? { kind: 'npm', name: pkg.name }
              : origin.kind === 'git' || origin.kind === 'tarball'
                ? sourceFromRecorded(pkg.name, origin.spec)
                : null
            : null;
          if (fromRecorded) {
            source = fromRecorded;
            sourceBasis = 'recorded';
          } else {
            source = inferSource(pkg) ?? { kind: 'npm', name: pkg.name };
            sourceBasis = 'inferred';
          }
        }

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
          sourceBasis,
          origin,
          sourceError,
          override: Boolean(override),
          pkg,
        });
      }
    }
    return [...found.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  function publicRecord(record) {
    const group = describeRoot(record.root);
    return {
      name: record.name,
      version: record.version,
      description: record.description,
      path: record.linked ? `${record.directory} -> ${record.realDirectory}` : record.realDirectory,
      realPath: record.realDirectory,
      linked: record.linked,
      managed: record.managed,
      source: describeSource(record.source),
      sourceBasis: record.sourceBasis,
      /** How DSH installed it, read from the profile manifest: npm / git / local / unknown. */
      origin: record.origin,
      override: record.override,
      sourceError: record.sourceError ?? null,
      canUpdate: !record.managed && !record.realDirectory.includes('app.asar'),
      /** The scan root this plugin was found under, as a stable group. */
      group: { id: group.id, label: group.label, kind: group.kind },
    };
  }

  /**
   * Merge DSH's live Loader state into each plugin record.
   *
   * A package can be on disk and still not run: only a bundle selected in the
   * profile, or a row some bundle inserts, is loaded. The Loader is the only
   * authority on that, so every record carries an explicit `runtime` verdict
   * instead of letting the page guess from the install path.
   *
   * @returns Map of package name -> `{ status, enabled, phase, diagnostic, rowCount }`,
   * or an empty map when the plugin manager is unavailable.
   */
  async function collectRuntime() {
    if (!runtimeStatus) return new Map();
    try {
      const live = await runtimeStatus();
      const map = new Map();
      for (const entry of Array.isArray(live) ? live : []) {
        if (!entry || typeof entry.name !== 'string') continue;
        map.set(entry.name, entry);
      }
      return map;
    } catch (error) {
      log.warn?.(`[${SELF_NAME}] runtime status unavailable: ${error?.message ?? error}`);
      return new Map();
    }
  }

  /** Runtime facts used to judge whether an installed plugin version fits. */
  async function currentRuntime() {
    let runtime = {
      dsh: null,
      node: process.versions?.node ? `v${process.versions.node}` : null,
      platform: process.platform,
    };
    try {
      if (runtimeFacts) runtime = { ...runtime, ...(await runtimeFacts()) };
    } catch {
      /* keep the local Node/platform facts */
    }
    return runtime;
  }

  /** Describe one record's runtime state for the page. */
  function runtimeOf(record, live) {
    const state = live.get(record.name);
    if (!state) {
      return {
        status: 'not-registered',
        label: '未启用',
        enabled: false,
        phase: null,
        diagnostic: null,
      };
    }
    // DSH's own plugin manager marks a bundle "异常" (problem) when it carries
    // an admission error — typically an installed version incompatible with
    // the running DSH. The bundle is not enabled, so it never reaches the
    // Loader rows; without this branch it would look merely "未启用".
    if (state.error) {
      return {
        status: 'problem',
        label: '异常',
        enabled: state.enabled === true,
        phase: state.phase ?? null,
        diagnostic: state.error,
        code: state.errorCode ?? null,
      };
    }
    if (state.enabled === false) {
      return {
        status: 'disabled',
        label: '已禁用',
        enabled: false,
        phase: state.phase ?? null,
        diagnostic: state.diagnostic ?? null,
      };
    }
    if (state.phase === 'active') {
      return {
        status: 'running',
        label: '运行中',
        enabled: true,
        phase: 'active',
        diagnostic: null,
      };
    }
    if (state.phase === 'failed') {
      return {
        status: 'failed',
        label: '加载失败',
        enabled: true,
        phase: 'failed',
        diagnostic: state.diagnostic ?? null,
      };
    }
    return {
      status: 'loading',
      label: state.phase === 'pending' ? '等待加载' : '加载中',
      enabled: true,
      phase: state.phase ?? null,
      diagnostic: null,
    };
  }

  /**
   * A per-page-load memo for dependency probes.
   *
   * The inventory is listed on every state request, and a probe costs a handful
   * of `package.json` reads per declared dependency. Memoising by directory and
   * declared version keeps one page load to one probe per plugin while still
   * re-probing after an install or an update (the version key changes).
   */
  function createDependencyProbe() {
    const cache = new Map();
    return async (record) => {
      const key = `${record.realDirectory}|${record.version}`;
      const cached = cache.get(key);
      if (cached) return cached;
      const task = probeDependencies(record.pkg, record.realDirectory).catch((error) => {
        log.warn?.(`[${SELF_NAME}] dependency probe failed for ${record.name}: ${error?.message ?? error}`);
        return null;
      });
      cache.set(key, task);
      return task;
    };
  }

  async function list() {
    const records = await scan();
    const history = await pruneStaleHistory();
    const live = await collectRuntime();
    const runtime = await currentRuntime();
    const probe = createDependencyProbe();
    const plugins = [];
    for (const record of records) {
      const backups = await backupRecords(record, history);
      const latest = backups[0] ?? null;
      plugins.push({
        ...publicRecord(record),
        runtime: runtimeOf(record, live),
        compatibility: evaluateCompatibility(record.pkg, runtime),
        dependencies: await probe(record),
        backups,
        backup: latest
          ? {
              version: latest.from,
              updatedTo: latest.to,
              at: latest.at,
              atMs: Date.parse(latest.at) || null,
              path: latest.path,
            }
          : null,
      });
    }
    // Group order: named profiles first (desktop, web, headless…), then the shared
    // hoist directory, the DSH home, this plugin's own workspace, and finally any
    // hand-configured root. Within a group the scan already sorts by name.
    const kindRank = { profile: 0, shared: 1, home: 2, workspace: 3, custom: 4 };
    const groups = [];
    for (const plugin of plugins) {
      let group = groups.find((item) => item.id === plugin.group.id);
      if (!group) {
        group = { ...plugin.group, count: 0, plugins: [] };
        groups.push(group);
      }
      group.count += 1;
      group.plugins.push(plugin);
    }
    groups.sort((left, right) => {
      const rank = (kindRank[left.kind] ?? 9) - (kindRank[right.kind] ?? 9);
      if (rank !== 0) return rank;
      return left.label.localeCompare(right.label);
    });
    return { dataDir, roots: roots(), plugins, groups };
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
    const runtime = await currentRuntime();
    const probe = createDependencyProbe();
    const live = await collectRuntime();
    const results = await mapLimit(selected, Number(config.concurrency) || 4, async (record) => {
      const resolved = await resolveFor(record, sources);
      const base = {
        name: record.name,
        current: record.version,
        source: describeSource(resolved.source ?? record.source),
        runtimeStatus: runtimeOf(record, live).status,
        compatibility: evaluateCompatibility(record.pkg, runtime),
        dependencies: await probe(record),
      };
      if (resolved.error) return { ...base, status: 'error', latest: null, versions: [], recommended: null, note: resolved.error };
      if (resolved.source.kind === 'none' || resolved.source.kind === 'auto') {
        return { ...base, status: 'unknown', latest: null, versions: [], recommended: null, note: '未设置可用的更新源。' };
      }
      const entry = await lastEntry(record.name);
      try {
        const check = await checkSource(record, resolved.source, {
          registry: config.registry,
          githubToken: config.githubToken || process.env.GITHUB_TOKEN,
          knownSha: entry?.sha,
          timeoutMs: Number(config.timeoutMs) || 20000,
          runtime,
        });
        return { ...base, ...check, runtime };
      } catch (error) {
        return {
          ...base,
          status: 'error',
          latest: null,
          versions: [],
          recommended: null,
          runtime,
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
    const parent = dirname(record.realDirectory);
    const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
    const candidates = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isBackupOf(entry.name, record.name)) continue;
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

  /**
   * Every backup directory that actually exists for one plugin, newest first.
   * History supplies the recorded versions; a backup with no history row (an older
   * update whose row was pruned) still reports the version its own package.json holds.
   */
  async function backupRecords(record, history) {
    const parent = dirname(record.realDirectory);
    const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
    const rows = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isBackupOf(entry.name, record.name)) continue;
      const path = join(parent, entry.name);
      let info;
      try {
        info = await stat(path);
      } catch {
        continue;
      }
      const recorded = history.entries.find((item) => item.name === record.name && item.backupPath === path);
      let version = recorded?.from ?? '';
      if (!version) {
        const pkg = await readJson(join(path, 'package.json'), null);
        if (typeof pkg?.version === 'string') version = pkg.version;
      }
      rows.push({
        path,
        from: version || '未知',
        to: recorded?.to ?? record.version,
        at: recorded?.at ?? new Date(info.mtimeMs).toISOString(),
        source: recorded?.source ?? '',
        size: info.mtimeMs,
      });
    }
    rows.sort((left, right) => (left.at < right.at ? 1 : left.at > right.at ? -1 : 0));
    return rows.map(({ size, ...row }) => row);
  }

  /** Drop history rows whose backup directory no longer exists. */
  async function pruneStaleHistory() {
    const history = await loadHistory();
    const kept = [];
    for (const entry of history.entries) {
      if (entry.backupPath && (await pathExists(entry.backupPath))) kept.push(entry);
    }
    if (kept.length !== history.entries.length) {
      history.entries = kept;
      await writeJsonAtomic(historyFile, history).catch((error) => {
        log.warn?.(`[${SELF_NAME}] history prune failed: ${error?.message ?? error}`);
      });
    }
    return history;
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
      const startedAt = Date.now();
      publish({
        active: true,
        step: '准备',
        stepIndex: 0,
        total: STEPS.length,
        name: '',
        done: 0,
        totalNames: 0,
        message: '正在准备…',
        startedAt,
        finishedAt: null,
        results: [],
      });
      try {
        const records = await scan();
        const wanted = request.all ? records : records.filter((record) => (request.names ?? []).includes(record.name));
        if (!wanted.length) throw new Error('没有匹配的插件。');
        publish({ totalNames: wanted.length, message: `共 ${wanted.length} 个插件` });
        const sources = await loadSources();
        publish({ step: '准备', stepIndex: 0, message: '检查上游版本…' });
        const checked = await checkInternal(records, wanted.map((record) => record.name), sources);
        const byName = new Map(checked.map((entry) => [entry.name, entry]));
        const results = [];

        for (const record of wanted) {
          const index = results.length;
          const check = byName.get(record.name);
          publish({ name: record.name, done: index, message: `${record.name}：检查结果` });
          if (!check || check.status === 'error') {
            results.push({ name: record.name, ok: false, message: check?.note ?? '检查更新失败。' });
            publish({ results: [...results] });
            continue;
          }
          if (check.status === 'current' && request.force !== true) {
            results.push({ name: record.name, ok: true, skipped: true, message: '已是最新版本。' });
            publish({ results: [...results] });
            continue;
          }
          if (!check.latest?.url) {
            results.push({ name: record.name, ok: false, message: check.note || '没有可下载的新版本。' });
            publish({ results: [...results] });
            continue;
          }
          // An explicitly chosen version from the candidate list wins over "latest".
          const wantedVersion = typeof request.version === 'string' ? request.version : '';
          if (wantedVersion) {
            const chosen = (check.versions ?? []).find((item) => item.version === wantedVersion || item.tag === wantedVersion);
            if (!chosen) {
              results.push({ name: record.name, ok: false, message: `上游没有 ${wantedVersion} 这个版本。` });
              publish({ results: [...results] });
              continue;
            }
            if (chosen.sourceOnly === true) {
              results.push({ name: record.name, ok: false, message: '所选版本只有源码，缺少构建产物，已拒绝替换。' });
              publish({ results: [...results] });
              continue;
            }
            if (chosen.compatibility?.compatible === false && request.allowIncompatible !== true) {
              results.push({ name: record.name, ok: false, message: `所选版本与当前环境不兼容：${chosen.compatibility.reasons.join('；')}` });
              publish({ results: [...results] });
              continue;
            }
            check.latest = { ...chosen, version: chosen.version, url: chosen.url };
          }
          if (check.status === 'unknown' && request.force !== true && !wantedVersion) {
            results.push({ name: record.name, ok: false, message: `${check.note} 如确认要更新，请使用 force。` });
            publish({ results: [...results] });
            continue;
          }
          if (check.sourceOnly === true && !wantedVersion) {
            results.push({ name: record.name, ok: false, message: check.note || '上游只有源码，缺少构建产物，已拒绝替换。' });
            publish({ results: [...results] });
            continue;
          }

          const parent = dirname(record.realDirectory);
          let staging = null;
          try {
            publish({ name: record.name, step: '下载', stepIndex: 1, message: `下载 ${check.latest.url}` });
            const buffer = await download(check.latest.url, Number(config.downloadTimeoutMs) || 120000);
            publish({ step: '解压', stepIndex: 2, message: '解压并暂存新版本…' });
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

            publish({ step: '校验', stepIndex: 3, message: '校验包名与 bundle 声明…' });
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

            // A GitHub source tarball ships sources only. Installing it over a built
            // package leaves `main` pointing at a lib/ that was never compiled, which
            // makes the plugin fail to import on the next load — refuse that swap
            // instead of breaking the install.
            const entry = resolveEntryFile(pkg);
            if (entry && !(await pathExists(join(packageRoot2, entry)))) {
              const previousEntry = resolveEntryFile(record.pkg);
              const previousHad = previousEntry && (await pathExists(join(record.realDirectory, previousEntry)));
              throw new Error(
                previousHad
                  ? `压缩包缺少入口文件 ${entry}（GitHub 源码包不含构建产物）。已拒绝替换，避免插件无法加载；请改用 npm 源或带构建产物的 tarball。`
                  : `压缩包缺少入口文件 ${entry}，已拒绝替换。`,
              );
            }

            publish({ step: '替换', stepIndex: 4, message: `替换目录（备份旧版本）…` });
            const backup = await replaceWith(record, packageRoot2, check, pkg.version);
            if (packageRoot2 !== staging) await rm(staging, { recursive: true, force: true }).catch(() => undefined);
            staging = null;

            publish({ step: '完成', stepIndex: 5, message: '重新加载插件…' });
            const reload = await tryReload(record.name);
            results.push({
              name: record.name,
              ok: true,
              from: record.version,
              to: pkg.version,
              backupPath: backup,
              restartRequired: !reload.reloaded,
              reloaded: reload.reloaded,
              reloadNote: reload.reason,
              message: reload.reloaded
                ? `已更新 ${record.version} -> ${pkg.version}，并已重新加载插件。`
                : `已更新 ${record.version} -> ${pkg.version}；${reload.reason}`,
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
          publish({ done: results.length, results: [...results] });
        }
        publish({ step: '完成', stepIndex: 5, message: '全部处理完成。' });
        return { results };
      } finally {
        busy = false;
        if (progress) {
          progress = { ...progress, active: false, finishedAt: Date.now(), message: '已完成' };
          const timer = setTimeout(() => {
            if (progress && !progress.active) progress = null;
          }, 120000);
          timer.unref?.();
        }
      }
    });
  }

  async function rollback(request = {}) {
    if (request.confirm !== true) throw new Error('回滚会替换插件目录，需要 confirm: true。');
    const name = String(request.name ?? '');
    if (!name) throw new Error('需要插件名。');
    return exclusive(async () => {
      busy = true;
      const startedAt = Date.now();
      publish({
        active: true,
        step: '替换',
        stepIndex: 4,
        total: STEPS.length,
        name,
        done: 0,
        totalNames: 1,
        message: `正在回滚 ${name}…`,
        startedAt,
        finishedAt: null,
        results: [],
      });
      try {
        const records = await scan();
        const record = records.find((item) => item.name === name);
        if (!record) throw new Error(`找不到插件 ${name}，它可能已被移除。`);
        const history = await loadHistory();
        const backups = await backupRecords(record, history);

        // An explicit backupPath picks one of several backups; otherwise take the newest.
        let chosen = null;
        if (typeof request.backupPath === 'string' && request.backupPath) {
          chosen = backups.find((item) => item.path === resolve(request.backupPath));
          if (!chosen) throw new Error('指定的备份不存在或不属于该插件。');
        } else if (typeof request.at === 'string' && request.at) {
          chosen = backups.find((item) => item.at === request.at);
        }
        if (!chosen) chosen = backups[0];
        if (!chosen) throw new Error(`没有 ${name} 的可用备份。`);

        const target = record.realDirectory;
        if (inPnpmStore(target)) throw new Error('该插件由 pnpm 管理，无法直接回滚。');
        if (target.includes('app.asar')) throw new Error('这是 DSH 安装目录内的内置插件，不能回滚。');

        let trash = null;
        if (await pathExists(target)) {
          trash = join(dirname(target), `.offline-updater-rolledback-${safeName(name)}-${stamp()}`);
          await rename(target, trash);
        }
        try {
          await rename(chosen.path, target);
        } catch (error) {
          if (trash) await rename(trash, target).catch(() => undefined);
          throw new Error(`回滚失败：${error instanceof Error ? error.message : String(error)}`);
        }
        if (trash) await rm(trash, { recursive: true, force: true }).catch(() => undefined);

        const remaining = history.entries.filter(
          (entry) => !(entry.name === name && entry.backupPath === chosen.path),
        );
        history.entries = remaining;
        await writeJsonAtomic(historyFile, history).catch((error) => {
          log.warn?.(`[${SELF_NAME}] history write failed: ${error?.message ?? error}`);
        });

        const reload = await tryReload(name);
        return {
          name,
          restoredTo: chosen.from,
          backupPath: chosen.path,
          remaining: (await backupRecords(record, history)).length,
          restartRequired: !reload.reloaded,
          reload,
        };
      } finally {
        busy = false;
        if (progress) {
          progress = { ...progress, active: false, finishedAt: Date.now(), message: '已完成' };
          const timer = setTimeout(() => {
            if (progress && !progress.active) progress = null;
          }, 120000);
          timer.unref?.();
        }
      }
    });
  }

  /**
   * Ask DSH to load the freshly written code without a full restart: the plugin
   * manager disables and re-enables the bundle, which drives its HMR lifecycle.
   * Returns a report instead of throwing so an update still counts as done when
   * the plugin is not a managed bundle.
   */
  async function tryReload(pluginName) {
    if (!reloadPlugin) return { reloaded: false, reason: '当前运行环境不支持热重载，请重启 DSH。' };
    if (pluginName === SELF_NAME) {
      return { reloaded: false, reason: '这是本插件自身，需要重启 DSH 才会加载新代码。' };
    }
    try {
      const outcome = await reloadPlugin(pluginName);
      if (outcome && outcome.reloaded) return { reloaded: true, reason: outcome.reason ?? '已重新加载。' };
      return { reloaded: false, reason: outcome?.reason ?? '未能重新加载，请重启 DSH。' };
    } catch (error) {
      return {
        reloaded: false,
        reason: `未能重新加载（${error instanceof Error ? error.message : String(error)}），请重启 DSH。`,
      };
    }
  }

  /** Reload one plugin in place, without touching its files. */
  async function reload(request = {}) {
    const name = String(request.name ?? '');
    if (!name) throw new Error('需要插件名。');
    if (name === SELF_NAME) {
      return {
        name,
        reloaded: false,
        reason: '这是本插件自身：重新加载会让当前页面失去连接，请重启 DSH 或刷新页面。',
      };
    }
    // No scan() gate here: a plugin installed by pnpm is invisible to the offline
    // scan yet still loaded, and reloading it is exactly what a manual update needs.
    const outcome = await tryReload(name);
    return { name, reloaded: outcome.reloaded, reason: outcome.reason };
  }

  /** Delete one backup directory (and its history row) for a plugin. */
  async function deleteBackup(request = {}) {
    const name = String(request.name ?? '');
    if (!name) throw new Error('需要插件名。');
    const records = await scan();
    const record = records.find((item) => item.name === name);
    if (!record) throw new Error(`找不到插件 ${name}。`);
    const history = await loadHistory();
    const backups = await backupRecords(record, history);

    let targets;
    if (request.all === true) {
      targets = backups;
    } else {
      const path = typeof request.backupPath === 'string' && request.backupPath ? resolve(request.backupPath) : '';
      const at = typeof request.at === 'string' ? request.at : '';
      if (path || at) {
        const chosen = backups.find((item) => (path && item.path === path) || (at && item.at === at));
        if (!chosen) throw new Error('指定的备份不存在或不属于该插件。');
        targets = [chosen];
      } else {
        if (!backups.length) throw new Error(`没有 ${name} 的可用备份。`);
        targets = [backups[0]];
      }
    }
    if (!targets.length) throw new Error(`没有 ${name} 的可用备份。`);

    for (const target of targets) {
      const parent = dirname(target.path);
      if (parent !== dirname(record.realDirectory) || !isBackupOf(basename(target.path), record.name)) {
        throw new Error(`拒绝删除非本插件的备份目录：${target.path}`);
      }
      await rm(target.path, { recursive: true, force: true });
    }

    const removed = new Set(targets.map((item) => item.path));
    history.entries = history.entries.filter((entry) => !(entry.name === name && removed.has(entry.backupPath)));
    await writeJsonAtomic(historyFile, history);
    return {
      name,
      deleted: targets.map((item) => ({ from: item.from, at: item.at })),
      remaining: (await backupRecords(record, history)).length,
    };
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

  /**
   * Install a plugin's declared runtime dependencies into its own directory.
   *
   * Update/rollback only replace source code; they never add the the packages a
   * plugin's `package.json` says it needs. For an offline or hoisted plugin that
   * gap is what makes rows fail to import. This runs `npm install` with `cwd`
   * set to the plugin's real directory and then re-probes to prove the missing
   * entries are gone; it reports honestly when they are not.
   */
  async function installDependencies(request = {}) {
    const name = String(request.name ?? '');
    if (!name) throw new Error('需要插件名。');
    if (request.confirm !== true) throw new Error('补装依赖会写入插件目录，需要 confirm: true。');
    return exclusive(async () => {
      busy = true;
      const startedAt = Date.now();
      publish({
        active: true,
        step: '依赖',
        stepIndex: 0,
        total: 1,
        name,
        done: 0,
        totalNames: 1,
        message: `正在为 ${name} 安装依赖…`,
        startedAt,
        finishedAt: null,
        results: [],
      });
      try {
        const records = await scan();
        const record = records.find((item) => item.name === name);
        if (!record) throw new Error(`找不到插件 ${name}。`);
        if (record.managed) {
          throw new Error('该插件由 pnpm 管理（位于 .pnpm 存储中），请用包管理器补装依赖，而不是写进它的目录。');
        }
        const specs = dependencySpecs(record.pkg);
        if (!specs.length) throw new Error(`${name} 没有声明运行时依赖，无需补装。`);
        const before = await probeDependencies(record.pkg, record.realDirectory);
        const wanted = [...before.missing, ...before.mismatch].map((item) => item.name);
        if (!wanted.length) {
          return { name, ok: true, alreadyComplete: true, installed: [], probe: before, message: '依赖已经齐全，无需安装。' };
        }
        publish({ message: `npm install（${wanted.length} 个缺失或版本不符的依赖）…` });
        const { code, output } = await runNpmInstall(record.realDirectory, { timeoutMs: config.npmTimeoutMs });
        const tail = output.split('\n').slice(-6).join('\n');
        if (code !== 0) {
          throw new Error(`npm install 失败（退出码 ${code}）${tail ? `：${tail}` : '。'}`);
        }
        const after = await probeDependencies(record.pkg, record.realDirectory);
        const reload = await tryReload(name);
        return {
          name,
          ok: after.ok,
          alreadyComplete: false,
          installed: wanted,
          probe: after,
          reload,
          restartRequired: !reload.reloaded,
        };
      } finally {
        busy = false;
        if (progress) {
          progress = { ...progress, active: false, finishedAt: Date.now(), message: '已完成' };
          const timer = setTimeout(() => {
            if (progress && !progress.active) progress = null;
          }, 120000);
          timer.unref?.();
        }
      }
    });
  }

  return {
    dataDir,
    list: () => list(),
    check: (names) => check(names),
    update,
    rollback,
    deleteBackup,
    reload,
    installDependencies,
    setSource,
    readSettings,
    writeSettings,
    progress: () => getProgress(),
    isBusy: () => busy,
  };
}
