# dsh-offline-updater

给 DeepSeek Harness 用的离线插件更新器。它扫描当前 profile 与本插件所在 `node_modules` 里的 DSH 插件，检查 npm / GitHub 上是否有新版本，并把新版本下载、解包、备份后替换到原目录。

仓库：<https://github.com/2034126171/dsh-offline-updater>　当前版本 **1.8.0**（见 [CHANGELOG.md](./CHANGELOG.md)）。

> 这是本地 / Git 安装用的插件包，`private` 为 `true`，不会发布到 npm。

## 能力

- **插件页新增“离线更新”标签**：列出离线安装的插件、当前版本、安装路径和更新源；支持逐个或全部检查、更新、回滚、手动指定更新源。
- **按安装位置分组**：列表按扫描根目录分组（`desktop 配置` / `web 配置` / `所有配置共享` / `本插件所在目录` …），每组显示数量与路径提示；点标题可折叠，顶部可只看某一组，也可按名称或来源筛选。
- **运行状态提示**：每张卡片显示 DSH 当前是否真的加载了这个插件——`● 运行中`、`○ 已禁用`、`○ 未启用`（磁盘上有但当前 profile 没登记）、`✕ 加载失败`（附加载错误）。顶部和每个分组还有运行中数量统计。
- **已装版本兼容性告警**：与 DSH 插件页的“异常”标注对齐。按当前运行环境（DSH 版本、Node 版本、平台）评估每个已安装插件的 `engines.dsh` / DSH peer 依赖 / `engines.node` / `dsh.bundle.platforms`；不兼容的卡片显示红色“不兼容”徽标和详细原因，并明确提示“强制运行可能导致崩溃、功能异常或数据丢失”，如果它正在运行则标为“正在强制运行”。同时读取 DSH 插件管理器报告的 `problem` 状态（如 `bundle.error` 的 `incompatible-version`、`unsupported-platform` 等）显示为 `⚠ 异常`。顶部统计新增 `⚠ 异常` 与 `⚠ 不兼容` 两个可点击筛选按钮。
- **依赖健康检查（区分启动必需 / 按需加载）**：按 Node 的解析规则探测 `dependencies` / `optionalDependencies` 是否真的能解析、实际解析到的版本是否满足声明的范围。解析链依次是：插件真实目录逐级向上的 `node_modules` → `NODE_PATH` → **DSH Host 自带的模块目录**（Electron `resources/app.asar/dsh/node_modules` 等；Host 运行时确实会把 `undici`、`zod`、`ajv`、`yaml`、`@deepseek-ai/schemastery` 等提供给插件）。再静态扫描 Host 入口的可达代码，把未满足项分成四类：
  - **启动必需**：入口或它启动时静态 `import` / `require` 的本地模块直接引用的包。**缺失**（红色）表示解析链里找不到，入口启动时会加载失败；**版本不符**（琥珀色）表示能解析到但版本与声明范围不同，可能导致加载失败或运行异常，也可能仍能工作（存在兼容风险）。更新版本不会补上它们。
  - **按需加载**（琥珀色）：只在动态 `import()` 或函数内的 `require()` 里出现，例如 `dsh-ai4scholar` 只在提取 PDF 时才加载 `pdf-parse`、`@napi-rs/canvas`。启动不受影响，但用到对应功能时可能失败；插件已在运行也照样提示。
  - **未发现引用**（灰色说明）：声明了但 Host 入口可达代码里没有引用，通常已打包进产物或只在客户端使用，不影响启动。
  - **无法判断**（灰色说明）：入口找不到或分析不完整，如实说明而不是断言会加载失败。

  运行中的插件不会再被误报成“会因缺包无法加载”：启动必需项在已运行时，**缺失**降为灰色说明（能跑起来说明它并未真正阻塞，可能已打包或由运行时提供），**版本不符**保留琥珀色兼容风险提示；按需加载项仍以琥珀色提示。扫描是启发式的静态分析（不执行插件代码）：条件分支里的顶层 `require()`、计算出来的动态说明符不做精确判定。
- **一键补装依赖**：红字提示旁有"补装依赖（N）"按钮，确认后在**该插件自己的目录**里运行 `npm install --omit=dev --no-package-lock --legacy-peer-deps`，把依赖装进 `<插件目录>/node_modules`（无论插件被放在哪个共享目录，Node 都一定会先看这里）；peer 依赖视为宿主提供，不会去装。装完自动重新探测、重新加载该插件并报告结果。工具里对应 `plugin_updates` 的 `deps` 动作。
- **状态统计可点开**：工具栏的 `● 运行中` / `✕ 加载失败` / `○ 未运行` 变成按钮，点任意一个就只列出属于该状态的插件（同时显示完整名单），再点一次或点“显示全部”恢复。
- **可选版本与推荐**：检查某个插件后列出所有比已装版本新的版本，每行标明与当前 DSH / Node 的兼容性、是否预发布、是否废弃、是否带 DSH bundle；并给出一个推荐版本（不兼容、已废弃、源码包或非 bundle 的版本不会被推荐）。选好版本再更新，会在请求里指定该版本。
- **入口开关（侧边栏 + 插件页标签）**：页面工具栏里有两个勾选框——“在侧边栏显示入口”和“在插件页显示标签”。前者控制左侧边栏的“离线更新”图标，后者控制插件页顶部标签栏里的“离线更新”标签；取消勾选会立即移除对应入口，偏好写入数据目录的 `settings.json`（`sidebarEntry` / `tabEntry`），重启后仍生效。主面板入口始终保留，所以隐藏入口不会把页面弄丢：仍可从另一个入口或插件详情页的“打开离线更新”按钮进入。
- **插件详情页直达按钮**：在插件页点开“离线插件更新”的详情（配置）页，标题栏“卸载”旁边新增“打开离线更新”按钮，点击即在主区域打开本页面（依赖 DSH 的 `plugins.detail.actions` 槽位与可选 `layout` 服务；旧版 DSH 没有该槽位时自动省略按钮，其它入口不受影响）。
- **就地确认**：点某个插件的“更新”或“回滚”时，确认条直接出现在该插件卡片内，不需要滚回页面顶部；页面顶部的确认只用于“全部更新”。确认条在点击确认的瞬间就收起，不会和进度条并存。
- **实时进度**：更新过程中按钮内显示百分比进度填充，卡片内显示当前步骤（准备 / 下载 / 解压 / 校验 / 替换 / 完成）、正在处理的插件和步骤百分比，并随 Host 轮询刷新。
- **完成后自动刷新并重新加载**：更新或回滚结束后自动重新拉取插件列表；Host 通过 Plugin Manager 关→开该 bundle，让新代码立刻生效，卡片内会说明“已重新加载”或“需要重启 DSH”。
- **多份备份管理**：每个插件最多保留 3 份备份，卡片里可展开查看每份备份的版本、时间和来源，逐份“回滚到此版本”或“删除”，也能一次“删除全部备份”。备份时间按本地时间显示。
- **源码包保护**：GitHub 的源码 tarball 不含构建产物（`lib/`）。检查阶段就会探测仓库是否提交了入口文件，缺失时标记“只有源码”并禁用更新，避免把插件换成无法加载的版本。
- **Agent 工具 `plugin_updates`**：同一套操作也可以通过对话调用（`list` / `check` / `update` / `rollback` / `backup` / `reload` / `source` / `deps`）。
- **自动识别更新源**：优先读 `package.json` 的 `repository` / `homepage` 中的 GitHub 地址；没有时按 npm 包名查询 `registry.npmjs.org`。**安装来源**与**更新源**分开显示：安装来源取自 profile 清单记录（`npm` 版本范围 / `github:` / `git+` / `link:`），更新源才是真正去拉更新的地址（手动指定 > 安装记录 > package.json 推测）。
- **安全替换**：先把新版本解压到目标目录旁的临时目录，校验包名、版本、bundle 声明和入口文件，再把旧目录改名为隐藏备份、把新目录换入。失败会自动还原。
- **重启提示**：Plugin Manager 不可用、或该 bundle 声明必须重启时，会明确提示重启 DSH。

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

仓库既没有 release 也没有 tag 时，插件会去读默认分支 `package.json` 里的 `version` 参与比较；仍然读不到才显示“未知”，需要勾选强制更新。npm 源会先确认 registry 上确实存在当前已安装的这个版本号——同名但不含该版本，通常意味着只是撞名的另一个项目（例如 `dsh-startup-animation` 本地 2.1.0 来自 `KylinQ01/dsh-startup-animation`，而 npm 上同名包是另一个作者的 3.x 项目），这时会拒绝自动更新并提示手动指定源。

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

`roots` 会追加到默认扫描位置：profile 的 `node_modules`、`$DSH_HOME/profiles/<每个 profile>/node_modules`、`$DSH_HOME/profiles/node_modules`、`$DSH_HOME/node_modules`、本插件所在 `node_modules`。`dataDir` 默认：设置了 `DSH_PROFILE_DIR` 时为 `<DSH_PROFILE_DIR>/.dsh-offline-updater`，否则为 `<DSH_HOME>/offline-updater`。

数据目录里会保存 `sources.json`（手动指定的更新源）、`history.json`（可回滚的备份）和 `settings.json`（侧边栏入口与插件页标签开关）。

## Host 路由

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/offline-updater/state` | 插件列表、每份备份、数据目录、当前进度、界面设置 |
| GET | `/offline-updater/progress` | 当前更新/回滚的步骤进度（供页面轮询） |
| GET/POST | `/offline-updater/settings` | 读取或保存界面设置（`sidebarEntry`、`tabEntry`，均为布尔值） |
| POST | `/offline-updater/check` | 检查更新 |
| POST | `/offline-updater/update` | 下载并替换，随后重新加载该 bundle |
| POST | `/offline-updater/rollback` | 回滚到指定或最近的备份，并重新加载 |
| POST | `/offline-updater/reload` | 只重新加载一个已安装插件，不改文件 |
| GET/POST/DELETE | `/offline-updater/backup` | 列出 / 删除单个或全部备份 |
| POST | `/offline-updater/source` | 设置或清除手动更新源 |
| POST | `/offline-updater/deps` | 在该插件目录内补装缺失的运行时依赖（`{ name, confirm: true }`），随后重新加载 |

所有写操作都需要 `x-offline-updater: 1` 请求头，并校验同源 `Origin`。

## 安装

从 GitHub 装：

```
dsh plugin --profile <profile> add github:2034126171/dsh-offline-updater
```

或在 DSH 里用 Plugin Manager 安装本目录（`install_bundle`，目标为这个文件夹的绝对路径）。装好后刷新插件页即可看到“离线更新”标签；更新本插件自身的 Host 代码后需要重启 DSH。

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
  CHANGELOG.md
  locale/{en,zh}.json
  docs/DETAIL.md
  lib/index.js        Host 入口、HTTP 路由、plugin_updates 工具
  lib/updater.js      扫描、检查、下载替换、回滚、备份管理与重载
  lib/sources.js      更新源解析与 npm/GitHub 查询
  lib/deps.js         运行时依赖探测（按 Node 解析链找包、校验版本范围，并分组）
  lib/usage.js        Host 入口依赖使用分析（启动必需 / 按需加载 / 未发现引用）
  lib/tar.js          安全 tar/tar.gz 解包
  lib/fsutil.js       JSON 状态读写
  lib/versions.js     版本比较
  client/client.js    插件页“离线更新”标签
```
