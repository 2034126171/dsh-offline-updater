# Changelog

## 1.0.0

首个正式版本。相对最初的手动发布版（0.1.0），补齐了"更新之后"的整套体验。

### 修复

- **确认条在更新期间不消失**：点击确认后，卡片里的"确认更新 xxx？当前目录会先备份。"会一直留在原地，直到整次更新结束才被收起。现在点击确认的一瞬间就收起，卡片只显示进度。`runUpdate` / `runRollback` / `deleteBackup` 都改为在开始时清空待确认状态。
- **可回滚的版本与时间对不上**：旧实现只读 `history.json` 的最后一条记录，且 tarball 源会把 `to` 记成 `archive`。现在改为直接扫描磁盘上的备份目录，并与历史双向对齐：历史有而目录已消失的记录会自动清理，版本号优先取记录、其次读该备份自己的 `package.json`，时间按本地时区显示。
- **更新后不自动加载**：替换文件后新增"重新加载"，通过 Plugin Manager 关→开该 bundle 触发 HMR 重新 import。先按 bundle 名切换，bundle 不适用时回退到该插件的 Loader entry id；中途失败会把插件恢复为开启状态。更新与回滚成功后都会自动调用。
- **扫描范围漏掉 profile 自己的 `node_modules`**：装在 `profiles/<name>/node_modules` 里的插件此前完全不可见。现在会枚举每个 profile，可见插件从 23 个增加到 68 个。
- **GitHub 源码包会把插件弄坏**：源码 tarball 不含 `lib/` 等构建产物，替换后 `main` / `exports` 指向不存在的文件，插件下次加载直接报 `ENOENT`。现在检查阶段会探测该 ref 是否提交了入口文件，缺失就标记"只有源码"并禁用更新；替换阶段再校验一次，缺失则中止且不动旧目录。
- **同名不同项目的 npm 包**：npm 源会先确认 registry 上存在当前已安装的那个版本号，否则判定为撞名项目并拒绝自动更新。

### 新增

- **多份备份管理**：每张卡片可展开备份列表，逐份显示"旧版本 → 新版本"、本地时间与来源，可"回滚到此版本"或"删除"，也可一次删除全部。删除只允许动该插件目录下 `.offline-updater-backup-` 开头的目录。
- **实时进度**：更新时按钮内显示百分比填充，卡片内显示当前步骤（准备 / 下载 / 解压 / 校验 / 替换 / 完成）与进度条，随 Host 轮询刷新。
- **侧边栏入口开关**：工具栏勾选框可把"离线更新"固定到左侧边栏，点图标直接进入本页面；状态写入 `settings.json`，重启后保持。
- **新增 Host 路由**：`/offline-updater/progress`、`/offline-updater/settings`、`/offline-updater/reload`、`/offline-updater/backup`。
- **Agent 工具扩展**：`plugin_updates` 新增 `backup` 与 `reload` 动作，`list` 会输出每份备份。

### 说明

- `private` 仍为 `true`：只用于本地 / Git 安装，不会被误发到 npm。若要发布到 npm，需自行移除该字段。
- 更新后能否免重启，取决于目标插件是否登记为 profile bundle；不能免重启时会明确提示重启 DSH。
