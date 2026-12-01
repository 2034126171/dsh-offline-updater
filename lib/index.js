/** Host half: HTTP endpoints for the Plugins page tab plus an agent tool. */

import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createUpdater } from './updater.js';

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

function formatCheck(results) {
  return results
    .map((result) => {
      const latest = result.latest?.version ? ` -> ${result.latest.version}` : '';
      const note = result.note ? ` | ${result.note}` : '';
      return `${result.name} ${result.current}${latest} [${result.status}]${note}`;
    })
    .join('\n');
}

export function apply(ctx, config = {}) {
  const log = ctx.logger?.(name) ?? console;
  const packageRoot = resolve(fileURLToPath(new URL('../', import.meta.url)));
  const updater = createUpdater({ config, log, packageRoot });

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
        sendJson(response, 200, { ok: true, ...state, busy: updater.isBusy() });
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
          confirm: body.confirm === true,
        });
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
      path: `${BASE}/rollback`,
      handler: wrap(async (request, response) => {
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'POST only' });
        if (!writeAllowed(request, ctx.webServer.getOrigin?.())) {
          return sendJson(response, 403, { ok: false, error: 'forbidden' });
        }
        const body = await readJsonBody(request);
        const result = await updater.rollback({
          name: String(body.name ?? ''),
          confirm: body.confirm === true,
        });
        sendJson(response, 200, { ok: true, ...result });
      }),
    },
  ];

  const tool = {
    name: 'plugin_updates',
    description:
      'Check and update DSH plugins that were installed offline from npm or GitHub. Actions: list shows installed plugins, versions, paths and sources; check fetches the newest upstream version; update downloads it, replaces the plugin directory and keeps a backup (requires confirm); rollback restores the last backup (requires confirm); source sets an override like github:owner/repo, npm:name or tar:https://host/x.tar.gz. A DSH restart is required before updated Host code takes effect.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'check', 'update', 'rollback', 'source'],
          description: 'Operation to perform.',
        },
        names: {
          type: 'array',
          items: { type: 'string' },
          description: 'Plugin package names to check or update. Omit to check every installed offline plugin.',
        },
        all: {
          type: 'boolean',
          description: 'With update, target every installed offline plugin.',
        },
        force: {
          type: 'boolean',
          description:
            'With update, replace even when the version matches, or when a source has no comparable version (for example a commit-only GitHub repository).',
        },
        confirm: {
          type: 'boolean',
          description: 'Required true for update and rollback; they overwrite the installed plugin directory.',
        },
        name: {
          type: 'string',
          description: 'Plugin package name for rollback or source.',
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
        const lines = state.plugins.map(
          (plugin) =>
            `${plugin.name} ${plugin.version} | ${plugin.source}${plugin.override ? ' (override)' : ''} | ${plugin.path}${plugin.canUpdate ? '' : ' | 不可直接替换'}`,
        );
        return {
          ok: true,
          dataDir: state.dataDir,
          plugins: state.plugins,
          summary: [`离线插件 ${state.plugins.length} 个：`, ...lines].join('\n'),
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
          confirm: true,
        });
        const lines = result.results.map((item) => `${item.ok ? 'OK' : '失败'} ${item.name}: ${item.message}`);
        return { ok: true, results: result.results, summary: lines.join('\n') };
      }
      if (action === 'rollback') {
        if (args?.confirm !== true) throw new Error('rollback 需要 confirm: true。');
        const result = await updater.rollback({ name: String(args?.name ?? ''), confirm: true });
        return { ok: true, ...result, summary: `${result.name} 已回滚到 ${result.restoredTo}，重启 DSH 后生效。` };
      }
      if (action === 'source') {
        const result = await updater.setSource(String(args?.name ?? ''), String(args?.source ?? ''));
        return { ok: true, ...result, summary: `${result.name} 的更新源已设为 ${result.source}。` };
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