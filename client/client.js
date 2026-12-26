window.__ModuleLoader__.load({
  id: 'dsh-offline-updater',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;

    const ID = 'dsh-offline-updater';
    const API = '/offline-updater';
    const STEP_TOTAL = 6;

    // Settings changes made inside the page reach `apply` through these listener sets, so the
    // sidebar and plugin-tab entries can appear or disappear without a page reload.
    const prefListeners = new Set();
    function emitSidebarPreference(enabled) {
      for (const listener of prefListeners) {
        try {
          listener(enabled === true);
        } catch {
          /* a stale listener must not break the page */
        }
      }
    }
    const tabPrefListeners = new Set();
    function emitTabPreference(enabled) {
      for (const listener of tabPrefListeners) {
        try {
          listener(enabled === true);
        } catch {
          /* a stale listener must not break the page */
        }
      }
    }

    const S = {
      page: {
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: '16px 20px 28px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
      },
      standalone: { minHeight: '100%', overflowY: 'auto' },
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
        position: 'relative',
        overflow: 'hidden',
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
      activeCard: { borderColor: 'var(--dsw-alias-brand-primary)' },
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
      dangerBox: {
        padding: '8px 12px',
        borderRadius: 10,
        border: '1px solid var(--dsw-alias-state-error-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-state-error-primary)',
        fontSize: 12,
        lineHeight: 1.6,
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
      },
      warn: { color: 'var(--dsw-alias-state-warning-primary, #b7791f)', fontSize: 12, lineHeight: 1.6 },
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
      inlineConfirm: {
        display: 'flex',
        gap: 8,
        alignItems: 'center',
        flexWrap: 'wrap',
        padding: '8px 10px',
        borderRadius: 10,
        border: '1px solid var(--dsw-alias-brand-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        fontSize: 12,
        lineHeight: 1.6,
      },
      bar: {
        position: 'relative',
        height: 6,
        borderRadius: 999,
        background: 'var(--dsw-alias-bg-layer-2)',
        overflow: 'hidden',
      },
      barFill: {
        position: 'absolute',
        inset: 0,
        width: '0%',
        borderRadius: 999,
        background: 'var(--dsw-alias-brand-primary)',
        transition: 'width 240ms ease',
      },
      buttonFill: {
        position: 'absolute',
        left: 0,
        top: 0,
        bottom: 0,
        background: 'var(--dsw-alias-button-primary-fill)',
        opacity: 0.28,
        pointerEvents: 'none',
        transition: 'width 240ms ease',
      },
      label: {
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        cursor: 'pointer',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 12,
      },
      backupRow: {
        padding: '6px 8px',
        borderRadius: 8,
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      backupTitle: {
        fontSize: 12,
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
      },
      group: {
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      },
      groupHeader: {
        display: 'flex',
        gap: 8,
        alignItems: 'center',
        flexWrap: 'wrap',
        padding: '8px 12px',
        borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        cursor: 'pointer',
        userSelect: 'none',
      },
      groupTitle: {
        fontSize: 13,
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
      },
      groupPath: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary)',
        overflowWrap: 'anywhere',
      },
      caret: {
        display: 'inline-block',
        width: 12,
        textAlign: 'center',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: 11,
      },
      chips: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
      chip: {
        font: 'inherit',
        height: 26,
        padding: '0 10px',
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
        fontSize: 12,
      },
      chipActive: {
        background: 'var(--dsw-alias-button-primary-fill)',
        color: 'var(--dsw-alias-label-primary-foreground)',
        borderColor: 'transparent',
      },
      statButton: {
        font: 'inherit',
        height: 24,
        padding: '0 8px',
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        cursor: 'pointer',
        fontSize: 11,
        display: 'inline-flex',
        alignItems: 'center',
      },
      versionList: {
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        padding: '6px 8px',
        borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      versionRow: {
        display: 'flex',
        gap: 8,
        alignItems: 'center',
        flexWrap: 'wrap',
        padding: '4px 6px',
        borderRadius: 8,
        cursor: 'pointer',
        fontSize: 12,
      },
      versionRowActive: {
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-brand-primary)',
      },
      versionRowDisabled: { opacity: 0.55, cursor: 'not-allowed' },
      versionTitle: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      recBox: {
        padding: '6px 10px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-state-success-primary)',
        color: 'var(--dsw-alias-state-success-primary)',
        fontSize: 12,
        lineHeight: 1.6,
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

    /** Colour for a runtime verdict: green running, grey idle, red failed. */
    /**
     * What is wrong with a plugin's runtime dependencies, or null when every
     * declared dependency resolves to a satisfying version.
     */
    function dependencyIssues(probe) {
      if (!probe || !probe.checked || probe.ok) return null;
      const missing = probe.missing || [];
      const mismatch = probe.mismatch || [];
      const total = missing.length + mismatch.length;
      if (!total) return null;
      return { missing, mismatch, total };
    }

    /** One readable clause for the confirm bar and the outcome banner. */
    function dependencyText(issues) {
      if (!issues) return '';
      const parts = [];
      if (issues.missing.length) {
        const names = issues.missing.slice(0, 5).map((item) => item.name).join('、');
        parts.push(`缺少 ${issues.missing.length} 个依赖（${names}${issues.missing.length > 5 ? ' 等' : ''}）`);
      }
      if (issues.mismatch.length) {
        const shown = issues.mismatch
          .slice(0, 3)
          .map((item) => `${item.name} 要 ${item.range}，装的是 ${item.installed}`)
          .join('；');
        parts.push(`版本不符 ${issues.mismatch.length} 个（${shown}${issues.mismatch.length > 3 ? ' 等' : ''}）`);
      }
      return parts.join('；');
    }

    /**
     * How the Host entry uses a declared dependency, as classified by the
     * server's static scan (`lib/usage.js`):
     *   startup — statically imported from the entry or a module it loads at
     *             startup; missing it can stop the plugin from loading;
     *   lazy    — only reached through dynamic `import()` / nested `require()`;
     *             missing it breaks that feature, not startup;
     *   unused  — not referenced by the reachable Host code (bundled output or
     *             client-only use); usually harmless;
     *   unknown — the entry could not be analysed.
     */
    const DEP_USAGE_ORDER = ['startup', 'lazy', 'unused', 'unknown'];

    function dependencyGroups(probe) {
      const groups = {
        startup: { missing: [], mismatch: [] },
        lazy: { missing: [], mismatch: [] },
        unused: { missing: [], mismatch: [] },
        unknown: { missing: [], mismatch: [] },
      };
      for (const item of probe?.missing || []) {
        const key = groups[item?.usage] ? item.usage : 'unknown';
        groups[key].missing.push(item);
      }
      for (const item of probe?.mismatch || []) {
        const key = groups[item?.usage] ? item.usage : 'unknown';
        groups[key].mismatch.push(item);
      }
      return groups;
    }

    function dependencyGroupText(group) {
      const parts = [];
      if (group.missing.length) {
        const names = group.missing.slice(0, 5).map((item) => item.name).join('、');
        parts.push(`缺少 ${group.missing.length} 个（${names}${group.missing.length > 5 ? ' 等' : ''}）`);
      }
      if (group.mismatch.length) {
        const shown = group.mismatch
          .slice(0, 3)
          .map((item) => `${item.name} 要 ${item.range}，解析到 ${item.installed}`)
          .join('；');
        parts.push(`版本不符 ${group.mismatch.length} 个（${shown}${group.mismatch.length > 3 ? ' 等' : ''}）`);
      }
      return parts.join('；');
    }

    /**
     * Human lines for a plugin's unresolved declared dependencies, each with a
     * tone. Wording depends on both usage and whether the plugin is running:
     * a running plugin cannot be blocked at startup by a missing package, but
     * an on-demand dependency it needs later is still worth mentioning.
     */
    function dependencyLines(plugin) {
      const probe = plugin?.dependencies;
      if (!dependencyIssues(probe)) return [];
      const groups = dependencyGroups(probe);
      const running = plugin.runtime?.status === 'running';
      const lines = [];
      for (const key of DEP_USAGE_ORDER) {
        const group = groups[key];
        const total = group.missing.length + group.mismatch.length;
        if (!total) continue;
        if (key === 'startup') {
          if (group.missing.length) {
            const missingText = dependencyGroupText({ missing: group.missing, mismatch: [] });
            if (running) {
              lines.push({
                tone: 'note',
                text: `已运行，但入口静态引用的依赖缺失：${missingText}。可能已打包进产物或由 DSH 运行时提供；更新版本不会补上它们。`,
              });
            } else {
              lines.push({
                tone: 'error',
                text: `启动必需依赖缺失：${missingText}。插件入口启动时会加载这些包，缺失会导致加载失败；更新版本不会补上它们。`,
              });
            }
          }
          if (group.mismatch.length) {
            const mismatchText =
              group.mismatch
                .slice(0, 3)
                .map((item) => `${item.name} 要 ${item.range}，解析到 ${item.installed}`)
                .join('；') + (group.mismatch.length > 3 ? ` 等 ${group.mismatch.length} 个` : '');
            if (running) {
              lines.push({
                tone: 'warn',
                text: `已运行，但入口静态引用的依赖版本与声明不符：${mismatchText}。当前可能仍可工作，但存在兼容风险；更新版本不会补上它们。`,
              });
            } else {
              lines.push({
                tone: 'warn',
                text: `启动必需依赖的版本与声明不符：${mismatchText}。插件入口启动时会加载这些包，版本不符可能导致加载失败或运行异常；更新版本不会补上它们。`,
              });
            }
          }
        } else if (key === 'lazy') {
          const text = dependencyGroupText(group);
          lines.push({
            tone: 'warn',
            text: running
              ? `按需加载依赖不完整：${text}。插件已运行，启动不受影响；用到对应功能时可能失败。`
              : `按需加载依赖不完整：${text}。启动不受影响；用到对应功能时可能失败。`,
          });
        } else if (key === 'unused') {
          const text = dependencyGroupText(group);
          lines.push({
            tone: 'note',
            text: `声明但未在 Host 入口发现引用：${text}。可能已打包进产物、仅在客户端使用，或与 Host 自带版本不同；通常不影响启动。`,
          });
        } else {
          const text = dependencyGroupText(group);
          const note = probe.analysis?.note ? `（${probe.analysis.note}）` : '';
          lines.push({
            tone: 'note',
            text: `无法判断这些未解析依赖是否影响启动：${text}${note}。`,
          });
        }
      }
      return lines;
    }

    function runtimeTone(status) {
      if (status === 'running') {
        return {
          color: 'var(--dsw-alias-state-success-primary)',
          borderColor: 'var(--dsw-alias-state-success-primary)',
        };
      }
      if (status === 'failed' || status === 'problem') {
        return {
          color: 'var(--dsw-alias-state-error-primary)',
          borderColor: 'var(--dsw-alias-state-error-primary)',
        };
      }
      if (status === 'loading') return { color: 'var(--dsw-alias-brand-primary)', borderColor: 'var(--dsw-alias-brand-primary)' };
      return { color: 'var(--dsw-alias-label-tertiary)' };
    }

    /** Where DSH installed the plugin from, as recorded in the profile manifest. */
    function originBadge(plugin) {
      const origin = plugin.origin;
      if (!origin || !origin.kind) return null;
      const label =
        origin.kind === 'npm'
          ? '来自 npm'
          : origin.kind === 'git'
            ? '来自 Git'
            : origin.kind === 'local'
              ? '本地链接'
              : origin.kind === 'tarball'
                ? '来自 tarball'
                : origin.kind;
      const tone =
        origin.kind === 'npm'
          ? { color: 'var(--dsw-alias-state-success-primary)', borderColor: 'var(--dsw-alias-state-success-primary)' }
          : origin.kind === 'local'
            ? { color: 'var(--dsw-alias-label-tertiary)' }
            : {};
      const detail = origin.transitive ? `（随 ${origin.parent || '上级插件'} 安装）` : '';
      return h(Badge, { style: tone, title: origin.spec ? `安装记录：${origin.spec}` : undefined }, `${label}${detail}`);
    }

    /** How the update source was decided: recorded install origin, manual override, or inferred. */
    function sourceBasisLabel(plugin) {
      if (plugin.override || plugin.sourceBasis === 'override') return '手动指定';
      if (plugin.sourceBasis === 'recorded') return '按安装记录';
      if (plugin.sourceBasis === 'inferred') return '按 package.json 推测';
      return '';
    }

    /** The runtime badge: whether DSH has this plugin enabled and running right now. */
    function RuntimeBadge({ runtime }) {
      if (!runtime) return null;
      const dot = runtime.status === 'running' ? '● ' : runtime.status === 'failed' ? '✕ ' : runtime.status === 'problem' ? '⚠ ' : '○ ';
      return h(
        Badge,
        { style: runtimeTone(runtime.status) },
        `${dot}${runtime.label}${runtime.phase && runtime.status === 'loading' ? `（${runtime.phase}）` : ''}`,
      );
    }

    /** One selectable upstream version with its compatibility verdict. */
    function VersionPicker({ plugin, check, chosen, onChoose }) {
      const versions = check.versions || [];
      const recommended = check.recommended || null;
      const recommendedItem = versions.find((item) => item.version === recommended) || null;
      const chosenItem = versions.find((item) => item.version === chosen) || null;
      const why = (item) => {
        if (item.sourceOnly === true) return '缺少构建产物，不能直接替换';
        if (item.deprecated) return `已废弃：${item.deprecated}`;
        if (item.compatibility?.compatible === false) return (item.compatibility.reasons || []).join('；') || '与当前环境不兼容';
        if (item.compatibility?.compatible === null) return '该版本未声明 DSH 版本要求，无法确认兼容性';
        return '与当前 DSH / Node 兼容';
      };
      return h(
        'div',
        { style: S.versionList },
        h(
          'div',
          { style: S.row },
          h('span', { style: S.note }, `可选版本 ${versions.length} 个（当前已装 ${plugin.version}）`),
          h('span', { style: { flex: 1 } }),
          recommendedItem
            ? h(
                'span',
                { style: S.recBox },
                `推荐 ${recommendedItem.version}：${why(recommendedItem)}`,
              )
            : h('span', { style: S.note }, '没有找到同时满足兼容与可替换的版本'),
        ),
        ...versions.map((item) =>
          h(
            'label',
            {
              key: item.version,
              style: {
                ...S.versionRow,
                ...(chosen === item.version ? S.versionRowActive : {}),
                ...(item.sourceOnly === true ? S.versionRowDisabled : {}),
              },
            },
            h('input', {
              type: 'radio',
              name: `offline-updater-version-${plugin.name}`,
              checked: chosen === item.version,
              disabled: item.sourceOnly === true,
              onChange: () => onChoose(item.version),
            }),
            h('span', { style: S.versionTitle }, item.version),
            item.recommended ? h(Badge, { style: runtimeTone('running') }, '★ 推荐') : null,
            item.prerelease ? h(Badge, null, '预发布') : null,
            item.deprecated ? h(Badge, { style: toneFor('error') }, '已废弃') : null,
            item.bundle === false ? h(Badge, { style: toneFor('error') }, '非 DSH 插件') : null,
            item.sourceOnly === true ? h(Badge, { style: toneFor('error') }, '只有源码') : null,
            h('span', { style: { flex: 1 } }),
            h('span', { style: S.note }, why(item)),
            item.publishedAt ? h('span', { style: S.mono }, formatTime(item.publishedAt)) : null,
          ),
        ),
        chosenItem && chosenItem.compatibility?.compatible === false
          ? h('div', { style: S.error }, `你选的 ${chosenItem.version} 与当前环境不兼容，更新会被拒绝。`)
          : null,
      );
    }

    function StatusBadge({ check }) {
      if (!check) return null;
      if (check.loading) return h(Badge, null, '检查中…');
      if (check.sourceOnly) return h(Badge, { style: toneFor('error') }, '只有源码');
      const labels = { update: '有新版本', current: '已最新', unknown: '未知', error: '检查失败' };
      return h(Badge, { style: toneFor(check.status) }, labels[check.status] || check.status);
    }

    function ProgressBar({ value, style }) {
      const percent = Math.max(0, Math.min(100, Number(value) || 0));
      return h(
        'div',
        { style: { ...S.bar, ...(style || {}) } },
        h('div', { style: { ...S.barFill, width: `${percent}%` } }),
      );
    }

    /** Percent of the current plugin's own update, from the Host's step counter. */
    function progressOf(name, progress) {
      if (!progress || progress.active !== true || progress.name !== name) return null;
      const total = Number(progress.total) || STEP_TOTAL;
      const index = Number(progress.stepIndex) || 0;
      return {
        percent: Math.round(((index + 0.5) / total) * 100),
        step: progress.step || '',
        message: progress.message || '',
      };
    }

    /** Local wall-clock text for a stored ISO timestamp, so it matches what the user just saw. */
    function formatTime(value) {
      if (!value) return '';
      const time = Date.parse(value);
      if (!Number.isFinite(time)) return String(value);
      const date = new Date(time);
      const pad = (number) => String(number).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    }

    function SidebarIcon({ size }) {
      const edge = size || 18;
      return h(
        'svg',
        {
          width: edge,
          height: edge,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M20 11a8 8 0 1 0-2.7 6' }),
        h('path', { d: 'M20 4v7h-7' }),
      );
    }

    /**
     * Action shown in the plugin detail ("配置") page, next to 卸载. The slot
     * passes the plugin `subject` being viewed; only render for our package.
     * `onOpen` comes from the Host `layout` service and selects our main panel.
     */
    function OpenUpdaterAction({ subject, packageName, onOpen }) {
      if (subject?.kind !== 'bundle' && subject?.kind !== 'row') return null;
      if (subject.pkg?.name !== packageName) return null;
      if (subject.kind === 'row' && subject.row?.moduleName !== packageName) return null;
      return h(
        'button',
        {
          type: 'button',
          style: { ...S.button, height: 28 },
          title: '在主区域打开离线更新页面',
          onClick: onOpen,
        },
        '打开离线更新',
      );
    }

    function Tab({ standalone }) {
      const [state, setState] = useState(null);
      const [error, setError] = useState('');
      const [checks, setChecks] = useState({});
      const [flash, setFlash] = useState('');
      const [working, setWorking] = useState(false);
      const [editing, setEditing] = useState(null);
      const [draft, setDraft] = useState('');
      const [pending, setPending] = useState(null);
      const [progress, setProgress] = useState(null);
      const [sidebarOn, setSidebarOn] = useState(true);
      const [tabOn, setTabOn] = useState(true);
      const [outcomes, setOutcomes] = useState({});
      const [expanded, setExpanded] = useState({});
      /** Which group headers are open; a group with no entry here starts open. */
      const [collapsed, setCollapsed] = useState({});
      /** '' shows every group; otherwise the one group id being viewed. */
      const [focusGroup, setFocusGroup] = useState('');
      const [query, setQuery] = useState('');
      /** '' or one runtime bucket ('running' | 'failed' | 'not-running') chosen from the toolbar stats. */
      const [runtimeFilter, setRuntimeFilter] = useState('');
      /** Per-plugin chosen target version from the checked version list. */
      const [selectedVersion, setSelectedVersion] = useState({});
      const mounted = useRef(true);

      useEffect(() => {
        mounted.current = true;
        return () => {
          mounted.current = false;
        };
      }, []);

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

      const applyState = useCallback((data) => {
        setState(data);
        if (data && data.settings && typeof data.settings.sidebarEntry === 'boolean') {
          setSidebarOn(data.settings.sidebarEntry);
        }
        if (data && data.settings && typeof data.settings.tabEntry === 'boolean') {
          setTabOn(data.settings.tabEntry);
        }
        if (data && data.progress) setProgress(data.progress);
        if (data && data.busy === false && data.progress && data.progress.active === false) setWorking(false);
      }, []);

      const refresh = useCallback(async () => {
        try {
          const data = await request('/state');
          applyState(data);
          setError('');
          return data;
        } catch (failure) {
          setError(failure.message);
          return null;
        }
      }, [request, applyState]);

      useEffect(() => {
        refresh();
      }, [refresh]);

      // Poll the Host while an update or rollback runs, so the card shows the current step.
      useEffect(() => {
        if (!working) return undefined;
        let stopped = false;
        const tick = async () => {
          try {
            const data = await request('/progress');
            if (!stopped && mounted.current) setProgress(data.progress || null);
          } catch {
            /* progress is advisory; the operation itself reports its own failure */
          }
        };
        tick();
        const timer = setInterval(tick, 700);
        return () => {
          stopped = true;
          clearInterval(timer);
        };
      }, [working, request]);

      const mergeChecks = useCallback((results) => {
        setChecks((previous) => {
          const next = { ...previous };
          for (const result of results) next[result.name] = result;
          return next;
        });
      }, []);

      const checkOne = async (name) => {
        setChecks((previous) => ({ ...previous, [name]: { ...(previous[name] || {}), name, loading: true } }));
        setOutcomes((previous) => {
          const next = { ...previous };
          delete next[name];
          return next;
        });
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
        // Collapse the confirm bar first: once the update starts, the progress row is
        // the only thing the card should show.
        setPending(null);
        setWorking(true);
        setError('');
        setFlash('');
        setProgress(null);
        try {
          const data = await request('/update', { method: 'POST', body: JSON.stringify(payload) });          const lines = (data.results || []).map((item) => `${item.ok ? '✓' : '✗'} ${item.name}: ${item.message}`);
          setOutcomes((previous) => {
            const next = { ...previous };
            for (const item of data.results || []) {
              next[item.name] = {
                ok: item.ok === true,
                skipped: item.skipped === true,
                message: item.message,
                at: Date.now(),
              };
            }
            return next;
          });
          setFlash(
            [
              ...lines,
              '',
              '列表已自动刷新。已重新加载的插件可直接使用；其余插件需要重启 DSH 后生效。',
            ].join('\n'),
          );
          setChecks((previous) => {
            const next = { ...previous };
            for (const item of data.results || []) {
              if (item.ok && !item.skipped) delete next[item.name];
            }
            return next;
          });
          await refresh();
        } catch (failure) {
          setError(failure.message);
        } finally {
          setWorking(false);
          setPending(null);
          try {
            const data = await request('/progress');
            setProgress(data.progress || null);
          } catch {
            /* ignore */
          }
        }
      };

      const runRollback = async (name, backup) => {
        setPending(null);
        setWorking(true);
        setError('');
        setFlash('');
        setProgress(null);
        try {
          const data = await request('/rollback', {
            method: 'POST',
            body: JSON.stringify({
              name,
              confirm: true,
              ...(backup?.path ? { backupPath: backup.path } : {}),
              ...(backup?.at ? { at: backup.at } : {}),
            }),
          });
          const suffix = data.reload?.reloaded
            ? '插件已重新加载。'
            : `需要重启 DSH 后生效${data.reload?.reason ? `（${data.reload.reason}）` : ''}。`;
          setOutcomes((previous) => ({
            ...previous,
            [data.name]: {
              ok: true,
              message: `已回滚到 ${data.restoredTo}；${suffix}`,
              at: Date.now(),
            },
          }));
          setFlash(`${data.name} 已回滚到 ${data.restoredTo}；${suffix}`);
          setChecks((previous) => {
            const next = { ...previous };
            delete next[data.name];
            return next;
          });
          await refresh();
        } catch (failure) {
          setError(failure.message);
        } finally {
          setWorking(false);
          setPending(null);
          try {
            const data = await request('/progress');
            setProgress(data.progress || null);
          } catch {
            /* ignore */
          }
        }
      };

      const deleteBackup = async (name, backup, all) => {
        setPending(null);
        setWorking(true);
        setError('');
        setFlash('');
        try {
          const data = await request('/backup', {
            method: 'POST',
            body: JSON.stringify({
              name,
              all: all === true,
              ...(backup?.path ? { backupPath: backup.path } : {}),
              ...(backup?.at ? { at: backup.at } : {}),
            }),
          });
          setFlash(
            all
              ? `${name} 的 ${data.deleted.length} 份备份已全部删除。`
              : `已删除 ${name} 的一份备份（${data.deleted[0]?.from ?? '未知版本'}）。`,
          );
          setPending(null);
          await refresh();
        } catch (failure) {
          setError(failure.message);
        } finally {
          setWorking(false);
        }
      };

      const reloadPlugin = async (name) => {
        setWorking(true);
        setError('');
        setFlash('');
        try {
          const data = await request('/reload', { method: 'POST', body: JSON.stringify({ name }) });
          setOutcomes((previous) => ({
            ...previous,
            [name]: {
              ok: data.reloaded === true,
              message: data.reloaded ? '已重新加载插件。' : `未能重新加载：${data.reason}`,
              at: Date.now(),
            },
          }));
        } catch (failure) {
          setError(failure.message);
        } finally {
          setWorking(false);
        }
      };

      const installDeps = async (name) => {
        setPending(null);
        setWorking(true);
        setError('');
        setFlash('');
        setProgress(null);
        try {
          const data = await request('/deps', { method: 'POST', body: JSON.stringify({ name, confirm: true }) });
          const remaining = dependencyIssues(data.probe);
          let message;
          if (data.alreadyComplete) message = '运行时依赖已经齐全，无需安装。';
          else if (data.ok) {
            const suffix = data.reload?.reloaded
              ? '插件已重新加载。'
              : `需要重启 DSH 后生效${data.reload?.reason ? `（${data.reload.reason}）` : ''}。`;
            message = `已安装依赖（${(data.installed || []).join('、')}）；${suffix}`;
          } else {
            message = `依赖安装后仍不完整：${dependencyText(remaining) || '请查看 DSH 日志。'}`;
          }
          setOutcomes((previous) => ({ ...previous, [name]: { ok: data.ok === true, message, at: Date.now() } }));
          if (data.ok) setFlash(`${name}：${message}`);
          setChecks((previous) => {
            const next = { ...previous };
            delete next[name];
            return next;
          });
          await refresh();
        } catch (failure) {
          setOutcomes((previous) => ({
            ...previous,
            [name]: { ok: false, message: `补装依赖失败：${failure.message}`, at: Date.now() },
          }));
          setError(failure.message);
        } finally {
          setWorking(false);
          try {
            const data = await request('/progress');
            setProgress(data.progress || null);
          } catch {
            /* ignore */
          }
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

      const toggleSidebar = async () => {
        const next = !sidebarOn;
        setSidebarOn(next);
        emitSidebarPreference(next);
        setError('');
        try {
          await request('/settings', { method: 'POST', body: JSON.stringify({ sidebarEntry: next }) });
          setFlash(next ? '已在侧边栏显示「离线更新」入口。' : '已隐藏侧边栏入口。');
        } catch (failure) {
          // The switch still works for this page load; only persistence needs the Host half.
          setFlash(
            `${next ? '已在侧边栏显示「离线更新」入口。' : '已隐藏侧边栏入口。'}（当前页面生效；未能写入设置：${failure.message}）`,
          );
        }
      };

      const toggleTab = async () => {
        const next = !tabOn;
        setTabOn(next);
        emitTabPreference(next);
        setError('');
        try {
          await request('/settings', { method: 'POST', body: JSON.stringify({ tabEntry: next }) });
          setFlash(next ? '已在插件页顶部显示「离线更新」标签。' : '已隐藏插件页顶部的「离线更新」标签。');
        } catch (failure) {
          // The switch still works for this page load; only persistence needs the Host half.
          setFlash(
            `${next ? '已在插件页顶部显示「离线更新」标签。' : '已隐藏插件页顶部的「离线更新」标签。'}（当前页面生效；未能写入设置：${failure.message}）`,
          );
        }
      };

      const plugins = state?.plugins || [];

      // Group membership comes from the Host so the page and the tool agree; the
      // fallback keeps an older Host usable.
      const groups = state?.groups?.length
        ? state.groups
        : [{ id: 'all', label: '全部插件', kind: 'custom', count: plugins.length, plugins }];

      const needle = query.trim().toLowerCase();
      const matches = (plugin) =>
        !needle ||
        plugin.name.toLowerCase().includes(needle) ||
        (plugin.description || '').toLowerCase().includes(needle) ||
        (plugin.source || '').toLowerCase().includes(needle);
      const runtimeMatches = (plugin) => {
        if (!runtimeFilter) return true;
        if (runtimeFilter === 'running') return plugin.runtime?.status === 'running';
        if (runtimeFilter === 'failed') return plugin.runtime?.status === 'failed';
        if (runtimeFilter === 'problem') return plugin.runtime?.status === 'problem';
        if (runtimeFilter === 'incompatible') return plugin.compatibility?.compatible === false;
        return (
          plugin.runtime?.status !== 'running' &&
          plugin.runtime?.status !== 'failed' &&
          plugin.runtime?.status !== 'problem'
        );
      };

      const visibleGroups = groups
        .filter((group) => !focusGroup || group.id === focusGroup)
        .map((group) => ({ ...group, plugins: group.plugins.filter(matches).filter(runtimeMatches) }))
        .filter((group) => group.plugins.length > 0);

      const shownCount = visibleGroups.reduce((sum, group) => sum + group.plugins.length, 0);
      const runningCount = plugins.filter((plugin) => plugin.runtime?.status === 'running').length;
      const failedCount = plugins.filter((plugin) => plugin.runtime?.status === 'failed').length;
      const problemCount = plugins.filter((plugin) => plugin.runtime?.status === 'problem').length;
      const incompatibleCount = plugins.filter((plugin) => plugin.compatibility?.compatible === false).length;
      const idleCount = plugins.length - runningCount - failedCount - problemCount;
      /** One-line answer to "which plugins are in this runtime bucket". */
      const runtimeBucketNames = (bucket) => {
        if (bucket === 'incompatible') {
          return plugins.filter((plugin) => plugin.compatibility?.compatible === false).map((plugin) => plugin.name);
        }
        return plugins
          .filter((plugin) =>
            bucket === 'running'
              ? plugin.runtime?.status === 'running'
              : bucket === 'failed'
                ? plugin.runtime?.status === 'failed'
                : bucket === 'problem'
                  ? plugin.runtime?.status === 'problem'
                  : plugin.runtime?.status !== 'running' &&
                    plugin.runtime?.status !== 'failed' &&
                    plugin.runtime?.status !== 'problem',
          )
          .map((plugin) => plugin.name);
      };
      const runtimeFilterLabel = { running: '运行中', failed: '加载失败', problem: '异常', incompatible: '不兼容', 'not-running': '未运行' };
      const groupTone = (kind) =>
        kind === 'profile'
          ? toneFor('update')
          : kind === 'shared'
            ? toneFor('current')
            : kind === 'workspace'
              ? { color: 'var(--dsw-alias-label-secondary)' }
              : {};

      const overall = progress && progress.active
        ? {
            percent: Math.round(
              (((Number(progress.stepIndex) || 0) + (Number(progress.totalNames) ? Number(progress.done) / Number(progress.totalNames) : 0.4)) /
                (Number(progress.total) || STEP_TOTAL)) *
                100,
            ),
            message: progress.message || '',
          }
        : null;

      /** A group starts expanded; only an explicit click stores a collapsed flag. */
      const isCollapsed = (id) => collapsed[id] === true;
      const toggleGroup = (id) =>
        setCollapsed((previous) => ({ ...previous, [id]: !previous[id] }));

      const groupHint = (group) => {
        if (group.kind === 'profile') return `D:\\…\\profiles\\${group.label.replace(/\s*配置$/, '')}\\node_modules`;
        if (group.kind === 'shared') return 'profiles\\node_modules';
        if (group.kind === 'home') return 'DSH_HOME\\node_modules';
        if (group.kind === 'workspace') return '本插件所在的 node_modules';
        return group.id.replace(/^custom:/, '');
      };

      const renderCard = (plugin) => {
        const check = checks[plugin.name];
        const local = pending && pending.name === plugin.name ? pending : null;
        const live = progressOf(plugin.name, progress);
        const busyHere = Boolean(live);
        const versions = check?.versions || [];
        const chosen = selectedVersion[plugin.name] || check?.recommended || '';
        const chosenItem = versions.find((item) => item.version === chosen) || null;
        const chosenBlocked =
          Boolean(chosenItem) &&
          (chosenItem.sourceOnly === true ||
            chosenItem.deprecated ||
            chosenItem.bundle === false ||
            chosenItem.compatibility?.compatible === false);
        return h(
            'div',
            { key: plugin.name, style: busyHere ? { ...S.card, ...S.activeCard } : S.card },
            h(
              'div',
              { style: S.row },
              h('span', { style: S.name }, plugin.name),
              h('span', { style: S.version }, `v${plugin.version}`),
              h(RuntimeBadge, { runtime: plugin.runtime }),
              plugin.compatibility?.compatible === false
                ? h(
                    Badge,
                    {
                      style: toneFor('error'),
                      title: `当前版本不满足运行环境要求：${(plugin.compatibility.reasons || []).join('；')}`,
                    },
                    '不兼容',
                  )
                : null,
              originBadge(plugin),
              h(Badge, { title: '更新时使用的来源' }, `更新源 ${plugin.source}`),
              plugin.override ? h(Badge, null, '手动源') : null,
              plugin.managed ? h(Badge, { style: toneFor('error') }, 'pnpm 管理') : null,
              h('span', { style: { flex: 1 } }),
              h(StatusBadge, { check }),
            ),
            plugin.origin || plugin.sourceBasis
              ? h(
                  'div',
                  { style: S.note },
                  plugin.origin
                    ? `安装来源：${plugin.origin.kind === 'npm' ? 'npm' : plugin.origin.kind === 'git' ? 'Git' : plugin.origin.kind === 'local' ? '本地链接' : plugin.origin.kind}${plugin.origin.transitive ? `（随 ${plugin.origin.parent || '上级插件'} 安装）` : ''}${plugin.origin.profile ? `，登记在 ${plugin.origin.profile} 配置` : ''}${plugin.origin.spec ? `，记录：${plugin.origin.spec}` : ''}`
                    : '安装来源：未在当前 profile 的依赖清单中找到（可能是离线放入的目录）',
                )
              : null,
            h(
              'div',
              { style: S.note },
              `更新源：${plugin.source}${sourceBasisLabel(plugin) ? `（${sourceBasisLabel(plugin)}）` : ''}`,
            ),
            (() => {
              const compat = plugin.compatibility;
              if (!compat || compat.compatible !== false) return null;
              const running = plugin.runtime?.status === 'running';
              const reasons =
                Array.isArray(compat.reasons) && compat.reasons.length
                  ? compat.reasons.join('；')
                  : '未满足声明的运行环境要求';
              return h(
                'div',
                { style: S.dangerBox },
                h('div', { style: { fontWeight: 600 } }, running ? '与当前运行环境不兼容，正在强制运行' : '与当前运行环境不兼容'),
                h('div', null, `当前版本 ${plugin.name}@${plugin.version} 不满足：${reasons}。`),
                h(
                  'div',
                  null,
                  running
                    ? '强制运行可能导致崩溃、功能异常或数据丢失，建议尽快更新到兼容版本或卸载。'
                    : 'DSH 插件管理器可能因此把它标为“异常”并禁止启用；强制运行可能导致崩溃、功能异常或数据丢失，建议更新到兼容版本或卸载。',
                ),
              );
            })(),
            plugin.runtime?.status === 'problem' && plugin.compatibility?.compatible !== false
              ? h(
                  'div',
                  { style: S.dangerBox },
                  plugin.runtime.diagnostic
                    ? `DSH 插件管理器报告异常：${plugin.runtime.diagnostic}`
                    : 'DSH 插件管理器报告该插件异常，请打开 DSH 插件页查看详情。',
                )
              : null,
            plugin.runtime?.status === 'failed' && plugin.runtime.diagnostic
              ? h('div', { style: S.error }, `加载失败：${plugin.runtime.diagnostic}`)
              : null,
            plugin.runtime?.status === 'not-registered' || plugin.runtime?.status === 'disabled'
              ? h(
                  'div',
                  { style: S.note },
                  plugin.runtime.status === 'disabled'
                    ? 'DSH 已安装但当前配置里禁用了它，因此没有运行。'
                    : '磁盘上有这份插件，但当前 profile 没有启用它，DSH 并未加载。',
                )
              : null,
            (() => {
              const lines = dependencyLines(plugin);
              if (!lines.length) return null;
              const issues = dependencyIssues(plugin.dependencies);
              const toneStyle = (tone) => (tone === 'error' ? S.error : tone === 'warn' ? S.warn : S.note);
              return h(
                'div',
                { style: { ...S.row, alignItems: 'flex-start' } },
                h(
                  'div',
                  { style: { flex: 1, minWidth: 200, display: 'flex', flexDirection: 'column', gap: 2 } },
                  ...lines.map((line, index) => h('div', { key: index, style: toneStyle(line.tone) }, line.text)),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    style: { ...S.button, ...S.primary },
                    disabled: working || plugin.managed,
                    title: plugin.managed ? 'pnpm 管理的插件请用包管理器补装依赖' : '在该插件目录内运行 npm install，安装 package.json 声明的依赖',
                    onClick: () => setPending({ kind: 'deps', name: plugin.name }),
                  },
                  `补装依赖（${issues.total}）`,
                ),
              );
            })(),
            h('div', { style: S.mono }, plugin.path),
            check && !check.loading
              ? h(
                  'div',
                  { style: check.status === 'error' || check.sourceOnly ? S.error : S.note },
                  `${check.latest?.version ? `最新：${check.latest.version}　` : ''}${check.note || ''}`,
                )
              : null,
            check && !check.loading && (check.versions || []).length
              ? h(VersionPicker, {
                  plugin,
                  check,
                  chosen: selectedVersion[plugin.name] || check.recommended || '',
                  onChoose: (version) => setSelectedVersion((previous) => ({ ...previous, [plugin.name]: version })),
                })
              : null,
            check?.sourceOnly === true
              ? h('div', { style: S.note }, '上游仓库只有源码（没有 lib/ 构建产物），已禁用更新以免插件无法加载。可以改用 npm 源，或换成带构建产物的 tarball。')
              : null,
            plugin.sourceError ? h('div', { style: S.error }, `更新源无效：${plugin.sourceError}`) : null,
            (plugin.backups || []).length
              ? h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                  h(
                    'div',
                    { style: S.row },
                    h(
                      'span',
                      { style: S.note },
                      `保留 ${plugin.backups.length} 份备份（最多 3 份）；最近一份可回滚到 ${plugin.backups[0].from}，更新于 ${formatTime(plugin.backups[0].at)}`,
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        style: S.button,
                        disabled: working,
                        onClick: () =>
                          setExpanded((previous) => ({ ...previous, [plugin.name]: !previous[plugin.name] })),
                      },
                      expanded[plugin.name] ? '收起备份' : '管理备份',
                    ),
                  ),
                  expanded[plugin.name]
                    ? h(
                        'div',
                        { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                        ...plugin.backups.map((backup, index) =>
                          h(
                            'div',
                            { key: backup.path, style: { ...S.row, ...S.backupRow } },
                            h('span', { style: S.backupTitle }, `${backup.from} → ${backup.to}`),
                            h('span', { style: S.mono }, formatTime(backup.at)),
                            index === 0 ? h(Badge, null, '最近') : null,
                            h('span', { style: { flex: 1 } }),
                            h(
                              'button',
                              {
                                type: 'button',
                                style: { ...S.button, ...S.danger },
                                disabled: working,
                                onClick: () => setPending({ kind: 'rollback', name: plugin.name, backup }),
                              },
                              '回滚到此版本',
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                style: S.button,
                                disabled: working,
                                onClick: () => setPending({ kind: 'deleteBackup', name: plugin.name, backup }),
                              },
                              '删除',
                            ),
                          ),
                        ),
                        h(
                          'div',
                          { style: S.row },
                          h(
                            'button',
                            {
                              type: 'button',
                              style: { ...S.button, ...S.danger },
                              disabled: working,
                              onClick: () => setPending({ kind: 'deleteAll', name: plugin.name }),
                            },
                            '删除全部备份',
                          ),
                        ),
                      )
                    : null,
                )
              : null,
            live
              ? h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                  h('div', { style: S.note }, `${live.message || live.step} · ${live.percent}%`),
                  h(ProgressBar, { value: live.percent }),
                )
              : null,
            !live && outcomes[plugin.name]
              ? h(
                  'div',
                  { style: { ...S.banner, ...(outcomes[plugin.name].ok ? S.success : S.error) } },
                  outcomes[plugin.name].message,
                )
              : null,
            local
              ? h(
                  'div',
                  { style: S.inlineConfirm },
                  h(
                    'span',
                    { style: { flex: 1, minWidth: 220 } },
                    local.kind === 'rollback'
                      ? `确认回滚 ${plugin.name} 到 ${local.backup?.from ?? '最近一次备份'}${local.backup?.at ? `（备份于 ${formatTime(local.backup.at)}）` : ''}？当前目录会被替换。`
                      : local.kind === 'deleteBackup'
                        ? `确认删除 ${plugin.name} 的备份 ${local.backup?.from ?? ''}（${formatTime(local.backup?.at)}）？删除后无法恢复。`
                        : local.kind === 'deleteAll'
                          ? `确认删除 ${plugin.name} 的全部 ${(plugin.backups || []).length} 份备份？删除后无法回滚。`
                          : local.kind === 'deps'
                            ? `确认在 ${plugin.name} 的插件目录内运行 npm install，为它补装运行时依赖？会写入该目录的 node_modules，可能需要几分钟。`
                            : `确认把 ${plugin.name} 更新到 ${local.versionLabel || `v${plugin.version}`}？${local.recommended ? '（推荐版本）' : ''}当前目录会先备份。${local.incompatible ? '⚠ 该版本与当前环境不兼容，更新会被拒绝。' : ''}${local.force && !local.version ? '该源无法比较版本，将强制替换为上游最新内容。' : ''}`,
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      style: { ...S.button, ...S.danger },
                      disabled: working || Boolean(local.incompatible),
                      onClick: () => {
                        if (local.kind === 'rollback') runRollback(plugin.name, local.backup);
                        else if (local.kind === 'deleteBackup') deleteBackup(plugin.name, local.backup, false);
                        else if (local.kind === 'deleteAll') deleteBackup(plugin.name, null, true);
                        else if (local.kind === 'deps') installDeps(plugin.name);
                        else
                          runUpdate({
                            names: [plugin.name],
                            confirm: true,
                            force: Boolean(local.force),
                            ...(local.version ? { version: local.version } : {}),
                          });
                      },
                    },
                    local.kind === 'rollback'
                      ? '确认回滚'
                      : local.kind === 'deleteBackup' || local.kind === 'deleteAll'
                        ? '确认删除'
                        : local.kind === 'deps'
                          ? '确认补装'
                          : '确认更新',
                  ),
                  h('button', { type: 'button', style: S.button, onClick: () => setPending(null) }, '取消'),
                )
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
                  disabled:
                    working ||
                    !plugin.canUpdate ||
                    !check ||
                    check.loading ||
                    check.status === 'error' ||
                    check.sourceOnly === true ||
                    check.status === 'current' ||
                    chosenBlocked,
                  onClick: () => {
                    const chosen = selectedVersion[plugin.name] || check?.recommended || '';
                    const chosenItem = (check?.versions || []).find((item) => item.version === chosen);
                    setPending({
                      kind: 'one',
                      name: plugin.name,
                      force: check.status === 'unknown' || !chosen,
                      version: chosen || undefined,
                      recommended: chosenItem?.recommended === true || chosen === (check?.recommended || ''),
                      versionLabel: chosenItem
                        ? `${chosenItem.version}${chosenItem.compatibility?.compatible === true ? '（兼容当前环境）' : chosenItem.compatibility?.compatible === false ? '（与当前环境不兼容）' : '（兼容性未知）'}`
                        : '',
                      incompatible: chosenItem?.compatibility?.compatible === false,
                    });
                  },
                },
                busyHere ? h('span', { style: { ...S.buttonFill, width: `${live.percent}%` } }) : null,
                h('span', { style: S.label, title: live ? live.message : undefined }, busyHere ? `更新中 ${live.percent}%` : '更新'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: S.button,
                  disabled: working,
                  onClick: () => {
                    setEditing(plugin.name);
                    setDraft(plugin.override ? plugin.source : '');
                  },
                },
                '设置源',
              ),
              h(
                'button',
                { type: 'button', style: S.button, disabled: working, onClick: () => reloadPlugin(plugin.name) },
                '重新加载',
              ),
              (plugin.backups || []).length
                ? h(
                    'button',
                    {
                      type: 'button',
                      style: S.button,
                      disabled: working,
                      onClick: () =>
                        setExpanded((previous) => ({ ...previous, [plugin.name]: !previous[plugin.name] })),
                    },
                    expanded[plugin.name] ? '收起备份' : `备份 ${plugin.backups.length}`,
                  )
                : null,
              !plugin.canUpdate
                ? h('span', { style: S.note }, '该位置不可直接替换，请用 DSH 的插件管理或重启后重试。')
                : null,
            ),
          );
      };

      return h(
        'div',
        { style: standalone ? { ...S.page, ...S.standalone } : S.page },
        h(
          'div',
          { style: S.header },
          h('h2', { style: S.title }, '离线插件更新'),
          h(
            'p',
            { style: S.subtitle },
            '检查从 npm 或 GitHub 离线安装的插件；更新会先备份当前目录，再替换，并在 DSH 支持时自动重新加载插件。更新完成后列表会自动刷新。',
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
          h(
            'label',
            { style: S.label, title: '开启后，侧边栏会多一个「离线更新」图标，点开即可直接进入本页面。' },
            h('input', {
              type: 'checkbox',
              checked: sidebarOn,
              disabled: working,
              onChange: toggleSidebar,
            }),
            '在侧边栏显示入口',
          ),
          h(
            'label',
            { style: S.label, title: '开启后，插件页顶部会多一个「离线更新」标签，点开即可进入本页面。关闭后仍可从侧边栏入口或插件详情页的「打开离线更新」按钮进入。' },
            h('input', {
              type: 'checkbox',
              checked: tabOn,
              disabled: working,
              onChange: toggleTab,
            }),
            '在插件页显示标签',
          ),
          state?.dataDir ? h('span', { style: S.mono }, `数据目录：${state.dataDir}`) : null,
        ),
        state && groups.length > 1
          ? h(
              'div',
              { style: S.chips },
              h(
                'button',
                {
                  type: 'button',
                  style: focusGroup ? S.chip : { ...S.chip, ...S.chipActive },
                  onClick: () => setFocusGroup(''),
                },
                `全部 ${plugins.length}`,
              ),
              ...groups.map((group) =>
                h(
                  'button',
                  {
                    key: group.id,
                    type: 'button',
                    style: focusGroup === group.id ? { ...S.chip, ...S.chipActive } : S.chip,
                    title: groupHint(group),
                    onClick: () => setFocusGroup(focusGroup === group.id ? '' : group.id),
                  },
                  `${group.label} ${group.count}`,
                ),
              ),
              h('input', {
                style: { ...S.input, flex: '0 1 200px', minWidth: 140 },
                value: query,
                placeholder: '按名称 / 来源筛选…',
                onChange: (event) => setQuery(event.target.value),
              }),
              h(
                'span',
                { style: S.note },
                needle ? `匹配 ${shownCount} 个` : `共 ${plugins.length} 个，${groups.length} 组`,
              ),
            )
          : null,
        state && plugins.length
          ? h(
              'div',
              { style: S.chips },
              h('span', { style: S.note }, '运行状态：'),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...S.statButton, ...runtimeTone('running'), ...(runtimeFilter === 'running' ? S.chipActive : {}) },
                  title: '只看运行中的插件',
                  onClick: () => setRuntimeFilter(runtimeFilter === 'running' ? '' : 'running'),
                },
                `● 运行中 ${runningCount}`,
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...S.statButton, ...runtimeTone('problem'), ...(runtimeFilter === 'problem' ? S.chipActive : {}) },
                  title: '只看被 DSH 插件管理器判定为异常的插件',
                  onClick: () => setRuntimeFilter(runtimeFilter === 'problem' ? '' : 'problem'),
                },
                `⚠ 异常 ${problemCount}`,
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...S.statButton, ...runtimeTone('problem'), ...(runtimeFilter === 'incompatible' ? S.chipActive : {}) },
                  title: '只看当前版本与运行中的 DSH / Node / 平台不兼容的插件',
                  onClick: () => setRuntimeFilter(runtimeFilter === 'incompatible' ? '' : 'incompatible'),
                },
                `⚠ 不兼容 ${incompatibleCount}`,
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...S.statButton, ...runtimeTone('failed'), ...(runtimeFilter === 'failed' ? S.chipActive : {}) },
                  title: '只看加载失败的插件',
                  onClick: () => setRuntimeFilter(runtimeFilter === 'failed' ? '' : 'failed'),
                },
                `✕ 加载失败 ${failedCount}`,
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...S.statButton, ...runtimeTone('disabled'), ...(runtimeFilter === 'not-running' ? S.chipActive : {}) },
                  title: '只看未运行的插件',
                  onClick: () => setRuntimeFilter(runtimeFilter === 'not-running' ? '' : 'not-running'),
                },
                `○ 未运行 ${idleCount}`,
              ),
            )
          : null,
        runtimeFilter && plugins.length
          ? h(
              'div',
              { style: { ...S.banner, display: 'flex', flexDirection: 'column', gap: 4 } },
              h(
                'div',
                { style: S.row },
                h(
                  'span',
                  { style: S.note },
                  `${runtimeFilterLabel[runtimeFilter]}的插件（${runtimeBucketNames(runtimeFilter).length} 个）：`,
                ),
                h(
                  'button',
                  { type: 'button', style: S.button, onClick: () => setRuntimeFilter('') },
                  '显示全部',
                ),
              ),
              h('div', { style: S.note }, runtimeBucketNames(runtimeFilter).join('、') || '（无）'),
            )
          : null,
        error ? h('div', { style: { ...S.banner, ...S.error } }, error) : null,
        flash ? h('div', { style: { ...S.banner, ...S.success } }, flash) : null,
        overall
          ? h(
              'div',
              { style: { ...S.banner, display: 'flex', flexDirection: 'column', gap: 6 } },
              h('span', null, `正在处理：${overall.message}`),
              h(ProgressBar, { value: overall.percent }),
            )
          : null,
        pending && pending.kind === 'all'
          ? h(
              'div',
              { style: S.banner },
              h(
                'div',
                { style: S.row },
                h('span', null, `确认更新全部 ${plugins.length} 个插件？将逐个下载并替换目录，每个插件替换前都会备份。`),
                h(
                  'button',
                  {
                    type: 'button',
                    style: { ...S.button, ...S.danger },
                    disabled: working,
                    onClick: () => runUpdate({ all: true, confirm: true }),
                  },
                  '确认更新',
                ),
                h('button', { type: 'button', style: S.button, onClick: () => setPending(null) }, '取消'),
              ),
            )
          : null,
        !state && !error ? h('p', { style: S.note }, '加载中…') : null,
        state && !plugins.length
          ? h('p', { style: S.note }, '没有发现可更新的离线插件。插件应位于 profile、$DSH_HOME/profiles 或本插件所在的 node_modules 中。')
          : null,
        state && plugins.length && !visibleGroups.length
          ? h('p', { style: S.note }, '当前筛选没有匹配的插件。')
          : null,
        ...visibleGroups.map((group) => {
          // A search result must never hide behind a collapsed group the user closed earlier.
          const open = needle ? true : !isCollapsed(group.id);
          return h(
            'div',
            { key: group.id, style: S.group },
            h(
              'div',
              {
                style: S.groupHeader,
                onClick: () => toggleGroup(group.id),
                role: 'button',
                title: groupHint(group),
              },
              h('span', { style: S.caret }, open ? '▼' : '▶'),
              h('span', { style: { ...S.groupTitle, ...groupTone(group.kind) } }, group.label),
              h(Badge, null, `${group.plugins.length} 个`),
              (() => {
                const running = group.plugins.filter((plugin) => plugin.runtime?.status === 'running').length;
                return running ? h(Badge, { style: runtimeTone('running') }, `● 运行中 ${running}`) : null;
              })(),
              h('span', { style: S.groupPath }, groupHint(group)),
              h('span', { style: { flex: 1 } }),
              open ? null : h('span', { style: S.note }, '已收起'),
            ),
            open ? h('div', { style: S.group }, ...group.plugins.map(renderCard)) : null,
          );
        }),
      );
    }

    return {
      name: ID,
      inject: ['slots'],
      apply(ctx) {
        const disposers = [];
        let iconDispose = null;
        let tabDispose = null;

        // Only the sidebar icon follows the preference. The main-panel entry stays registered, so
        // hiding the icon can never pull the page out from under someone standing on it.
        const setSidebarEntry = (enabled) => {
          if (enabled && !iconDispose) {
            iconDispose = ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                { name: 'sidebar.panellist', id: ID, order: 55, label: () => '离线更新' },
                SidebarIcon,
              ),
            );
            return;
          }
          if (!enabled && iconDispose) {
            try {
              iconDispose();
            } catch {
              /* ignore */
            }
            iconDispose = null;
          }
        };

        // The plugin-page tab follows its own preference. The main panel stays registered,
        // so the page remains reachable through the sidebar and the plugin detail action.
        const setTabEntry = (enabled) => {
          if (enabled && !tabDispose) {
            tabDispose = ctx.slots.inject('plugins.tab', () =>
              ctx.slots.register({ name: 'plugins.tab', id: ID, order: 5, label: () => '离线更新' }, Tab),
            );
            return;
          }
          if (!enabled && tabDispose) {
            try {
              tabDispose();
            } catch {
              /* ignore */
            }
            tabDispose = null;
          }
        };

        prefListeners.add(setSidebarEntry);
        disposers.push(() => prefListeners.delete(setSidebarEntry));
        tabPrefListeners.add(setTabEntry);
        disposers.push(() => tabPrefListeners.delete(setTabEntry));

        disposers.push(
          ctx.slots.inject('main', () =>
            ctx.slots.register({ name: 'main', key: ID }, () => h(Tab, { standalone: true })),
          ),
        );

        // Plugin detail ("配置") page action: opens the same main panel. `layout` is an
        // optional service; older DSH builds without it simply get no detail button.
        if (typeof ctx.inject === 'function') {
          const stopDetail = ctx.inject(['layout'], (pageCtx) => {
            const stopActions = pageCtx.slots.inject('plugins.detail.actions', () =>
              pageCtx.slots.register(
                {
                  name: 'plugins.detail.actions',
                  id: `${ID}-open`,
                  order: 20,
                  inject: () => ({
                    packageName: ID,
                    onOpen: () => pageCtx.layout.selectPanel(ID),
                  }),
                },
                OpenUpdaterAction,
              ),
            );
            return () => {
              try {
                stopActions();
              } catch {
                /* ignore */
              }
            };
          });
          if (typeof stopDetail === 'function') disposers.push(stopDetail);
        }

        // Show both entries by default; stored preferences can hide them. If the Host half
        // predates the settings route (before a restart), the entries still appear.
        fetch(`${API}/settings`)
          .then((response) => response.json())
          .then((data) => {
            setSidebarEntry(data?.settings?.sidebarEntry !== false);
            setTabEntry(data?.settings?.tabEntry !== false);
          })
          .catch(() => {
            setSidebarEntry(true);
            setTabEntry(true);
          });

        return () => {
          setSidebarEntry(false);
          setTabEntry(false);
          for (const dispose of disposers.reverse()) {
            try {
              dispose?.();
            } catch {
              /* ignore */
            }
          }
        };
      },
    };
  },
});
