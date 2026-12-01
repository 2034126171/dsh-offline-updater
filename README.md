# dsh-offline-updater

给 DeepSeek Harness 用的离线插件更新器。它扫描当前 profile 与本插件所在 `node_modules` 里的 DSH 插件，检查 npm / GitHub 上是否有新版本，并把新版本下载、解包、备份后替换到原目录。

> 这是本工作区内的本地插件包，尚未发布到 npm。

## 能力

- **插件页新增“离线更新”标签**：列出离线安装的插件、当前版本、安装路径和更新源；支持逐个或全部检查、更新、回滚、手动指定更新源。
- **Agent 工具 `plugin_updates`**：同一套操作也可以通过对话调用（`list` / `check` / `update` / `rollback` / `source`）。
- **自动识别更新源**：优先读 `package.json` 的 `repository` / `homepage` 中的 GitHub 地址；没有时按 npm 包名查询 `registry.npmjs.org`。
- **安全替换**：先把新版本解压到目标目录旁的临时目录，校验包名、版本和 bundle 声明，再把旧目录改名为隐藏备份、把新目录换入。失败会自动还原。
- **回滚**：保留最近 3 份备份，可从界面或工具恢复。
- **重启提示**：Host 代码替换后必须重启 DSH 才会加载新代码。

## 更新源写法

在“设置源”里或工具的 `source` 参数中使用：

| 写法 | 含义 |
| --- | --- |
| 留空 / `auto` | 自动识别（GitHub `repository`，否则 npm 包名） |
| `npm:package-name` | 从 npm registry 的 `latest` 版本更新 |
| `github:owner/repo` | 从 GitHub 最新 release，其次最新 tag，最后默认分支 commit |
| `github:owner/repo#v1.2.3` | 固定到指定 tag / 分支 |
| `tar:https://host/path/pkg.tar.gz` | 直接 tarball 源（无版本比较，需要“强制更新”） |
| `none` | 不检查 |

GitHub API 未认证时限速 60 次/小时。可在插件配置里设置 `githubToken`，或给 DSH 进程设置 `GITHUB_TOKEN` 环境变量。

## 配置（可选）

`cordis.patch.yml` 的 `config` 默认是 `{}`。支持：

```yaml
- insert:
    - id: dsh-offline-updater
      name: dsh-offline-updater
      config:
        roots:
          - 'E:\myfiles\DeepSeek Harness Workspace\node_modules'
        registry: https://registry.npmjs.org
        githubToken: ghp_xxx
        dataDir: 'E:\myfiles\DeepSeek Harness Workspace\node_modules\dsh-offline-updater\.data'
        concurrency: 4
```

`roots` 会追加到默认扫描位置：profile 的 `node_modules`、`$DSH_HOME/profiles/node_modules`、`$DSH_HOME/node_modules`、本插件所在 `node_modules`。`dataDir` 默认：设置了 `DSH_PROFILE_DIR` 时为 `<DSH_PROFILE_DIR>/.dsh-offline-updater`，否则为 `<DSH_HOME>/offline-updater`。

## 安装

在 DSH 里用 Plugin Manager 安装本目录（`install_bundle`，目标为这个文件夹的绝对路径）。安装后刷新插件页即可看到“离线更新”标签；只有替换过 Host 代码后，才需要重启 DSH 加载新代码。

## 不处理的情况

- 由 pnpm 安装在 `.pnpm` 存储里的包：直接替换会破坏包管理器状态，插件会拒绝并提示使用 DSH 自带的更新/重装。
- DSH 安装目录（`app.asar`）内的内置插件：只读，拒绝替换。
- 包名与压缩包内 `package.json` 的 `name` 不一致：拒绝替换，避免换错包。
- 只支持 `.tar.gz` / `.tgz`，不支持 zip。

## 目录

```
dsh-offline-updater/
  package.json
  cordis.patch.yml
  icon.svg
  locale/{en,zh}.json
  docs/DETAIL.md
  lib/index.js        Host 入口、HTTP 路由、plugin_updates 工具
  lib/updater.js      扫描、检查、下载替换、回滚
  lib/sources.js      更新源解析与 npm/GitHub 查询
  lib/tar.js          安全 tar/tar.gz 解包
  lib/fsutil.js       JSON 状态读写
  lib/versions.js     版本比较
  client/client.js    插件页“离线更新”标签
```