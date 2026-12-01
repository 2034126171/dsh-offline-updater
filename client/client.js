window.__ModuleLoader__.load({
  id: 'dsh-offline-updater',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useState } = React;

    const API = '/offline-updater';

    const S = {
      page: {
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: '16px 20px 28px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
      },
      header: { display: 'flex', flexDirection: 'column', gap: 4 },
      title: { margin: 0, fontSize: 18, fontWeight: 600 },
      subtitle: { margin: 0, color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, lineHeight: 1.6 },
      toolbar: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
      button: {
        font: 'inherit',
        height: 30,
        padding: '0 12px',
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
      },
      primary: {
        background: 'var(--dsw-alias-button-primary-fill)',
        color: 'var(--dsw-alias-label-primary-foreground)',
        borderColor: 'transparent',
      },
      danger: {
        color: 'var(--dsw-alias-state-error-primary)',
        borderColor: 'var(--dsw-alias-state-error-primary)',
      },
      card: {
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '12px 14px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 12,
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      name: { fontSize: 14, fontWeight: 600 },
      version: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 },
      mono: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary)',
        overflowWrap: 'anywhere',
      },
      badge: {
        display: 'inline-flex',
        alignItems: 'center',
        height: 20,
        padding: '0 8px',
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l2)',
        fontSize: 11,
        color: 'var(--dsw-alias-label-secondary)',
      },
      note: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, lineHeight: 1.6 },
      error: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12, lineHeight: 1.6 },
      success: { color: 'var(--dsw-alias-state-success-primary)', fontSize: 12, lineHeight: 1.6 },
      input: {
        font: 'inherit',
        height: 30,
        flex: 1,
        minWidth: 220,
        padding: '0 10px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
      },
      banner: {
        padding: '8px 12px',
        borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        fontSize: 12,
        lineHeight: 1.6,
        whiteSpace: 'pre-line',
      },
    };

    function toneFor(status) {
      if (status === 'update') return { color: 'var(--dsw-alias-brand-primary)', borderColor: 'var(--dsw-alias-brand-primary)' };
      if (status === 'current') return { color: 'var(--dsw-alias-state-success-primary)', borderColor: 'var(--dsw-alias-state-success-primary)' };
      if (status === 'error') return { color: 'var(--dsw-alias-state-error-primary)', borderColor: 'var(--dsw-alias-state-error-primary)' };
      return {};
    }

    function Badge({ children, style }) {
      return h('span', { style: { ...S.badge, ...(style || {}) } }, children);
    }

    function StatusBadge({ check }) {
      if (!check) return null;
      if (check.loading) return h(Badge, null, '检查中…');
      const labels = { update: '有新版本', current: '已最新', unknown: '未知', error: '检查失败' };
      return h(Badge, { style: toneFor(check.status) }, labels[check.status] || check.status);
    }

    function Tab() {
      const [state, setState] = useState(null);
      const [error, setError] = useState('');
      const [checks, setChecks] = useState({});
      const [flash, setFlash] = useState('');
      const [working, setWorking] = useState(false);
      const [editing, setEditing] = useState(null);
      const [draft, setDraft] = useState('');
      const [pending, setPending] = useState(null);

      const request = useCallback(async (path, init) => {
        const response = await fetch(`${API}${path}`, {
          ...init,
          headers: {
            'content-type': 'application/json',
            'x-offline-updater': '1',
            ...(init && init.headers ? init.headers : {}),
          },
        });
        const data = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }));
        if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`);
        return data;
      }, []);

      const refresh = useCallback(async () => {
        try {
          const data = await request('/state');
          setState(data);
          setError('');
        } catch (failure) {
          setError(failure.message);
        }
      }, [request]);

      useEffect(() => {
        refresh();
      }, [refresh]);

      const mergeChecks = useCallback((results) => {
        setChecks((previous) => {
          const next = { ...previous };
          for (const result of results) next[result.name] = result;
          return next;
        });
      }, []);

      const checkOne = async (name) => {
        setChecks((previous) => ({ ...previous, [name]: { ...(previous[name] || {}), name, loading: true } }));
        try {
          const data = await request('/check', { method: 'POST', body: JSON.stringify({ names: [name] }) });
          mergeChecks(data.results);
        } catch (failure) {
          setChecks((previous) => ({
            ...previous,
            [name]: { name, status: 'error', note: failure.message },
          }));
        }
      };

      const checkAll = async () => {
        setError('');
        setFlash('');
        const names = (state?.plugins || []).map((plugin) => plugin.name);
        setChecks((previous) => {
          const next = { ...previous };
          for (const name of names) next[name] = { ...(next[name] || {}), name, loading: true };
          return next;
        });
        try {
          const data = await request('/check', { method: 'POST', body: '{}' });
          mergeChecks(data.results);
        } catch (failure) {
          setError(failure.message);
        }
      };

      const runUpdate = async (payload) => {
        setWorking(true);
        setError('');
        setFlash('');
        try {
          const data = await request('/update', { method: 'POST', body: JSON.stringify(payload) });
          const lines = (data.results || []).map((item) => `${item.ok ? '✓' : '✗'} ${item.name}: ${item.message}`);
          setFlash(lines.join('\n'));
          await refresh();
          setChecks((previous) => {
            const next = { ...previous };
            for (const item of data.results || []) {
              if (item.ok && !item.skipped) delete next[item.name];
            }
            return next;
          });
        } catch (failure) {
          setError(failure.message);
        } finally {
          setWorking(false);
          setPending(null);
        }
      };

      const runRollback = async (name) => {
        setWorking(true);
        setError('');
        setFlash('');
        try {
          const data = await request('/rollback', {
            method: 'POST',
            body: JSON.stringify({ name, confirm: true }),
          });
          setFlash(`${data.name} 已回滚到 ${data.restoredTo}，重启 DSH 后生效。`);
          await refresh();
          setChecks((previous) => {
            const next = { ...previous };
            delete next[data.name];
            return next;
          });
        } catch (failure) {
          setError(failure.message);
        } finally {
          setWorking(false);
          setPending(null);
        }
      };

      const saveSource = async (name) => {
        setWorking(true);
        setError('');
        try {
          const data = await request('/source', {
            method: 'POST',
            body: JSON.stringify({ name, source: draft.trim() }),
          });
          setFlash(`${name} 的更新源已设为 ${data.source}。`);
          setEditing(null);
          setChecks((previous) => {
            const next = { ...previous };
            delete next[name];
            return next;
          });
          await refresh();
        } catch (failure) {
          setError(failure.message);
        } finally {
          setWorking(false);
        }
      };

      const plugins = state?.plugins || [];

      return h(
        'div',
        { style: S.page },
        h(
          'div',
          { style: S.header },
          h('h2', { style: S.title }, '离线插件更新'),
          h(
            'p',
            { style: S.subtitle },
            '检查从 npm 或 GitHub 离线安装的插件；更新会先备份当前目录，再替换。Host 代码需要重启 DSH 后生效。',
          ),
        ),
        h(
          'div',
          { style: S.toolbar },
          h('button', { type: 'button', style: S.button, onClick: refresh, disabled: working }, '刷新'),
          h('button', { type: 'button', style: S.button, onClick: checkAll, disabled: working || !plugins.length }, '全部检查'),
          h(
            'button',
            {
              type: 'button',
              style: { ...S.button, ...S.primary },
              disabled: working || !plugins.length,
              onClick: () => setPending({ kind: 'all' }),
            },
            working ? '处理中…' : '全部更新',
          ),
          state?.dataDir ? h('span', { style: S.mono }, `数据目录：${state.dataDir}`) : null,
        ),
        error ? h('div', { style: { ...S.banner, ...S.error } }, error) : null,
        flash ? h('div', { style: { ...S.banner, ...S.success } }, flash) : null,
        pending
          ? h(
              'div',
              { style: S.banner },
              h(
                'div',
                { style: S.row },
                h(
                  'span',
                  null,
                  pending.kind === 'all'
                    ? `确认更新全部 ${plugins.length} 个插件？将逐个下载并替换目录。`
                    : pending.kind === 'rollback'
                      ? `确认回滚 ${pending.name}？当前目录会被替换为最近一次备份。`
                      : `确认更新 ${pending.name}？当前目录会先备份。${pending.force ? '该源无法比较版本，将强制替换为上游最新内容。' : ''}`,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    style: { ...S.button, ...S.danger },
                    disabled: working,
                    onClick: () =>
                      pending.kind === 'rollback'
                        ? runRollback(pending.name)
                        : pending.kind === 'all'
                          ? runUpdate({ all: true, confirm: true })
                          : runUpdate({ names: [pending.name], confirm: true, force: Boolean(pending.force) }),
                  },
                  pending.kind === 'rollback' ? '确认回滚' : '确认更新',
                ),
                h('button', { type: 'button', style: S.button, onClick: () => setPending(null) }, '取消'),
              ),
            )
          : null,
        !state && !error ? h('p', { style: S.note }, '加载中…') : null,
        state && !plugins.length
          ? h('p', { style: S.note }, '没有发现可更新的离线插件。插件应位于 profile、$DSH_HOME/profiles 或本插件所在的 node_modules 中。')
          : null,
        plugins.map((plugin) => {
          const check = checks[plugin.name];
          return h(
            'div',
            { key: plugin.name, style: S.card },
            h(
              'div',
              { style: S.row },
              h('span', { style: S.name }, plugin.name),
              h('span', { style: S.version }, `v${plugin.version}`),
              h(Badge, null, plugin.source),
              plugin.override ? h(Badge, null, '手动源') : null,
              plugin.managed ? h(Badge, { style: toneFor('error') }, 'pnpm 管理') : null,
              h('span', { style: { flex: 1 } }),
              h(StatusBadge, { check }),
            ),
            h('div', { style: S.mono }, plugin.path),
            check && !check.loading
              ? h(
                  'div',
                  { style: check.status === 'error' ? S.error : S.note },
                  `${check.latest?.version ? `最新：${check.latest.version}　` : ''}${check.note || ''}`,
                )
              : null,
            plugin.sourceError ? h('div', { style: S.error }, `更新源无效：${plugin.sourceError}`) : null,
            plugin.backup
              ? h('div', { style: S.note }, `可回滚：${plugin.backup.updatedTo}（${plugin.backup.at}）`)
              : null,
            editing === plugin.name
              ? h(
                  'div',
                  { style: S.row },
                  h('input', {
                    style: S.input,
                    value: draft,
                    placeholder: 'github:owner/repo 或 npm:package 或 tar:https://…（留空=自动）',
                    onChange: (event) => setDraft(event.target.value),
                  }),
                  h(
                    'button',
                    { type: 'button', style: { ...S.button, ...S.primary }, disabled: working, onClick: () => saveSource(plugin.name) },
                    '保存源',
                  ),
                  h('button', { type: 'button', style: S.button, onClick: () => setEditing(null) }, '取消'),
                )
              : null,
            h(
              'div',
              { style: S.row },
              h('button', { type: 'button', style: S.button, disabled: working, onClick: () => checkOne(plugin.name) }, '检查'),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...S.button, ...S.primary },
                  disabled: working || !plugin.canUpdate || !check || check.loading || check.status === 'current' || check.status === 'error',
                  onClick: () => setPending({ kind: 'one', name: plugin.name, force: check.status === 'unknown' }),
                },
                '更新',
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: S.button,
                  disabled: working,
                  onClick: () => {
                    setEditing(plugin.name);
                    setDraft(plugin.source === '自动识别' ? '' : plugin.source);
                  },
                },
                '设置源',
              ),
              plugin.backup
                ? h(
                    'button',
                    {
                      type: 'button',
                      style: { ...S.button, ...S.danger },
                      disabled: working,
                      onClick: () => setPending({ kind: 'rollback', name: plugin.name }),
                    },
                    '回滚',
                  )
                : null,
              !plugin.canUpdate
                ? h('span', { style: S.note }, '该位置不可直接替换，请用 DSH 的插件管理或重启后重试。')
                : null,
            ),
          );
        }),
      );
    }

    return {
      name: 'dsh-offline-updater',
      inject: ['slots'],
      apply(ctx) {
        return ctx.slots.inject('plugins.tab', () =>
          ctx.slots.register(
            {
              name: 'plugins.tab',
              id: 'dsh-offline-updater',
              order: 5,
              label: () => '离线更新',
            },
            Tab,
          ),
        );
      },
    };
  },
});