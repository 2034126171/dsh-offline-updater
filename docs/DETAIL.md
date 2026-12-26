# 离线插件更新

DSH 自带 Plugin Manager 的更新路径只覆盖“登记在 registry / Git 源”的插件。从 GitHub 或 npm 下载压缩包、再手工放进 `node_modules` 的离线副本，没有版本元数据可追踪，更新只能靠手动替换。

本插件补上这一段：扫描本地插件目录，按包名和仓库信息查上游版本，下载后校验并替换，同时保留可回滚的备份。

## 使用位置

安装后刷新“插件”页，顶部标签栏会多出 **离线更新**。页面会列出：

- 插件名与当前版本
- 实际安装路径（本地链接会显示 `链接 -> 实际目录`）
- 当前使用的更新源
- 最近一次更新后可回滚的版本

插件按**安装位置分组**显示，组标题写明它属于哪个 profile 以及对应的 `node_modules` 路径，例如：

| 分组 | 含义 |
| --- | --- |
| `desktop 配置` | `profiles/desktop/node_modules`，只在这个 profile 生效 |
| `web 配置` / `headless 配置` | 其它具名 profile |
| `所有配置共享` | `profiles/node_modules`，被多个 profile 共享的提升目录 |
| `DSH 主目录` | `$DSH_HOME/node_modules` |
| `本插件所在目录` | 本插件自己的 `node_modules` |
| 自定义路径 | `config.roots` 里手写的目录 |

点分组标题可折叠/展开；顶部一排按钮可只看某一组（再点一次回到全部），右侧输入框按插件名、描述或更新源实时筛选，筛选时被收起的分组会临时展开以显示命中项。

每张卡片标题行有一个运行状态徽标，来自 DSH Plugin Manager 的实时 Loader 状态：

| 徽标 | 含义 |
| --- | --- |
| `● 运行中` | 当前 profile 已选中并加载，Loader 状态为 active |
| `○ 已禁用` | profile 里登记了，但被显式禁用 |
| `○ 未启用` | 磁盘上有这个插件，但当前 profile 没有登记，DSH 没有加载它 |
| `✕ 加载失败` | 已启用但 Loader 报错，卡片会附上错误信息 |

工具栏显示全局的 `运行中 / 加载失败 / 未运行` 计数，分组标题显示该组运行中的数量。这三个统计是按钮：点任意一个只显示属于该状态的插件，并在上方列出该状态的完整插件名单；再点一次或点“显示全部”恢复。

### 安装来源与更新源

插件卡片上同时显示两件事，不再混为一谈：

| 概念 | 含义 | 数据来源 |
| --- | --- | --- |
| **安装来源**（`来自 npm` / `来自 Git` / `本地链接`） | DSH 当初是怎么把它装进来的 | 各 profile 的 `package.json` 里 `dependencies` 记录：版本范围/tag → npm，`github:` / `git+` → Git，`link:` / `file:` → 本地链接 |
| **更新源**（`更新源 npm:xxx` / `github:o/r`） | 点更新时实际去哪里下载 | 手动指定 > 安装记录 > package.json 的 `repository` / `homepage` 推测（会标注“按 package.json 推测”） |

为什么不能只看 `package.json`：绝大多数 npm 包都在 `repository` 里写着 GitHub 仓库地址，但用户是用 `dsh plugin add dsh-context` 从 npm 安装的——安装渠道是 npm，不是 Git。插件现在会读取 profile 清单里的依赖记录来判断安装来源，只有记录里找不到时才回退到推测。随 meta bundle 一起装进来的子插件会显示“随 xxx 安装”。

检查某个插件后，卡片里会出现**可选版本**列表：

- 列出所有比已安装版本新的版本（npm 来自 registry，GitHub 来自 release / tag），默认选中推荐版本。
- 每行标明：是否推荐（★）、是否预发布、是否已废弃、是否声明 DSH bundle、与当前 DSH / Node / 平台的兼容性，以及发布时间。
- 推荐规则：不废弃、与当前环境兼容、确实是 DSH bundle、稳定版优先于预发布、同类取最新。不兼容、已废弃、只有源码或不是 bundle 的版本不会被推荐。
- 选中的版本若不可用，更新按钮会禁用；可选的版本会随更新请求一起发给 Host，由 Host 下载校验并替换。

每个插件可执行：

1. **检查**：查询上游最新版本，显示“有新版本 / 已最新 / 未知 / 检查失败”。若上游仓库没有提交入口文件（构建产物），会标记“只有源码”并禁用更新。
2. **更新**：确认条出现在这张卡片里（不需要滚回页面顶部），确认后下载并替换。目标目录会被改名为隐藏备份，新内容换入；失败自动还原。成功后 Host 会让该 bundle 立即重新加载。
3. **重新加载**：只重新导入插件，不改动文件；替换后若没能自动生效，可手动点一次。
4. **设置源**：覆盖自动识别结果。
5. **备份管理**：展开后列出每一份备份的版本、时间与来源，可逐份回滚、逐份删除，或删除全部。

“全部更新”会按列表顺序逐个处理，某个失败不会中断其它插件；它的确认条出现在页面顶部。

更新或回滚进行中，按钮内会显示百分比填充，卡片内显示当前步骤（准备 / 下载 / 解压 / 校验 / 替换 / 完成）与进度条。结束后页面会自动重新拉取插件列表，并在卡片内保留该插件的结果。

工具栏有两个入口勾选框：“在侧边栏显示入口”控制左侧边栏的“离线更新”图标；“在插件页显示标签”控制插件页顶部标签栏里的“离线更新”标签（`plugins.tab` 槽位）。取消勾选会立即注销对应槽位，偏好保存到数据目录的 `settings.json` 的 `sidebarEntry` / `tabEntry`，重启后保持；默认都为开启。主面板（`main` 槽位）始终保留，因此隐藏入口后仍可从另一个入口或插件详情页按钮进入，不会把当前页面弄丢。

插件详情（配置）页的标题栏有“卸载”等操作，旁边通过 `plugins.detail.actions` 槽位显示本插件的“打开离线更新”按钮：只在当前查看的是 `dsh-offline-updater` 时渲染，点击调用 `layout.selectPanel('dsh-offline-updater')` 在主区域打开同一页面。`layout` 是可选服务，旧版 DSH 缺少该服务或槽位时按钮自动省略。

## 备份与恢复

- 每次更新把旧目录改名为 `.offline-updater-backup-<包名>-<时间戳>`，与插件目录同级，最多保留 3 份。归属判断要求前缀之后的剩余部分严格等于 `YYYY-MM-DDTHH-MM-SS-mmmZ` 时间戳，因此 `dsh-plugin` 不会把 `dsh-plugin-wallpaper-engine` 的备份认成自己的。
- 备份的版本号优先取更新记录，其次读该备份自己的 `package.json`；因此即使更新记录被清理，仍能识别旧备份。
- 回滚会先删掉当前目录，再把备份换回原位，并按同样的方式重新加载插件。
- 删除备份只允许删除该插件目录下、名字以 `.offline-updater-backup-` 开头的目录；指向其它路径的请求会被拒绝。
- 备份目录已消失时，`history.json` 里对应的记录会在下次读取列表时自动清掉。

## 运行时依赖健康检查与补装

离线安装或 `link:` 到共享目录的插件，代码在磁盘上、也在 profile 里启用了，却可能一启动就不运行：入口文件 `import` 的普通 `dependencies` 一个都没装。Node 从包的**真实路径**逐级向上找 `node_modules`，共享目录的真实路径与某个 profile 的 `node_modules` 不在同一条解析链上，所以这不是“放错目录”而是“缺依赖”——换多少版源码都补不上。

- **探测**（`lib/deps.js`）：对 `dependencies` 与 `optionalDependencies` 逐项按 Node 的解析顺序查找包并读取其 `package.json`：插件目录 → 各祖先目录的 `node_modules` → `NODE_PATH` → **DSH Host 自带模块目录**。Host 目录由 `process.resourcesPath` / `process.execPath` 推导（`resources/app.asar/dsh/node_modules`、`resources/app.asar.unpacked/dsh/node_modules`、`resources/app/dsh/node_modules` 等），再用 `import.meta.resolve` 对 Host 必带的 `@deepseek-ai/schemastery` / `undici` 反查兜底；测试可用 `DSH_HOST_NODE_MODULES` 覆盖。插件运行时确实会解析到这些 Host 自带包（`undici`、`zod`、`ajv`、`yaml`、`js-yaml`、`commander`、`semver`、`@deepseek-ai/schemastery`），所以不能只看插件祖先目录就判“缺少”。对 semver 范围校验**实际解析到**的版本，`file:` / `link:` / `workspace:` / Git URL / dist-tag 只校验存在性。只读文件，不 import 插件、不执行插件代码。
- **使用分析**（`lib/usage.js`）：只对未解析的声明项（`missing` + `mismatch`）做分析，避免给健康插件增加开销。从 `package.json` 的 Host 入口（`exports["."]` 的 `node`/`import`/`default`/`require` 条件，其次 `main`，最后 `index.js`）出发，广度优先遍历本地相对导入（`import`/`export … from`/`require`/动态 `import()`），用轻量词法分析跳过注释、字符串、模板字符串和正则字面量，再按包名归到声明项上：
  - `startup`：从入口沿**静态**边可达的代码静态引用了该包（或入口/可达模块顶层的 `require()`）。入口求值时就会去加载：**缺失**会阻塞加载；**版本不符**可能导致加载失败或运行异常，也可能仍可工作（兼容风险），不能一概说“会失败”。
  - `lazy`：只在动态 `import()`（顶层 `await import()` 除外）、函数/块内的 `require()`、或箭头函数表达式体的 `require()` 里出现；静态导入的本地模块若只被动态边到达，它里面的静态引用也算 `lazy`。启动不需要，用到该功能时才加载。
  - `unused`：可达的 Host 入口代码里没有发现对它的引用。通常已打进构建产物、仅用于客户端 bundle 或仅在运行时按字符串拼接加载，因此只是说明，不断言阻塞启动。
  - `unknown`：找不到入口文件、入口或某文件读不了/超过 6 MB/文件数超过 600 导致分析不完整，无法判断；`analysis.note` 说明原因。

  同一文件既被静态又被动态到达时按 `startup` 算。分析是启发式的静态判断：不精确解析条件分支里的顶层 `require()`，不解析计算出来的动态说明符，也不执行插件代码。
- **展示**：`/offline-updater/state` 每个插件的 `dependencies` 字段为 `{ checked, ok, missing[], mismatch[], optionalMissing[], peersMissing[], analysis, groups }`；`missing[]` / `mismatch[]` 的每一项带 `usage`（`startup`/`lazy`/`unused`/`unknown`），`groups` 按四类分组，`analysis` 为 `{ entry, files, complete, note }`。卡片把“缺失”和“版本不符”分开措辞：未运行时 `startup` 缺失为红字（会阻塞加载）、`startup` 版本不符为琥珀色（可能失败或兼容风险）、`lazy` 琥珀色（功能可能失败）、`unused`/`unknown` 灰色说明；已运行时 `startup` 缺失降为灰色说明（能跑起来说明并未真正阻塞，可能已打包或由运行时提供）、`startup` 版本不符保留琥珀色兼容风险提示、`lazy` 保留琥珀色提示。任何有未满足项的插件都保留“补装依赖（N）”按钮，不再因为插件已运行就整段隐藏。`check` 结果同样带上该字段。
- **补装**：`POST /offline-updater/deps` 或工具 `plugin_updates` 的 `deps` 动作（都需 `confirm: true`）。Host 在该插件真实目录内运行 `npm install --omit=dev --no-audit --no-fund --no-package-lock --legacy-peer-deps`，装进 `<插件目录>/node_modules`；peer 依赖视为宿主提供，不自动安装，也不会在私有的 `@deepseek-ai/*` peer 上失败。随后重新探测、尝试就地重载并返回结果；仍有缺失时如实返回 `ok: false` 及剩余项。
- **限制**：属于 pnpm 存储（路径含 `.pnpm`）的插件拒绝在目录内补装，请用包管理器；安装脚本按 npm 默认行为会运行，装的是该插件自己声明的依赖。使用分析是启发式的，不是完整的 JS/TS 解析器；`unused` 只表示“在 Host 入口可达代码中未发现引用”，不代表证明永远用不到。

## 已安装版本的兼容性与 DSH“异常”状态

DSH 插件页会给部分已安装插件打上红色“异常”标签，并在详情页说明原因（例如“与 DSH 0.3.0-rc.5 不兼容……运行它可能导致崩溃或数据丢失”）。本插件此前只看 Loader 是否加载，这类被 Host 在准入阶段拒绝、从未进入 Loader 的插件会被误显示为普通“未启用”。1.8.0 起补齐：

- **`compatibility` 字段**：`list()` 与 `check()` 的每个插件结果都带 `{ compatible: true | false | null, reasons: string[] }`，由 `lib/compat.js` 的 `evaluateCompatibility(manifest, runtime)` 按当前运行环境计算：`engines.dsh`（存在时优先）或 `@deepseek-ai/dsh*` peer 依赖、`engines.node`、`dsh.bundle.platforms`。`runtime` 由 `runtimeFactsAsync()` 读取当前 DSH 版本（`pluginManager.listBundles()` 中 `@deepseek-ai/dsh-base` 或首个 official bundle 的 `version`）、当前 Node 版本与平台。`compatible: null` 表示清单没有可检查的约束。
- **DSH `problem` 状态**：`readRuntimeStatus()` 现在保留 `bundle.error`（即使该 bundle 未启用）以及错误码 `errorCode`，`runtimeOf()` 在存在 `error` 时返回 `{ status: 'problem', label: '异常', enabled, diagnostic, code }`，不再被 `!selected` 过滤掉。`describeError()` 把 `incompatible-version` 的 `incompatible[]`（`name`、`version`、`runtimeVersion`、`requirements`）格式化为可读原因，并支持 `unsupported-platform` 与通用 `message`。
- **界面**：卡片标题行在运行徽标旁显示红色“不兼容”徽标；卡片内红色提示框列出当前版本不满足的全部原因，并按是否在运行给出“强制运行可能崩溃/异常/数据丢失”的警告；运行徽标显示 `⚠ 异常`。顶部统计按钮新增 `⚠ 异常 N`（`runtime.status === 'problem'`）与 `⚠ 不兼容 N`（`compatibility.compatible === false`），都可点击筛选并列出完整插件名单；`未运行` 统计排除 `problem`，避免重复计数。
- **工具**：`plugin_updates` 的 `list` / `check` 摘要对不兼容插件追加“不兼容当前运行环境：…”，结果对象带 `compatibility` 字段。
- **实测（DSH 0.3.0-rc.5 / Node 24.22.3）**：DSH 插件页标为“异常”的三个插件全部被识别——`dsh-custom-mode@2.3.1`（`engines.dsh` 只接受 `<0.3.0-0`）、`@dingpenghui/dsh-supply-chain-switch@1.1.2`（`engines.dsh >=0.2.0-rc.1 <0.3.0-0`）、`dsh-whale-loli@0.9.18`（两个 DSH peer 依赖要求 `<0.3.0-0`）；另在 `web` 配置组发现 `@anionex/dsh-vision-toolkit@0.1.47` 同样与 0.3.0-rc.5 不兼容（DSH 当前 profile 的插件页未显示它）。共 4 个不兼容。依赖 `engines.node ^24.22.3` 的 `@linxin666/*` 与 `dsh-builtin-browser` 在真实 Host Node 24.22.3 下判定为兼容，不会误报。

## 源码包保护

GitHub 的源码 tarball 只有源码，没有 `lib/` 之类的构建产物。把这种包换到一个已构建的插件上，会让 `main` / `exports` 指向不存在的文件，插件下次加载就会失败。

插件因此在两个位置防护：

1. 检查阶段：探测该 ref 上是否存在已安装包声明的入口文件，缺失时标记“只有源码”并禁用更新。
2. 替换阶段：解压后再次确认入口文件存在，缺失就中止替换，旧目录原样保留、不产生备份。

## Agent 工具

工具名 `plugin_updates`，动作：

- `list`：读取插件清单与更新源，并附带运行状态与按使用方式分类的依赖未解析提示（`dependencies.groups` / `missing[].usage`）。
- `check` + `names`：检查指定插件；不带 `names` 检查全部。
- `update` + `names` / `all` + `confirm: true`：执行替换。
- `rollback` + `name` + `confirm: true`：回滚。
- `source` + `name` + `source`：设置更新源，空字符串恢复自动。
- `deps` + `name` + `confirm: true`：在该插件目录内补装缺失或版本不符的运行时依赖，随后重新探测并尝试重载。

更新类动作必须显式传 `confirm: true`，避免误替换。

## 安全策略

- 压缩包必须在包根目录包含 `package.json`，且 `name` 与已安装插件一致。
- 必须带 `dsh` 字段或 `cordis.patch.yml`，否则视为非 DSH 插件并拒绝。
- 解包时拒绝绝对路径和 `..` 穿越；解压后大小上限 256 MB，下载上限 80 MB。
- 不修改 profile 的 `package.json` 或 `pnpm-lock.yaml`，只替换插件目录。若插件依赖发生变化，用卡片上的“补装依赖”或 `plugin_updates` 的 `deps` 动作补装，或之后用 DSH 的插件管理重新安装一次。注意更新会整体替换目录：原先装在插件目录内的 `node_modules` 会随旧目录进入备份，更新后需重新补装（探测会立刻重新提示缺失）。
- 备份目录位于目标目录同级，命名为 `.offline-updater-backup-<包名>-<时间>`，最多保留 3 份；扫描插件时会忽略这些点目录。
- 由 pnpm 管理（路径含 `.pnpm`）或位于 `app.asar` 的插件不会被替换。

## 已知限制

- 更新后会自动让 Plugin Manager 关→开该 bundle 以重新加载；若该 bundle 声明必须重启、或当前环境没有 Plugin Manager，页面会明确提示需要重启 DSH。
- 压缩包内若包含符号链接，会被跳过。
- 直接 tarball 源没有版本号，只能“强制更新”。
- 仓库既没有 release 也没有 tag 时，会读默认分支 `package.json` 的 `version`；仍读不到才需要强制更新。
- GitHub 源码包没有构建产物，会被识别为“只有源码”并拒绝替换；这类插件请改用 npm 源或带构建产物的 tarball。
- npm 源只接受“registry 上存在与本地相同版本号”的包，避免把撞名的另一个项目装进来。
- GitHub 未认证 API 限速 60 次/小时；可配置 token。
- 只能识别 profile 的 `node_modules`、每个 profile 自己的 `node_modules`、`$DSH_HOME/profiles/node_modules`、`$DSH_HOME/node_modules`、本插件所在 `node_modules` 及 `roots` 配置中列出的目录。
- 侧边栏入口与插件页标签的开关状态由页面写入 Host 的 `settings.json`；若写入失败，开关只对当前页面有效。
- “重新加载”走 Plugin Manager：先按 bundle 名切换，bundle 不适用时回退到该插件的 Loader entry id。DSH 未加载的包无法重载，会直接说明。
