/** Resolve an update source and check it for a newer release. */

import { isNewer, normalizeVersion } from './versions.js';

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

  return {
    status: isNewer(latest, record.version) ? 'update' : 'current',
    latest: { version: latest, url: tarball, kind: 'npm', tag: latest },
    note: isNewer(latest, record.version) ? '' : 'npm 上已是最新版本。',
  };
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

  /**
   * Annotate a resolved upstream version with whether its tarball would actually
   * contain the entry file this install needs. A GitHub source tarball is source
   * only, so a repository that does not commit `lib/` cannot replace a built
   * install without breaking it.
   */
  async function withEntryProbe(result, ref) {
    if (!result?.latest) return result;
    const ships = await refShipsEntry(source.owner, source.repo, ref, record.pkg, timeoutMs);
    if (ships !== false) return result;
    return {
      ...result,
      sourceOnly: true,
      note: `${result.note ? `${result.note} ` : ''}该仓库没有提交入口文件（构建产物），直接替换会让插件无法加载；请改用 npm 源或带构建产物的 tarball。`,
    };
  }

  if (source.ref) {
    return withEntryProbe(
      {
        status: 'update',
        latest: {
          version: source.ref,
          url: githubTarball(source.owner, source.repo, source.ref),
          kind: 'github',
          tag: source.ref,
        },
        note: `使用指定的 ref：${source.ref}`,
      },
      source.ref,
    );
  }

  const release = await requestJson(`${base}/releases/latest`, headers, timeoutMs);
  if (release.data?.tag_name) {
    const tag = release.data.tag_name;
    return withEntryProbe(
      {
        status: isNewer(tag, record.version) ? 'update' : 'current',
        latest: {
          version: normalizeVersion(tag),
          url: release.data.tarball_url || githubTarball(source.owner, source.repo, tag),
          kind: 'github',
          tag,
        },
        note: isNewer(tag, record.version) ? '' : 'GitHub 最新 release 与已安装版本一致。',
      },
      tag,
    );
  }

  const tags = await requestJson(`${base}/tags?per_page=100`, headers, timeoutMs);
  if (Array.isArray(tags.data) && tags.data.length) {
    const candidates = tags.data
      .map((item) => ({ name: item.name, version: compareTag(item.name), sha: item.commit?.sha }))
      .filter((item) => item.version)
      .sort((left, right) => (isNewer(left.version, right.version) ? -1 : 1));
    const stable = candidates.filter((item) => !item.version.includes('-'));
    const best = (stable.length ? stable : candidates)[0] || {
      name: tags.data[0].name,
      version: normalizeVersion(tags.data[0].name),
      sha: tags.data[0].commit?.sha,
    };
    return withEntryProbe(
      {
        status: isNewer(best.version, record.version) ? 'update' : 'current',
        latest: {
          version: best.version,
          url: githubTarball(source.owner, source.repo, best.name),
          kind: 'github',
          tag: best.name,
          sha: best.sha,
        },
        note: isNewer(best.version, record.version) ? '' : 'GitHub 最新 tag 与已安装版本一致。',
      },
      best.name,
    );
  }

  const commits = await requestJson(`${base}/commits?per_page=1`, headers, timeoutMs);
  const commit = Array.isArray(commits.data) ? commits.data[0] : null;
  if (!commit?.sha) {
    return { status: 'unknown', latest: null, note: '仓库没有 release、tag 或 commit。' };
  }

  // Repositories that never tag a release still declare their version in package.json on the
  // default branch. Reading it turns "unknown" into a real comparison instead of forcing a
  // blind replacement.
  const declared = await readBranchVersion(source.owner, source.repo, headers, timeoutMs);
  if (declared?.version) {
    const newer = isNewer(declared.version, record.version);
    return withEntryProbe(
      {
        status: newer ? 'update' : 'current',
        latest: {
          version: declared.version,
          url: githubTarball(source.owner, source.repo, commit.sha),
          kind: 'github',
          commit: commit.sha,
        },
        note: newer ? '' : '默认分支的 package.json 版本与已安装版本一致。',
      },
      commit.sha,
    );
  }

  const known = options.knownSha;
  const status = known ? (known === commit.sha ? 'current' : 'update') : 'unknown';
  return {
    status,
    latest: {
      version: commit.sha.slice(0, 7),
      url: githubTarball(source.owner, source.repo, commit.sha),
      kind: 'github',
      commit: commit.sha,
    },
    note: status === 'unknown' ? '仓库没有版本 tag，也无法从默认分支读到 package.json 版本；可强制更新到最新 commit。' : '',
  };
}

/**
 * Check one resolved source.
 * @returns {Promise<{status:'current'|'update'|'unknown', latest: null|object, note: string}>}
 */
export async function checkSource(record, source, options = {}) {
  if (!source || source.kind === 'none') {
    return { status: 'unknown', latest: null, note: '未设置更新源。' };
  }
  if (source.kind === 'npm') return checkNpm(record, source, options);
  if (source.kind === 'github') return checkGithub(record, source, options);
  if (source.kind === 'tarball') {
    return {
      status: 'unknown',
      latest: { version: 'archive', url: source.url, kind: 'tarball' },
      note: '直接 tarball 源没有版本信息，可在确认后强制更新。',
    };
  }
  return { status: 'unknown', latest: null, note: '无法识别的更新源。' };
}