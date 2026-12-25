/**
 * Runtime dependency probe.
 *
 * An offline-installed plugin can be on disk, enabled in its profile, and still
 * never run: DSH imports its entry file, that file imports a normal
 * `dependencies` entry, and Node cannot resolve it. Nothing in DSH reports that
 * as a "missing dependency" — the row simply never comes up.
 *
 * This module answers the one question that matters, without importing the
 * plugin or running any of its code: for every `dependencies` /
 * `optionalDependencies` entry, would Node find it from the plugin's own
 * directory, and does the installed version satisfy the declared range?
 *
 * Resolution mirrors Node's: `<dir>/node_modules`, then every ancestor's
 * `node_modules`, then `NODE_PATH`. That is exactly why a package hoisted into a
 * shared directory resolves *only* what sits in that same chain — a sibling
 * profile's `node_modules` is not an ancestor of it.
 */

import { readFile } from 'node:fs/promises';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { satisfiesRange } from './semver-range.js';
import { analyzeDependencyUsage } from './usage.js';

/** Fields that describe what must be present at runtime. */
const RUNTIME_FIELDS = ['dependencies', 'optionalDependencies'];

/**
 * A specifier that is a plain semver range, and therefore checkable against the
 * installed version. Anything else (`file:`, `link:`, `workspace:`, `git+…`,
 * `https://…`, a dist-tag such as `latest`) is only checked for presence — the
 * version cannot be judged from the string alone.
 */
const SEMVER_RANGE = /^(?:\^|~|>=?|<=?|=|\d|\*|x(?:\b|\.)|X\.|v\d)/;

/** One package name, split into the path segments `<dir>/node_modules/<…>`. */
function segmentsOf(name) {
  return String(name).split('/').filter(Boolean);
}

/** Absolute paths Node would consult, from the plugin directory up to the drive root. */
function nodeModulesChain(directory) {
  const chain = [];
  let current = resolve(directory);
  for (;;) {
    chain.push(join(current, 'node_modules'));
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return chain;
}

/**
 * `NODE_PATH` entries, resolved. Node appends them after the ancestor chain, and
 * DSH sets it, so a dependency living there does resolve at runtime.
 */
function nodePathRoots() {
  return String(process.env.NODE_PATH ?? '')
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => resolve(entry));
}

/**
 * Module directories shipped by the DSH Host itself (inside Electron's
 * `app.asar`, or the checkout's `dsh/node_modules`).
 *
 * Offline plugins installed into a profile resolve the Host's own packages at
 * runtime: `undici`, `zod`, `ajv`, `yaml`, `js-yaml`, `@deepseek-ai/schemastery`
 * and friends are loaded from the Host bundle rather than from the plugin's
 * ancestor directories. A probe that only walks the plugin's filesystem
 * ancestors therefore reports them as missing even while the plugin is
 * running. These roots are appended after the plugin's own chain, exactly as
 * Host-provided modules are a fallback for the plugin.
 */
function hostModuleRoots() {
  const roots = [];
  const add = (value) => {
    if (typeof value !== 'string' || !value) return;
    const absolute = resolve(value);
    if (!roots.includes(absolute)) roots.push(absolute);
  };

  // Test/headless override, and a way to point at a non-Electron install.
  const fromEnv = process.env.DSH_HOST_NODE_MODULES;
  if (fromEnv) {
    for (const entry of fromEnv.split(delimiter)) add(entry.trim());
  }

  const resources = process.resourcesPath;
  if (typeof resources === 'string' && resources) {
    for (const base of ['app.asar', 'app.asar.unpacked', 'app']) {
      add(join(resources, base, 'dsh', 'node_modules'));
      add(join(resources, base, 'node_modules'));
    }
    add(join(resources, 'dsh', 'node_modules'));
  }

  if (typeof process.execPath === 'string' && process.execPath) {
    const exeDir = dirname(process.execPath);
    for (const prefix of [exeDir, join(exeDir, '..')]) {
      for (const base of ['app.asar', 'app.asar.unpacked', 'app']) {
        add(join(prefix, 'resources', base, 'dsh', 'node_modules'));
        add(join(prefix, 'resources', base, 'node_modules'));
      }
    }
  }

  // Ask the running resolver where packages the Host always ships live. This
  // also covers a development checkout whose Host modules are not under
  // `resources/`.
  for (const spec of ['@deepseek-ai/schemastery/package.json', '@deepseek-ai/schemastery', 'undici/package.json']) {
    try {
      const url = import.meta.resolve(spec);
      if (typeof url !== 'string' || !url.startsWith('file:')) continue;
      const file = fileURLToPath(url);
      const marker = `${sep}node_modules${sep}`;
      const index = file.lastIndexOf(marker);
      if (index >= 0) add(file.slice(0, index + marker.length - 1));
    } catch {
      /* not resolvable from this runtime: keep the filesystem candidates */
    }
  }
  return roots;
}

/**
 * Every `dependencies` / `optionalDependencies` entry of a manifest, deduplicated
 * and in declaration order.
 *
 * @param {object} manifest parsed `package.json`.
 * @returns {{ name: string, range: string, optional: boolean }[]}
 */
export function dependencySpecs(manifest) {
  const specs = [];
  const seen = new Set();
  for (const field of RUNTIME_FIELDS) {
    const declared = manifest?.[field];
    if (!declared || typeof declared !== 'object') continue;
    for (const [name, range] of Object.entries(declared)) {
      if (typeof name !== 'string' || !name || seen.has(name)) continue;
      seen.add(name);
      specs.push({ name, range: typeof range === 'string' && range ? range : '*', optional: field === 'optionalDependencies' });
    }
  }
  return specs;
}

/**
 * `peerDependencies`, which the Host is expected to provide. Reported for
 * information only: a peer is not something an offline plugin can install for
 * itself, and DSH supplies its own copies.
 */
export function peerSpecs(manifest) {
  const declared = manifest?.peerDependencies;
  if (!declared || typeof declared !== 'object') return [];
  const optional = manifest?.peerDependenciesMeta && typeof manifest.peerDependenciesMeta === 'object'
    ? manifest.peerDependenciesMeta
    : {};
  return Object.entries(declared)
    .filter(([name]) => typeof name === 'string' && name)
    .map(([name, range]) => ({
      name,
      range: typeof range === 'string' && range ? range : '*',
      optional: optional[name]?.optional === true,
    }));
}

/**
 * Locate one package the way Node would, from `directory` upwards.
 *
 * @returns `{ directory, version }` for the first hit, or `null`.
 */
async function locate(name, chain) {
  const segments = segmentsOf(name);
  if (!segments.length) return null;
  for (const root of chain) {
    const directory = join(root, ...segments);
    let manifest;
    try {
      manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    return { directory, version: typeof manifest?.version === 'string' ? manifest.version : '' };
  }
  return null;
}

/**
 * Probe a plugin's runtime dependencies.
 *
 * @param {object} manifest the plugin's parsed `package.json`.
 * @param {string} directory the plugin's real directory on disk.
 * @param {{ nodePath?: boolean, hostRoots?: boolean }} [options]
 *   `nodePath: false` skips `NODE_PATH`; `hostRoots: false` skips the DSH Host
 *   bundle directories (kept for tests that must not depend on the machine).
 * @returns {Promise<{
 *   checked: number,
 *   ok: boolean,
 *   missing: { name: string, range: string }[],
 *   mismatch: { name: string, range: string, installed: string, directory: string }[],
 *   optionalMissing: { name: string, range: string }[],
 *   peersMissing: { name: string, range: string, optional: boolean }[],
 * }>}
 */
export async function probeDependencies(manifest, directory, options = {}) {
  const specs = dependencySpecs(manifest);
  const chain = nodeModulesChain(directory);
  if (options.nodePath !== false) {
    for (const root of nodePathRoots()) {
      if (!chain.includes(root)) chain.push(root);
    }
  }
  if (options.hostRoots !== false) {
    for (const root of hostModuleRoots()) {
      if (!chain.includes(root)) chain.push(root);
    }
  }

  const result = {
    checked: specs.length,
    ok: true,
    missing: [],
    mismatch: [],
    optionalMissing: [],
    peersMissing: [],
    analysis: { entry: null, files: 0, complete: true, note: '' },
  };

  if (specs.length) {
    const located = await Promise.all(specs.map(async (spec) => ({ spec, found: await locate(spec.name, chain) })));
    for (const { spec, found } of located) {
      if (!found) {
        if (spec.optional) result.optionalMissing.push({ name: spec.name, range: spec.range });
        else result.missing.push({ name: spec.name, range: spec.range });
        continue;
      }
      const installed = found.version || '';
      if (!SEMVER_RANGE.test(spec.range) || !installed) continue;
      let satisfied = true;
      try {
        satisfied = satisfiesRange(installed, spec.range);
      } catch {
        // An unparsable declared range is not a missing dependency.
        satisfied = true;
      }
      if (!satisfied) result.mismatch.push({ name: spec.name, range: spec.range, installed, directory: found.directory });
    }
  }

  result.ok = result.missing.length === 0 && result.mismatch.length === 0;

  // Only unresolved entries need a usage verdict. Resolved ones are fine
  // whatever loads them, and skipping the scan keeps a fully healthy inventory
  // as cheap as it was before.
  const unresolved = [...result.missing, ...result.mismatch];
  if (unresolved.length) {
    const names = [...new Set(unresolved.map((item) => item.name))];
    let usage = {};
    try {
      const analyzed = await analyzeDependencyUsage(manifest, directory, names);
      usage = analyzed.usage;
      result.analysis = analyzed.analysis;
    } catch (error) {
      // Analysis is best-effort: an unreadable entry must not fail the probe.
      result.analysis = { entry: null, files: 0, complete: false, note: `依赖使用分析失败：${error?.message ?? error}` };
    }
    for (const item of unresolved) item.usage = usage[item.name] || 'unknown';
  }
  result.groups = dependencyGroups(result);

  const peers = peerSpecs(manifest);
  if (peers.length) {
    const located = await Promise.all(peers.map(async (spec) => ({ spec, found: await locate(spec.name, chain) })));
    for (const { spec, found } of located) {
      if (!found) result.peersMissing.push({ name: spec.name, range: spec.range, optional: spec.optional });
    }
  }

  return result;
}

/** Ordered usage buckets; every missing/mismatch item lands in exactly one. */
export const DEPENDENCY_USAGE_LABELS = {
  startup: '启动必需',
  lazy: '按需加载',
  unused: '未发现引用',
  unknown: '无法判断',
};

/**
 * Group a probe's missing/mismatch entries by how the Host entry uses them.
 * Items without a verdict (older probes, failed analysis) count as `unknown`.
 */
export function dependencyGroups(probe) {
  const groups = {};
  for (const key of Object.keys(DEPENDENCY_USAGE_LABELS)) groups[key] = { missing: [], mismatch: [] };
  for (const item of probe?.missing ?? []) {
    const key = item?.usage && groups[item.usage] ? item.usage : 'unknown';
    groups[key].missing.push(item);
  }
  for (const item of probe?.mismatch ?? []) {
    const key = item?.usage && groups[item.usage] ? item.usage : 'unknown';
    groups[key].mismatch.push(item);
  }
  return groups;
}

/**
 * One readable line for a probe result, used by the tool and the page.
 *
 * @param {ReturnType<typeof probeDependencies> extends Promise<infer T> ? T : never} probe
 * @returns {string} empty when everything resolves.
 */
export function describeDependencies(probe) {
  if (!probe || !probe.checked) return '';
  const groups = dependencyGroups(probe);
  const parts = [];
  for (const [key, label] of Object.entries(DEPENDENCY_USAGE_LABELS)) {
    const group = groups[key];
    const total = group.missing.length + group.mismatch.length;
    if (!total) continue;
    const details = [];
    if (group.missing.length) {
      const shown = group.missing.slice(0, 6).map((item) => item.name).join('、');
      details.push(`缺少 ${group.missing.length} 个（${shown}${group.missing.length > 6 ? ' 等' : ''}）`);
    }
    if (group.mismatch.length) {
      const shown = group.mismatch
        .slice(0, 4)
        .map((item) => `${item.name} 要 ${item.range}，解析到 ${item.installed}`)
        .join('、');
      details.push(`版本不符 ${group.mismatch.length} 个（${shown}${group.mismatch.length > 4 ? ' 等' : ''}）`);
    }
    parts.push(`${label}：${details.join('，')}`);
  }
  return parts.join('；');
}
