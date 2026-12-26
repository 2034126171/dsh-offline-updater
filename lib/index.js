/** Host half: HTTP endpoints for the Plugins page tab plus an agent tool. */

import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createUpdater } from './updater.js';
import { describeDependencies } from './deps.js';

export const name = 'dsh-offline-updater';
export const inject = ['webServer', 'tools'];

const BASE = '/offline-updater';

function sendJson(response, status, body) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.end(JSON.stringify(body));
}

async function readJsonBody(request, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error('request body is too large');
    chunks.push(chunk);
  }
  if (!size) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('request body must be JSON');
  }
}

function writeAllowed(request, expectedOrigin) {
  if (request.headers['x-offline-updater'] !== '1') return false;
  const actual = request.headers.origin;
  if (actual && expectedOrigin && actual !== expectedOrigin) return false;
  return true;
}

function dependencyNote(probe) {
  return describeDependencies(probe);
}

function formatCheck(results) {
  return results
    .map((result) => {
      const latest = result.latest?.version ? ` -> ${result.latest.version}` : '';
      const note = result.note ? ` | ${result.note}` : '';
      // The note is categorised (启动必需 / 按需加载 / 未发现引用 / 无法判断),
      // so it is useful for running plugins too: a missing on-demand package
      // still means the feature that loads it will fail.
      const deps = dependencyNote(result.dependencies) ? ` | ${dependencyNote(result.dependencies)}` : '';
      const compat = result.compatibility?.compatible === false
        ? ` | 不兼容当前运行环境：${result.compatibility.reasons.join('；')}`
        : '';
      const recommended = result.recommended ? ` | 推荐 ${result.recommended}` : '';
      const versions = Array.isArray(result.versions) && result.versions.length
        ? `\n    可选版本：${result.versions
            .slice(0, 12)
            .map((item) => `${item.version}${item.recommended ? '★' : ''}${item.compatibility?.compatible === false ? '✕' : ''}`)
            .join('、')}${result.versions.length > 12 ? ` 等 ${result.versions.length} 个` : ''}`
        : '';
      return `${result.name} ${result.current}${latest} [${result.status}]${compat}${recommended}${note}${deps}${versions}`;
    })
    .join('\n');
}

export function apply(ctx, config = {}) {
  const log = ctx.logger?.(name) ?? console;
  const packageRoot = resolve(fileURLToPath(new URL('../', import.meta.url)));

  /** Render a plugin-manager error (an object or a thrown Error) into one readable line. */
  function describeError(error) {
    if (!error) return '未知原因';
    if (typeof error === 'string') return error;
    if (error instanceof Error) return error.message || error.name;
    const code = error.code ? String(error.code) : '';
    if (code === 'incompatible-version' && Array.isArray(error.incompatible) && error.incompatible.length) {
      const parts = error.incompatible.map((item) => {
        const requirements = Object.entries(item?.requirements && typeof item.requirements === 'object' ? item.requirements : {})
          .map(([field, range]) => `${field} 要求 ${range}`)
          .join('，');
        return `${item?.name ?? '未知插件'}@${item?.version ?? '?'} 与 DSH ${item?.runtimeVersion ?? '?'} 不兼容${requirements ? `（${requirements}）` : ''}`;
      });
      return `${parts.join('；')}。运行它可能导致崩溃或数据丢失。`;
    }
    if (code === 'unsupported-platform' && Array.isArray(error.platforms) && error.platforms.length) {
      return `不支持当前平台（该 bundle 仅支持 ${error.platforms.join('、')}）`;
    }
    const diagnostic = error.diagnostic ? String(error.diagnostic) : error.message ? String(error.message) : '';
    if (code && diagnostic) return `${code}：${diagnostic}`;
    if (code) return code;
    if (diagnostic) return diagnostic;
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }

  /**
   * Reload one bundle without restarting DSH: the plugin manager applies the
   * bundle's declared reload lifecycle on disable, and again on enable, so the
   * freshly written files are imported into a new fiber.
   */
  async function reloadPlugin(pluginName) {
    const manager = ctx.get?.('pluginManager');
    if (!manager || typeof manager.setBundleEnabled !== 'function') {
      return { reloaded: false, reason: '当前环境没有插件管理服务，无法热重载，请重启 DSH。' };
    }

    // Is this package loaded at all? A copy the profile never registered is not
    // running, so there is nothing to re-import.
    let row = null;
    try {
      const plugins = typeof manager.listPlugins === 'function' ? await manager.listPlugins() : null;
      if (Array.isArray(plugins)) row = plugins.find((item) => item && item.moduleName === pluginName) ?? null;
    } catch {
      row = null;
    }
    if (row && row.enabled === false) {
      return {
        reloaded: false,
        reason: '该插件没有登记在当前 profile 中，DSH 并未加载它，因此无需重新加载。',
      };
    }

    // Two shapes exist: a bundle layer, toggled by package name, and a plain
    // plugin row, toggled by its Loader entry id (`include:<row>`, not its
    // patchId). Try the bundle path first and fall back when the manager says
    // this package is not a bundle.
    const outcomes = [];
    const bundlePath = async () => {
      const off = await manager.setBundleEnabled(pluginName, false);
      try {
        const on = await manager.setBundleEnabled(pluginName, true);
        return [off, on];
      } catch (error) {
        // Never leave the plugin switched off: restore it before reporting.
        await manager.setBundleEnabled(pluginName, true).catch(() => undefined);
        throw error;
      }
    };

    try {
      outcomes.push(...(await bundlePath()));
    } catch (bundleError) {
      const code = bundleError?.code;
      const rowEntryId = row?.patchId ? row.entryId : undefined;
      if (rowEntryId && typeof manager.setPluginEnabled === 'function' && code !== 'operation-error') {
        try {
          const off = await manager.setPluginEnabled(rowEntryId, false);
          let on;
          try {
            on = await manager.setPluginEnabled(rowEntryId, true);
          } catch (error) {
            await manager.setPluginEnabled(rowEntryId, true).catch(() => undefined);
            throw error;
          }
          outcomes.push(off, on);
        } catch (error) {
          return { reloaded: false, reason: `重新加载失败：${describeError(error)}` };
        }
      } else if (code === 'unknown-plugin' || code === 'not-bundle') {
        return {
          reloaded: false,
          reason: '该插件没有登记在当前 profile 中，DSH 并未加载它，因此无需重新加载。',
        };
      } else {
        return { reloaded: false, reason: `重新加载失败：${describeError(bundleError)}` };
      }
    }

    for (const outcome of outcomes) {
      if (outcome && outcome.application === 'failed') {
        return { reloaded: false, reason: `重新加载失败：${describeError(outcome.error)}` };
      }
    }
    const restart = outcomes.find((item) => item && item.application === 'restart-required');
    if (restart) {
      return { reloaded: false, reason: `该插件需要重启 DSH 才能加载新代码（${restart.restartReason ?? 'no-hmr'}）。` };
    }
    const overridden = outcomes.find((item) => item && item.application === 'overridden');
    if (overridden) {
      return { reloaded: false, reason: '该插件被 profile 配置覆盖，改动需要重启 DSH 才生效。' };
    }
    return { reloaded: true, reason: '已重新加载插件。' };
  }

  /**
   * Read DSH's live Loader state once and fold it down to one row per package.
   *
   * Two shapes can be running: a bundle layer (its `rows` carry entry ids) and a
   * plain plugin row. The returned rows are per package, because that is what the
   * offline scan keys on; a package whose bundle is selected but whose rows failed
   * to load still reports its failure instead of looking installed-and-fine.
   */
  async function readRuntimeStatus() {
    const manager = ctx.get?.('pluginManager');
    if (!manager || typeof manager.listPlugins !== 'function') return [];
    const rows = await manager.listPlugins();
    const plugins = Array.isArray(rows) ? rows : [];
    const bundles = typeof manager.listBundles === 'function' ? await manager.listBundles().catch(() => []) : [];

    /** Aggregate the live entries of one package from the Loader inventory. */
    const aggregate = (moduleNames) => {
      const names = new Set(moduleNames.filter(Boolean));
      const entries = plugins.filter((item) => item && names.has(item.moduleName));
      if (!entries.length) return null;
      const enabledEntries = entries.filter((item) => item.enabled !== false);
      const active = enabledEntries.some((item) => item.fiberPhase === 'active');
      const failed = enabledEntries.find((item) => item.fiberPhase === 'failed');
      const phase = active
        ? 'active'
        : failed
          ? 'failed'
          : enabledEntries[0]?.fiberPhase ?? null;
      return {
        enabled: enabledEntries.length > 0,
        phase,
        diagnostic: failed?.diagnostic ?? null,
        rowCount: entries.length,
      };
    };

    const byName = new Map();
    for (const bundle of Array.isArray(bundles) ? bundles : []) {
      if (!bundle || typeof bundle.name !== 'string') continue;
      const moduleNames = (bundle.rows ?? []).map((row) => row.moduleName);
      const aggregateOfBundle = aggregate(moduleNames);
      const selected = bundle.enabled === true;
      // Keep a bundle the Host rejected even when it is not enabled: that is
      // exactly how an incompatible installed version appears (异常).
      if (!selected && !aggregateOfBundle && !bundle.error) continue;
      byName.set(bundle.name, {
        name: bundle.name,
        enabled: selected,
        phase: aggregateOfBundle?.phase ?? (selected ? 'loading' : null),
        diagnostic: bundle.error ? describeError(bundle.error) : aggregateOfBundle?.diagnostic ?? null,
        error: bundle.error ? describeError(bundle.error) : null,
        errorCode: bundle.error?.code ?? null,
        rowCount: aggregateOfBundle?.rowCount ?? 0,
        bundle: true,
      });
    }

    // A plain plugin row that no bundle declares (for example an `include:` row
    // of the profile itself) still runs, so report it under its own package name.
    for (const row of plugins) {
      if (!row || typeof row.moduleName !== 'string') continue;
      if (byName.has(row.moduleName)) continue;
      if (row.moduleName.startsWith('@deepseek-ai/') || row.moduleName.startsWith('cordis:')) continue;
      byName.set(row.moduleName, {
        name: row.moduleName,
        enabled: row.enabled !== false,
        phase: row.enabled === false ? null : row.fiberPhase ?? null,
        diagnostic: row.diagnostic ?? null,
        rowCount: 1,
        bundle: false,
      });
    }
    return [...byName.values()];
  }

  const updater = createUpdater({
    config,
    log,
    packageRoot,
    reloadPlugin,
    runtimeStatus: readRuntimeStatus,
    runtimeFacts: runtimeFactsAsync,
  });

  /**
   * The runtime facts a plugin version is judged against: the running DSH version,
   * the Node running it, and the host platform. Each is read live and cached for
   * the life of this plugin instance; a missing value simply drops that check.
   */
  let cachedRuntime = null;
  function runtimeFacts() {
    if (cachedRuntime) return cachedRuntime;
    const facts = {
      dsh: null,
      node: process.versions.node ? `v${process.versions.node}` : null,
      platform: process.platform,
    };
    try {
      const manager = ctx.get?.('pluginManager');
      const bundles = manager && typeof manager.listBundles === 'function' ? manager.listBundles() : null;
      // listBundles is async; reading the DSH version from the running loader is
      // synchronous when the service exposes it.
      const version =
        ctx.get?.('dshVersion') ??
        ctx.get?.('version') ??
        ctx.get?.('appVersion') ??
        null;
      if (typeof version === 'string' && version) facts.dsh = version;
    } catch {
      /* fall through to the async probe below */
    }
    cachedRuntime = facts;
    return facts;
  }

  /** Resolve the DSH runtime version asynchronously once, from the running packages. */
  async function runtimeFactsAsync() {
    const facts = runtimeFacts();
    if (facts.dsh) return facts;
    try {
      const manager = ctx.get?.('pluginManager');
      const bundles = manager && typeof manager.listBundles === 'function' ? await manager.listBundles() : [];
      for (const bundle of Array.isArray(bundles) ? bundles : []) {
        if (bundle && typeof bundle.version === 'string' && bundle.name === '@deepseek-ai/dsh-base') {
          facts.dsh = bundle.version;
          break;
        }
      }
      if (!facts.dsh) {
        // Any official bundle carries the released Host version.
        const official = (Array.isArray(bundles) ? bundles : []).find(
          (bundle) => bundle && bundle.official === true && typeof bundle.version === 'string',
        );
        if (official) facts.dsh = official.version;
      }
    } catch {
      /* no version available: compatibility checks that need it are skipped */
    }
    return facts;
  }

  function wrap(handler) {
    return async (request, response) => {
      try {
        await handler(request, response);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.error?.(`[${name}] ${message}`);
        if (!response.headersSent) sendJson(response, 500, { ok: false, error: message });
      }
    };
  }

  const routes = [
    {
      kind: 'exact',
      path: `${BASE}/state`,
      handler: wrap(async (request, response) => {
        if (request.method !== 'GET') return sendJson(response, 405, { ok: false, error: 'GET only' });
        const state = await updater.list();
        sendJson(response, 200, {
          ok: true,
          ...state,
          busy: updater.isBusy(),
          progress: updater.progress(),
          settings: await updater.readSettings(),
        });
      }),
    },
    {
      kind: 'exact',
      path: `${BASE}/settings`,
      handler: wrap(async (request, response) => {
        if (request.method === 'GET') {
          return sendJson(response, 200, { ok: true, settings: await updater.readSettings() });
        }
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'GET or POST only' });
        if (!writeAllowed(request, ctx.webServer.getOrigin?.())) {
          return sendJson(response, 403, { ok: false, error: 'forbidden' });
        }
        const body = await readJsonBody(request);
        const settings = await updater.writeSettings({
          sidebarEntry: typeof body.sidebarEntry === 'boolean' ? body.sidebarEntry : undefined,
          tabEntry: typeof body.tabEntry === 'boolean' ? body.tabEntry : undefined,
        });
        sendJson(response, 200, { ok: true, settings });
      }),
    },
    {
      kind: 'exact',
      path: `${BASE}/progress`,
      handler: wrap(async (request, response) => {
        if (request.method !== 'GET') return sendJson(response, 405, { ok: false, error: 'GET only' });
        sendJson(response, 200, { ok: true, busy: updater.isBusy(), progress: updater.progress() });
      }),
    },
    {
      kind: 'exact',
      path: `${BASE}/check`,
      handler: wrap(async (request, response) => {
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'POST only' });
        if (!writeAllowed(request, ctx.webServer.getOrigin?.())) {
          return sendJson(response, 403, { ok: false, error: 'forbidden' });
        }
        const body = await readJsonBody(request);
        const names = Array.isArray(body.names) ? body.names.filter((item) => typeof item === 'string') : undefined;
        const result = await updater.check(names);
        sendJson(response, 200, { ok: true, ...result });
      }),
    },
    {
      kind: 'exact',
      path: `${BASE}/update`,
      handler: wrap(async (request, response) => {
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'POST only' });
        if (!writeAllowed(request, ctx.webServer.getOrigin?.())) {
          return sendJson(response, 403, { ok: false, error: 'forbidden' });
        }
        const body = await readJsonBody(request);
        const result = await updater.update({
          names: Array.isArray(body.names) ? body.names.filter((item) => typeof item === 'string') : undefined,
          all: body.all === true,
          force: body.force === true,
          version: typeof body.version === 'string' ? body.version : undefined,
          allowIncompatible: body.allowIncompatible === true,
          confirm: body.confirm === true,
        });
        sendJson(response, 200, { ok: true, ...result });
      }),
    },
    {
      kind: 'exact',
      path: `${BASE}/reload`,
      handler: wrap(async (request, response) => {
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'POST only' });
        if (!writeAllowed(request, ctx.webServer.getOrigin?.())) {
          return sendJson(response, 403, { ok: false, error: 'forbidden' });
        }
        const body = await readJsonBody(request);
        const result = await updater.reload({ name: String(body.name ?? '') });
        sendJson(response, 200, { ok: true, ...result });
      }),
    },
    {
      kind: 'exact',
      path: `${BASE}/source`,
      handler: wrap(async (request, response) => {
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'POST only' });
        if (!writeAllowed(request, ctx.webServer.getOrigin?.())) {
          return sendJson(response, 403, { ok: false, error: 'forbidden' });
        }
        const body = await readJsonBody(request);
        const result = await updater.setSource(String(body.name ?? ''), String(body.source ?? ''));
        sendJson(response, 200, { ok: true, ...result });
      }),
    },
    {
      kind: 'exact',
      path: `${BASE}/deps`,
      handler: wrap(async (request, response) => {
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'POST only' });
        if (!writeAllowed(request, ctx.webServer.getOrigin?.())) {
          return sendJson(response, 403, { ok: false, error: 'forbidden' });
        }
        const body = await readJsonBody(request);
        const result = await updater.installDependencies({
          name: String(body.name ?? ''),
          confirm: body.confirm === true,
        });
        sendJson(response, 200, { ok: true, ...result });
      }),
    },
    {
      kind: 'exact',
      path: `${BASE}/rollback`,
      handler: wrap(async (request, response) => {
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'POST only' });
        if (!writeAllowed(request, ctx.webServer.getOrigin?.())) {
          return sendJson(response, 403, { ok: false, error: 'forbidden' });
        }
        const body = await readJsonBody(request);
        const result = await updater.rollback({
          name: String(body.name ?? ''),
          backupPath: typeof body.backupPath === 'string' ? body.backupPath : undefined,
          at: typeof body.at === 'string' ? body.at : undefined,
          confirm: body.confirm === true,
        });
        sendJson(response, 200, { ok: true, ...result });
      }),
    },
    {
      kind: 'exact',
      path: `${BASE}/backup`,
      handler: wrap(async (request, response) => {
        if (request.method === 'DELETE' || request.method === 'POST') {
          if (!writeAllowed(request, ctx.webServer.getOrigin?.())) {
            return sendJson(response, 403, { ok: false, error: 'forbidden' });
          }
          const body = request.method === 'DELETE' ? {} : await readJsonBody(request);
          const result = await updater.deleteBackup({
            name: String(body.name ?? ''),
            backupPath: typeof body.backupPath === 'string' ? body.backupPath : undefined,
            at: typeof body.at === 'string' ? body.at : undefined,
            all: body.all === true,
          });
          return sendJson(response, 200, { ok: true, ...result });
        }
        if (request.method === 'GET') {
          const name = new URL(request.url ?? '/', 'http://localhost').searchParams.get('name') ?? '';
          const state = await updater.list();
          const plugin = state.plugins.find((item) => item.name === name);
          if (!plugin) return sendJson(response, 404, { ok: false, error: 'unknown plugin' });
          return sendJson(response, 200, { ok: true, name, backups: plugin.backups });
        }
        return sendJson(response, 405, { ok: false, error: 'GET, POST or DELETE only' });
      }),
    },
  ];

  const tool = {
    name: 'plugin_updates',
    description:
      'Check and update DSH plugins that were installed offline from npm or GitHub. Actions: list shows installed plugins, versions, paths, sources, runtime status, whether each installed version is compatible with the running DSH/Node/platform (compatibility.compatible and reasons), declared dependencies that do not resolve classified by how the Host entry uses them (startup-required static imports, on-demand dynamic imports, unreferenced) and every kept backup; check fetches the newest upstream version; update downloads it, replaces the plugin directory, keeps a backup and reloads the bundle in place when DSH supports it (requires confirm); rollback restores one backup, newest by default (requires confirm); backup deletes one or all backups of a plugin; reload re-imports an installed plugin without changing its files; source sets an override like github:owner/repo, npm:name or tar:https://host/x.tar.gz; deps runs npm install inside one plugin directory to supply its declared dependencies when they cannot be resolved (requires confirm).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'check', 'update', 'rollback', 'backup', 'reload', 'source', 'deps'],
          description: 'Operation to perform.',
        },
        names: {
          type: 'array',
          items: { type: 'string' },
          description: 'Plugin package names to check or update. Omit to check every installed offline plugin.',
        },
        all: {
          type: 'boolean',
          description: 'With update, target every installed offline plugin. With backup, delete every backup of that plugin.',
        },
        force: {
          type: 'boolean',
          description:
            'With update, replace even when the version matches, or when a source has no comparable version (for example a commit-only GitHub repository).',
        },
        version: {
          type: 'string',
          description: 'With update: the exact upstream version to install, as listed by action "check" in each result\'s versions[]. Omit to install the recommended or latest version.',
        },
        allowIncompatible: {
          type: 'boolean',
          description: 'With update and version: install even when that version declares requirements the running DSH / Node does not satisfy. Off by default.',
        },
        confirm: {
          type: 'boolean',
          description: 'Required true for update, rollback and deps; they overwrite the installed plugin directory or install packages into it.',
        },
        name: {
          type: 'string',
          description: 'Plugin package name for rollback, backup, source or deps.',
        },
        backupPath: {
          type: 'string',
          description: 'With rollback or backup: the exact backup directory listed by action "list". Omit to use the newest backup.',
        },
        at: {
          type: 'string',
          description: 'With rollback or backup: the ISO timestamp of the backup listed by action "list".',
        },
        source: {
          type: 'string',
          description:
            'For source: github:owner/repo[#ref], npm:package-name, tar:https://... . Empty or "auto" clears the override.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          summary: { type: 'string' },
        },
        required: ['ok', 'summary'],
        additionalProperties: true,
      },
      render(_args, value) {
        return [{ type: 'text', text: String(value?.summary ?? '') }];
      },
    },
    async execute(args) {
      const action = String(args?.action ?? '');
      if (action === 'list') {
        const state = await updater.list();
        const lines = state.plugins.map((plugin) => {
          const backups = (plugin.backups ?? []).map((item) => `\n    备份 ${item.from} @ ${item.at}`);
          const runtime = plugin.runtime ? ` | ${plugin.runtime.label}` : '';
          const depsNote = dependencyNote(plugin.dependencies) ? ` | ${dependencyNote(plugin.dependencies)}` : '';
          const compatNote = plugin.compatibility?.compatible === false
            ? ` | 不兼容当前运行环境：${plugin.compatibility.reasons.join('；')}`
            : '';
          const origin = plugin.origin
            ? ` | 安装来源 ${plugin.origin.kind === 'npm' ? 'npm' : plugin.origin.kind === 'git' ? 'Git' : plugin.origin.kind === 'local' ? '本地链接' : plugin.origin.kind}${plugin.origin.transitive ? `（随 ${plugin.origin.parent} 安装）` : ''}`
            : '';
          return `${plugin.name} ${plugin.version} | 更新源 ${plugin.source}${origin}${plugin.override ? ' (override)' : ''}${runtime}${compatNote}${depsNote} | ${plugin.path}${plugin.canUpdate ? '' : ' | 不可直接替换'}${backups.join('')}`;
        });
        const running = state.plugins.filter((plugin) => plugin.runtime?.status === 'running').length;
        return {
          ok: true,
          dataDir: state.dataDir,
          plugins: state.plugins,
          summary: [`离线插件 ${state.plugins.length} 个（运行中 ${running} 个）：`, ...lines].join('\n'),
        };
      }
      if (action === 'check') {
        const names = Array.isArray(args?.names) ? args.names.filter((item) => typeof item === 'string') : undefined;
        const result = await updater.check(names);
        return { ok: true, results: result.results, summary: formatCheck(result.results) };
      }
      if (action === 'update') {
        if (args?.confirm !== true) throw new Error('update 需要 confirm: true。');
        const names = Array.isArray(args?.names) ? args.names.filter((item) => typeof item === 'string') : undefined;
        const result = await updater.update({
          names,
          all: args?.all === true,
          force: args?.force === true,
          version: typeof args?.version === 'string' ? args.version : undefined,
          allowIncompatible: args?.allowIncompatible === true,
          confirm: true,
        });
        const lines = result.results.map((item) => `${item.ok ? 'OK' : '失败'} ${item.name}: ${item.message}`);
        return { ok: true, results: result.results, summary: lines.join('\n') };
      }
      if (action === 'rollback') {
        if (args?.confirm !== true) throw new Error('rollback 需要 confirm: true。');
        const result = await updater.rollback({
          name: String(args?.name ?? ''),
          backupPath: typeof args?.backupPath === 'string' ? args.backupPath : undefined,
          at: typeof args?.at === 'string' ? args.at : undefined,
          confirm: true,
        });
        return {
          ok: true,
          ...result,
          summary: `${result.name} 已回滚到 ${result.restoredTo}；${result.reload?.reason ?? '请重启 DSH。'}`,
        };
      }
      if (action === 'backup') {
        const result = await updater.deleteBackup({
          name: String(args?.name ?? ''),
          backupPath: typeof args?.backupPath === 'string' ? args.backupPath : undefined,
          at: typeof args?.at === 'string' ? args.at : undefined,
          all: args?.all === true,
        });
        return {
          ok: true,
          ...result,
          summary: `${result.name} 已删除 ${result.deleted.length} 份备份（${result.deleted.map((item) => item.from).join(', ')}），剩余 ${result.remaining} 份。`,
        };
      }
      if (action === 'reload') {
        const result = await updater.reload({ name: String(args?.name ?? '') });
        return {
          ok: true,
          ...result,
          summary: result.reloaded ? `${result.name} 已重新加载。` : `${result.name} 未能重新加载：${result.reason}`,
        };
      }
      if (action === 'source') {
        const result = await updater.setSource(String(args?.name ?? ''), String(args?.source ?? ''));
        return { ok: true, ...result, summary: `${result.name} 的更新源已设为 ${result.source}。` };
      }
      if (action === 'deps') {
        if (args?.confirm !== true) throw new Error('deps 需要 confirm: true。');
        const result = await updater.installDependencies({
          name: String(args?.name ?? ''),
          confirm: true,
        });
        const missing = [...result.probe.missing, ...result.probe.mismatch].map((item) => item.name);
        let summary;
        if (result.alreadyComplete) summary = `${result.name} 的运行时依赖已经齐全，无需安装。`;
        else if (result.ok) summary = `${result.name} 的依赖已安装（${result.installed.join('、')}）；${result.reload?.reloaded ? '插件已重新加载。' : `需要重启 DSH 后生效（${result.reload?.reason ?? ''}）。`}`;
        else summary = `${result.name} 依赖安装后仍不完整：${missing.join('、') || '未知'}。请检查上方 npm 输出。`;
        return { ok: result.ok === true, ...result, summary };
      }
      throw new Error(`unknown action: ${action}`);
    },
  };

  ctx.effect(() => {
    const disposers = [ctx.tools.register(tool), ...routes.map((route) => ctx.webServer.register(route))];
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose?.();
        } catch (error) {
          log.warn?.(`[${name}] dispose failed: ${error?.message ?? error}`);
        }
      }
    };
  });
}
