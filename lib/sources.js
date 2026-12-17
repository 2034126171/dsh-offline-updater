/** Resolve an update source and check it for a newer release. */

import { isNewer, normalizeVersion } from './versions.js';
import { evaluateCompatibility, isBundleManifest, pickRecommended } from './compat.js';

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;

export function parseGithub(value) {
  let text = String(value ?? '').trim().replace(/^github:/i, '');
  text = text.replace(/^git\+/i, '');
  let match = /^git@github\.com:([^/]+)\/([^/#]+?)(?:\.git)?(?:#(.+))?$/i.exec(text);
  if (!match) {
    match = /^(?:https?:\/\/)?(?:www\.)?github\.com[/:]([^/]+)\/([^/#?]+?)(?:\.git)?(?:[#?](.+))?\/?$/i.exec(text);
  }
  if (!match) {
    match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:#(.+))?$/.exec(text);
  }
  if (!match) return null;
  return {
    owner: match[1],
    repo: match[2].replace(/\.git$/i, ''),
    ref: match[3] ? decodeURIComponent(match[3]) : undefined,
  };
}

export function inferSource(pkg) {
  const candidates = [];
  if (typeof pkg.repository === 'string') candidates.push(pkg.repository);
  else if (pkg.repository && typeof pkg.repository.url === 'string') candidates.push(pkg.repository.url);
  if (typeof pkg.homepage === 'string') candidates.push(pkg.homepage);
  for (const candidate of candidates) {
    const github = parseGithub(candidate);
    if (github) return { kind: 'github', ...github };
  }
  if (typeof pkg.name === 'string') return { kind: 'npm', name: pkg.name };
  return null;
}

/** A recorded dependency value that resolves outside a registry (mirrors DSH's own rule). */
const NON_REGISTRY_VALUE = /^(?!(?:npm|jsr|workspace|catalog):)[a-z][a-z0-9+.-]*:|^[^@/:\s]+@[^:/\s]+:/i;

/**
 * Classify the dependency spec a profile manifest records for a plugin. This is
 * the install origin DSH itself shows ("代码来源"): a registry range/tag means
 * the plugin was installed from npm, a `github:` / `git+` spec from Git, and a
 * `link:` / `file:` spec from a local directory.
 *
 * @param spec raw value from `dependencies` in the profile's package.json.
 * @returns `{ kind: 'npm' | 'git' | 'local' | 'unknown', spec }`.
 */
export function classifyRecordedSpec(spec) {
  const raw = String(spec ?? '').trim();
  if (!raw) return { kind: 'unknown', spec: raw };
  if (/^(file|link|workspace):/i.test(raw)) return { kind: 'local', spec: raw };
  // A direct tarball URL is an archive install, not a Git repository.
  if (/^https?:\/\//i.test(raw) && /\.(?:tgz|tar\.gz)(?:[?#].*)?$/i.test(raw)) return { kind: 'tarball', spec: raw };
  if (NON_REGISTRY_VALUE.test(raw)) return { kind: 'git', spec: raw };
  return { kind: 'npm', spec: raw };
}

/** The package name inside an `npm:name@range` alias, when the spec is one. */
function npmAliasName(spec) {
  const match = /^npm:(.+)$/i.exec(spec);
  if (!match) return null;
  const rest = match[1].trim();
  if (rest.startsWith('@')) {
    const slash = rest.indexOf('/');
    if (slash < 0) return null;
    const at = rest.indexOf('@', slash);
    return at < 0 ? rest : rest.slice(0, at);
  }
  const at = rest.indexOf('@');
  return at < 0 ? rest : rest.slice(0, at);
}

/**
 * Turn a classified recorded spec into an update source. Returns null when the
 * recorded origin does not name a fetchable registry or GitHub repository (for
 * example a local link), so the caller can fall back to inference.
 */
export function sourceFromRecorded(recordedName, spec) {
  const classified = classifyRecordedSpec(spec);
  if (classified.kind === 'npm') {
    const alias = npmAliasName(classified.spec);
    return { kind: 'npm', name: alias || recordedName };
  }
  if (classified.kind === 'git') {
    const github = parseGithub(classified.spec.replace(/^git\+/i, ''));
    if (github) return { kind: 'github', ...github };
  }
  if (classified.kind === 'tarball') {
    return { kind: 'tarball', url: classified.spec };
  }
  return null;
}

/** Parse a user-provided source override. `auto` and empty mean "detect from package metadata". */
export function normalizeSource(input, fallbackName) {
  const raw = String(input ?? '').trim();
  if (!raw || /^auto$/i.test(raw)) return { kind: 'auto' };
  if (/^(?:none|off|disabled)$/i.test(raw)) return { kind: 'none' };
  if (/^npm$/i.test(raw)) {
    if (!fallbackName) throw new Error('npm source needs a package name');
    return { kind: 'npm', name: fallbackName };
  }
  const npm = /^npm:(.+)$/i.exec(raw);
  if (npm) {
    const name = npm[1].trim();
    if (!PACKAGE_NAME.test(name)) throw new Error(`invalid npm package name: ${name}`);
    return { kind: 'npm', name };
  }
  if (/^github:/i.test(raw) || /github\.com[/:]/i.test(raw)) {
    const github = parseGithub(raw);
    if (!github) throw new Error(`invalid GitHub repository: ${raw}`);
    return { kind: 'github', ...github };
  }
  const tarball = /^tar:(.+)$/i.exec(raw);
  if (tarball) {
    const url = tarball[1].trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('tarball source must be an http(s) URL');
    return { kind: 'tarball', url };
  }
  if (/^https?:\/\//i.test(raw)) {
    if (/\.(?:tgz|tar\.gz)(?:[?#].*)?$/i.test(raw)) return { kind: 'tarball', url: raw };
    const github = parseGithub(raw);
    if (github) return { kind: 'github', ...github };
    throw new Error('only GitHub repositories and .tar.gz/.tgz archive URLs are supported');
  }
  if (PACKAGE_NAME.test(raw)) {
    return { kind: 'npm', name: raw };
  }
  throw new Error(`unsupported update source: ${raw}`);
}

export function describeSource(source) {
  if (!source) return '未识别';
  switch (source.kind) {
    case 'auto':
      return '自动识别';
    case 'none':
      return '不检查';
    case 'npm':
      return `npm:${source.name}`;
    case 'github':
      return `github:${source.owner}/${source.repo}${source.ref ? `#${source.ref}` : ''}`;
    case 'tarball':
      return `tar:${source.url}`;
    default:
      return source.kind;
  }
}

async function request(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      redirect: 'follow',
      ...options,
      signal: controller.signal,
      headers: {
        'user-agent': 'dsh-offline-updater/0.1.0',
        ...(options?.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function requestJson(url, headers, timeoutMs) {
  const response = await request(url, { headers }, timeoutMs);
  if (response.status === 404) return { response, data: null };
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`请求 ${url} 失败：HTTP ${response.status}${body ? ` ${body.slice(0, 180)}` : ''}`);
  }
  return { response, data: await response.json() };
}

function npmMetaUrl(registry, name) {
  const base = String(registry || 'https://registry.npmjs.org').replace(/\/+$/, '');
  return `${base}/${name.replace('/', '%2F')}`;
}

function compareTag(tag) {
  const text = normalizeVersion(tag);
  return /^\d+\.\d+\.\d+/.test(text) ? text : null;
}

async function checkNpm(record, source, options) {
  const timeoutMs = options.timeoutMs ?? 20000;
  const name = source.name || record.name;
  const { data } = await requestJson(npmMetaUrl(options.registry, name), {}, timeoutMs);
  if (!data) {
    return {
      status: 'unknown',
      latest: null,
      note: `npm registry 上没有 ${name}，它可能是纯本地插件；请设置 GitHub 或 tar 更新源。`,
    };
  }
  const latest = data['dist-tags']?.latest;
  if (!latest) return { status: 'unknown', latest: null, note: 'npm registry 没有 latest 标签。' };
  const tarball = data.versions?.[latest]?.dist?.tarball;
  if (!tarball) return { status: 'unknown', latest: null, note: `npm 上没有 ${latest} 版本的 tarball 地址。` };

  // A local copy whose version was never published under this name usually came from a
  // different project that happens to share the package name; replacing it would install
  // someone else's code, so ask for an explicit source instead of guessing.
  const versions = data.versions ?? {};
  const published = Object.keys(versions).length;
  if (published > 0 && !versions[record.version]) {
    return {
      status: 'unknown',
      latest: null,
      collision: true,
      note: `npm 上的 ${name} 没有 ${record.version} 这个版本，可能只是同名但不是同一个项目；请为它设置准确的 GitHub 或 tar 更新源。`,
    };
  }

  // Offer every published version newer than the installed one, with its manifest
  // facts, so the page can let the user pick one and say which fits this runtime.
  const candidates = await npmCandidates(data, name, record, options);
  const recommended = candidates.find((item) => item.recommended === true)?.version ?? null;
  const stableLatest = versions[latest];
  const compatibleLatest = evaluateCompatibility(stableLatest, options.runtime ?? {});

  return {
    status: isNewer(latest, record.version) ? 'update' : 'current',
    latest: { version: latest, url: tarball, kind: 'npm', tag: latest },
    recommended,
    compatible: compatibleLatest.compatible,
    incompatibleReasons: compatibleLatest.reasons,
    versions: isNewer(latest, record.version) ? candidates : [],
    note: isNewer(latest, record.version) ? '' : 'npm 上已是最新版本。',
  };
}

/**
 * Build the selectable version list for one npm package.
 *
 * Every version newer than the installed one is listed (newest first), each with
 * its publication time, dist-tags, deprecation, whether it declares a DSH bundle,
 * and whether it accepts the running environment.
 */
async function npmCandidates(data, name, record, options) {
  const timeoutMs = options.timeoutMs ?? 20000;
  const versions = data.versions ?? {};
  const time = data.time ?? {};
  const tags = Object.entries(data['dist-tags'] ?? {});
  const runtime = options.runtime ?? {};
  const older = [];

  for (const [version, manifest] of Object.entries(versions)) {
    if (!isNewer(version, record.version)) continue;
    const compatibility = evaluateCompatibility(manifest, runtime);
    const url = manifest?.dist?.tarball ?? '';
    older.push({
      version,
      publishedAt: typeof time[version] === 'string' ? time[version] : null,
      tags: tags.filter(([, tagVersion]) => tagVersion === version).map(([tag]) => tag),
      prerelease: /-/.test(normalizeVersion(version)),
      deprecated: typeof manifest?.deprecated === 'string' && manifest.deprecated ? manifest.deprecated : null,
      bundle: isBundleManifest(manifest),
      compatibility,
      url,
      source: 'npm',
      recommended: false,
    });
  }

  older.sort((left, right) => (isNewer(left.version, right.version) ? -1 : 1));
  // Newest compatible stable first would hide what the user is choosing between;
  // keep newest-first and mark the recommendation separately.
  const recommended = pickRecommended(older);
  for (const item of older) item.recommended = item.version === recommended;
  return older;
}

function githubHeaders(token) {
  return {
    accept: 'application/vnd.github+json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

function githubTarball(owner, repo, ref) {
  return `https://codeload.github.com/${owner}/${repo}/tar.gz/${encodeURI(ref)}`;
}

/** Read `version` from a repository's package.json on its default branch, if it publishes one. */
async function readBranchVersion(owner, repo, headers, timeoutMs) {
  for (const branch of ['HEAD', 'main', 'master']) {
    const url = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/package.json`;
    try {
      const response = await request(url, { headers: {} }, timeoutMs);
      if (!response.ok) continue;
      const data = await response.json();
      const version = typeof data?.version === 'string' ? normalizeVersion(data.version) : '';
      if (/^\d+\.\d+\.\d+/.test(version)) return { version, pkg: data };
    } catch {
      // A missing branch or a malformed manifest only means "no declared version".
    }
  }
  return null;
}

/**
 * The entry file a package declares: `exports["."]` (string or `default`), else `main`.
 * Returns an empty string when it declares neither.
 */
function declaredEntry(pkg) {
  const exported = pkg?.exports;
  let entry = '';
  if (typeof exported === 'string') entry = exported;
  else if (exported && typeof exported === 'object') {
    const root = exported['.'] ?? exported;
    if (typeof root === 'string') entry = root;
    else if (root && typeof root === 'object') entry = root.default ?? root.import ?? root.require ?? '';
  }
  if (!entry && typeof pkg?.main === 'string') entry = pkg.main;
  if (typeof entry !== 'string' || !entry.trim()) return '';
  return entry.trim().replace(/^\.\//, '');
}

/**
 * Whether a repository ref commits the entry file the installed package needs.
 * A GitHub source tarball never contains a build output, so replacing a built
 * install with it would leave the plugin unable to import.
 *
 * @returns true when the ref ships the entry, false when it does not, null when
 * the installed package declares no entry or the probe could not run.
 */
async function refShipsEntry(owner, repo, ref, installedPkg, timeoutMs) {
  const entry = declaredEntry(installedPkg);
  if (!entry) return null;
  try {
    const response = await request(
      `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURI(ref)}/${entry}`,
      { method: 'HEAD', headers: {} },
      timeoutMs,
    );
    if (response.status === 404) return false;
    return response.ok ? true : null;
  } catch {
    return null;
  }
}

async function checkGithub(record, source, options) {
  const timeoutMs = options.timeoutMs ?? 20000;
  const headers = githubHeaders(options.githubToken);
  const base = `https://api.github.com/repos/${source.owner}/${source.repo}`;
  const runtime = options.runtime ?? {};

  /** Read package.json at one ref, or null when the ref has none. */
  async function readRefManifest(ref) {
    try {
      const response = await request(
        `https://raw.githubusercontent.com/${source.owner}/${source.repo}/${encodeURI(ref)}/package.json`,
        { headers: {}, timeoutMs },
      );
      if (!response.ok) return null;
      const data = await response.json();
      return data && typeof data === 'object' ? data : null;
    } catch {
      return null;
    }
  }

  /**
   * Describe one upstream ref as a selectable candidate: its manifest facts,
   * whether the ref ships the entry file this install needs, and how it fits the
   * running environment.
   */
  async function candidateFor(ref, meta, installedEntry) {
    const manifest = await readRefManifest(ref);
    const entry = installedEntry || declaredEntry(manifest);
    let shipsEntry = null;
    if (entry) {
      const probePkg = installedEntry ? record.pkg : { main: entry };
      shipsEntry = await refShipsEntry(source.owner, source.repo, ref, probePkg, timeoutMs);
    }
    const compatibility = manifest ? evaluateCompatibility(manifest, runtime) : { compatible: null, reasons: [] };
    return {
      version: normalizeVersion(meta.version ?? manifest?.version ?? ref),
      tag: ref,
      ref,
      url: meta.url,
      kind: 'github',
      publishedAt: meta.publishedAt ?? null,
      prerelease: Boolean(meta.prerelease) || /-/.test(normalizeVersion(meta.version ?? manifest?.version ?? '')),
      deprecated: null,
      bundle: manifest ? isBundleManifest(manifest) : null,
      compatibility,
      sourceOnly: shipsEntry === false,
      manifest: manifest ?? null,
      recommended: false,
    };
  }

  /** Collect every candidate ref the repository offers, newest first. */
  async function candidatesFor() {
    const installedEntry = declaredEntry(record.pkg);
    const rows = [];

    if (source.ref) {
      rows.push({
        ref: source.ref,
        version: source.ref,
        url: githubTarball(source.owner, source.repo, source.ref),
        publishedAt: null,
        prerelease: false,
      });
    } else {
      const releases = await requestJson(`${base}/releases?per_page=30`, headers, timeoutMs);
      if (Array.isArray(releases.data)) {
        for (const release of releases.data) {
          if (!release || release.draft || !release.tag_name) continue;
          rows.push({
            ref: release.tag_name,
            version: normalizeVersion(release.tag_name),
            url: release.tarball_url || githubTarball(source.owner, source.repo, release.tag_name),
            publishedAt: release.published_at ?? null,
            prerelease: release.prerelease === true,
          });
        }
      }
      if (!rows.length) {
        const tagList = await requestJson(`${base}/tags?per_page=100`, headers, timeoutMs);
        if (Array.isArray(tagList.data)) {
          for (const tag of tagList.data) {
            if (!tag || !tag.name) continue;
            rows.push({
              ref: tag.name,
              version: normalizeVersion(tag.name),
              url: githubTarball(source.owner, source.repo, tag.name),
              publishedAt: null,
              prerelease: /-/.test(tag.name),
            });
          }
        }
      }
    }

    if (!rows.length) return [];
    // Only versions newer than what is installed are worth offering, newest first.
    const newer = rows
      .filter((row) => isNewer(compareTag(row.version) ?? row.version, record.version) || row.version === source.ref)
      .sort((left, right) => (isNewer(left.version, right.version) ? -1 : 1))
      .slice(0, 20);

    return mapLimit(newer, 4, async (row) => candidateFor(row.ref, row, installedEntry));
  }

  let candidates = [];
  try {
    candidates = await candidatesFor();
  } catch {
    candidates = [];
  }

  if (candidates.length) {
    const recommended = pickRecommended(candidates);
    for (const item of candidates) item.recommended = item.version === recommended;

    const latest = candidates[0];
    const recommendedItem = candidates.find((item) => item.version === recommended) ?? null;
    const result = {
      status: isNewer(latest.version, record.version) || latest.ref === source.ref ? 'update' : 'current',
      latest: { version: latest.version, url: latest.url, kind: 'github', tag: latest.tag, sha: latest.sha },
      versions: candidates,
      recommended: recommended ?? null,
      sourceOnly: candidates.every((item) => item.sourceOnly === true),
      note:
        candidates.every((item) => item.sourceOnly === true)
          ? '该仓库没有提交入口文件（构建产物），直接替换会让插件无法加载；请改用 npm 源或带构建产物的 tarball。'
          : '',
    };
    // Keep the selected-version shape the updater already understands.
    if (recommendedItem) result.latest = { ...result.latest, recommendedVersion: recommendedItem.version };
    return result;
  }

  // No releases and no tags: fall back to the default branch and its declared version.
  const commits = await requestJson(`${base}/commits?per_page=1`, headers, timeoutMs);
  const commit = Array.isArray(commits.data) ? commits.data[0] : null;
  if (!commit?.sha) {
    return { status: 'unknown', latest: null, versions: [], note: '仓库没有 release、tag 或 commit。' };
  }

  // Repositories that never tag a release still declare their version in package.json on the
  // default branch. Reading it turns "unknown" into a real comparison instead of forcing a
  // blind replacement.
  const declared = await readBranchVersion(source.owner, source.repo, headers, timeoutMs);
  if (declared?.version) {
    const newer = isNewer(declared.version, record.version);
    const ships = await refShipsEntry(source.owner, source.repo, commit.sha, record.pkg, timeoutMs);
    const sourceOnly = ships === false;
    const compatibility = evaluateCompatibility(declared.pkg, runtime);
    const version = {
      version: declared.version,
      tag: commit.sha,
      ref: commit.sha,
      url: githubTarball(source.owner, source.repo, commit.sha),
      kind: 'github',
      publishedAt: null,
      prerelease: /-/.test(normalizeVersion(declared.version)),
      deprecated: null,
      bundle: isBundleManifest(declared.pkg),
      compatibility,
      sourceOnly,
      recommended: false,
    };
    version.recommended = newer && !sourceOnly && compatibility.compatible !== false && !version.prerelease;
    return {
      status: newer ? 'update' : 'current',
      latest: { version: declared.version, url: version.url, kind: 'github', commit: commit.sha },
      versions: newer ? [version] : [],
      recommended: version.recommended ? version.version : null,
      sourceOnly,
      note: sourceOnly
        ? '该仓库没有提交入口文件（构建产物），直接替换会让插件无法加载；请改用 npm 源或带构建产物的 tarball。'
        : newer
          ? ''
          : '默认分支的 package.json 版本与已安装版本一致。',
    };
  }

  const known = options.knownSha;
  const status = known ? (known === commit.sha ? 'current' : 'update') : 'unknown';
  const fallback = {
    version: commit.sha.slice(0, 7),
    tag: commit.sha,
    ref: commit.sha,
    url: githubTarball(source.owner, source.repo, commit.sha),
    kind: 'github',
    publishedAt: null,
    prerelease: false,
    deprecated: null,
    bundle: null,
    compatibility: { compatible: null, reasons: [] },
    sourceOnly: false,
    recommended: false,
  };
  return {
    status,
    latest: { version: fallback.version, url: fallback.url, kind: 'github', commit: commit.sha },
    versions: [fallback],
    recommended: null,
    note: status === 'unknown' ? '仓库没有版本 tag，也无法从默认分支读到 package.json 版本；可强制更新到最新 commit。' : '',
  };
}

/**
 * Check one resolved source.
 * @returns {Promise<{status:'current'|'update'|'unknown', latest: null|object, note: string}>}
 */
export async function checkSource(record, source, options = {}) {
  if (!source || source.kind === 'none') {
    return { status: 'unknown', latest: null, versions: [], recommended: null, note: '未设置更新源。' };
  }
  if (source.kind === 'npm') return checkNpm(record, source, options);
  if (source.kind === 'github') return checkGithub(record, source, options);
  if (source.kind === 'tarball') {
    return {
      status: 'unknown',
      latest: { version: 'archive', url: source.url, kind: 'tarball' },
      versions: [
        {
          version: 'archive',
          tag: 'archive',
          url: source.url,
          kind: 'tarball',
          publishedAt: null,
          prerelease: false,
          deprecated: null,
          bundle: null,
          compatibility: { compatible: null, reasons: [] },
          sourceOnly: false,
          recommended: false,
        },
      ],
      recommended: null,
      note: '直接 tarball 源没有版本信息，可在确认后强制更新。',
    };
  }
  return { status: 'unknown', latest: null, versions: [], recommended: null, note: '无法识别的更新源。' };
}