# 离线插件更新

DSH 自带 Plugin Manager 的更新路径只覆盖“登记在 registry / Git 源”的插件。从 GitHub 或 npm 下载压缩包、再手工放进 `node_modules` 的离线副本，没有版本元数据可追踪，更新只能靠手动替换。

本插件补上这一段：扫描本地插件目录，按包名和仓库信息查上游版本，下载后校验并替换，同时保留可回滚的备份。

## 使用位置

安装后刷新“插件”页，顶部标签栏会多出 **离线更新**。页面会列出：

- 插件名与当前版本
- 实际安装路径（本地链接会显示 `链接 -> 实际目录`）
- 当前使用的更新源
- 最近一次更新后可回滚的版本

每个插件可执行：

1. **检查**：查询上游最新版本，显示“有新版本 / 已最新 / 未知 / 检查失败”。
2. **更新**：二次确认后下载并替换。目标目录会被改名为隐藏备份，新内容换入；失败自动还原。
3. **设置源**：覆盖自动识别结果。
4. **回滚**：恢复最近一次备份。

“全部更新”会按列表顺序逐个处理，某个失败不会中断其它插件。

## Agent 工具

工具名 `plugin_updates`，动作：

- `list`：读取插件清单与更新源。
- `check` + `names`：检查指定插件；不带 `names` 检查全部。
- `update` + `names` / `all` + `confirm: true`：执行替换。
- `rollback` + `name` + `confirm: true`：回滚。
- `source` + `name` + `source`：设置更新源，空字符串恢复自动。

更新类动作必须显式传 `confirm: true`，避免误替换。

## 安全策略

- 压缩包必须在包根目录包含 `package.json`，且 `name` 与已安装插件一致。
- 必须带 `dsh` 字段或 `cordis.patch.yml`，否则视为非 DSH 插件并拒绝。
- 解包时拒绝绝对路径和 `..` 穿越；解压后大小上限 256 MB，下载上限 80 MB。
- 不修改 profile 的 `package.json` 或 `pnpm-lock.yaml`，只替换插件目录。若插件依赖发生变化，建议之后用 DSH 的插件管理重新安装一次。
- 备份目录位于目标目录同级，命名为 `.offline-updater-backup-<包名>-<时间>`，最多保留 3 份；扫描插件时会忽略这些点目录。
- 由 pnpm 管理（路径含 `.pnpm`）或位于 `app.asar` 的插件不会被替换。

## 已知限制

- 更新 Host 代码后必须重启 DSH；界面不会自动重启。
- 压缩包内若包含符号链接，会被跳过。
- 直接 tarball 源没有版本号，只能“强制更新”。
- GitHub 未认证 API 限速 60 次/小时；可配置 token。
- 只能识别 profile `node_modules`、`$DSH_HOME/profiles/node_modules`、`$DSH_HOME/node_modules`、本插件所在 `node_modules` 及 `roots` 配置中列出的目录。