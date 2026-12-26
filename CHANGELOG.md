# Changelog

## 1.8.0

补齐已安装版本的兼容性/异常告警，与 DSH 插件页的“异常”标注对齐。

### 新增

- **已装版本兼容性检查**：`list()` 与 `check()` 的每个插件结果新增 `compatibility: { compatible, reasons }`，用当前 DSH 版本、Node 版本、平台评估 `engines.dsh`（存在时优先）或 DSH peer 依赖、`engines.node`、`dsh.bundle.platforms`。此前只评估候选版本，不评估当前已安装版本。
- **读取 DSH `problem` 状态**：`readRuntimeStatus()` 保留 `bundle.error`（即使 bundle 未启用）及 `errorCode`；`runtimeOf()` 在存在错误时返回 `{ status: 'problem', label: '异常', diagnostic, code }`。此前未启用的错误 bundle 被 `!selected` 过滤掉，误显示为“未启用”。
- **错误格式化**：`describeError()` 支持 DSH 的 `incompatible-version`（把 `incompatible[]` 的包名、版本、DSH 版本、未满足的 `requirements` 格式化为原因）、`unsupported-platform` 和通用 `message`。
- **界面**：不兼容卡片显示红色“不兼容”徽标与红色提示框（列出全部不满足项；运行中则标为“正在强制运行”，提示崩溃、功能异常或数据丢失风险）；DSH 报告的异常显示 `⚠ 异常` 徽标及原因。顶部统计新增可点击的 `⚠ 异常 N` 与 `⚠ 不兼容 N` 筛选；`未运行` 统计排除异常项避免重复计数。`plugin_updates` 的 `list` / `check` 摘要追加“不兼容当前运行环境：…”。

### 实测

- 当前 DSH 0.3.0-rc.5 / Host Node 24.22.3 下，DSH 插件页标为“异常”的三个插件全部识别：`dsh-custom-mode@2.3.1`（`engines.dsh` 只接受 `<0.3.0-0`）、`@dingpenghui/dsh-supply-chain-switch@1.1.2`（`>=0.2.0-rc.1 <0.3.0-0`）、`dsh-whale-loli@0.9.18`（DSH peer 要求 `<0.3.0-0`）。另在 `web` 配置组发现 `@anionex/dsh-vision-toolkit@0.1.47` 也不兼容当前 DSH，共 4 个。
- `engines.node ^24.22.3` 的 `@linxin666/*`、`dsh-builtin-browser` 在真实 Host Node 24.22.3 下判定兼容（用较旧 Node 24.19.0 运行会误报，已确认 Host 实际版本来自 `desktop-runtime.json` 的 `nodeVersion: 24.22.3`）。
- 假 Host 测试：`readRuntimeStatus` 把三个错误 bundle 映射为 `problem/异常`，诊断字符串为 `dsh-custom-mode@2.3.1 与 DSH 0.3.0-rc.5 不兼容（engines.dsh 要求 …）。运行它可能导致崩溃或数据丢失。`；`plugin_updates list` 摘要带“不兼容当前运行环境：…”。

## 1.7.0

插件详情（配置）页增加“打开离线更新”直达按钮，并在页面里增加控制插件页顶部标签入口的勾选框。

### 新增

- **插件详情页按钮**：通过 `plugins.detail.actions` 槽位注册 `OpenUpdaterAction`，只在查看 `dsh-offline-updater` 的详情页时渲染（按 slot 传入的 `subject.kind` / `subject.pkg.name` / `subject.row.moduleName` 判断，其它插件不显示）。点击调用 `layout.selectPanel('dsh-offline-updater')`，在主区域打开同一页面。`layout` 为可选服务，经 `ctx.inject(['layout'], …)` 注册；旧版 DSH 缺少该服务或槽位时自动省略按钮，其它入口不受影响。
- **插件页标签开关**：工具栏新增勾选框“在插件页显示标签”，与“在侧边栏显示入口”并列。偏好 `tabEntry` 默认 `true`，写入 `settings.json`；取消勾选立即注销 `plugins.tab` 槽位，勾选立即重新注册，无需刷新页面。`sidebarEntry` 与 `tabEntry` 相互独立，写设置时保留另一个的值，非布尔输入被忽略。
- 主面板（`main` 槽位）始终注册，隐藏侧边栏或顶部标签都不会让页面失去所有入口：仍可从另一个入口或插件详情页的“打开离线更新”按钮进入。
- `/offline-updater/settings` 的 GET/POST 与 `readSettings` / `writeSettings` 支持 `tabEntry`；`/offline-updater/state` 的 `settings` 同步返回。

### 验证

- Host 设置读写测试：默认 `{ sidebarEntry: true, tabEntry: true }`；写 `tabEntry: false` 只改这一项；再写 `sidebarEntry: false` 保留 `tabEntry`；非布尔 `tabEntry: 'yes'` 被忽略；写回 `true` 正常。
- 客户端桩测试：默认设置下注册 `main`、`sidebar.panellist`、`plugins.tab` 与 `plugins.detail.actions`；详情页动作只对 `dsh-offline-updater` 的 bundle/row 渲染，点击后 `layout.selectPanel('dsh-offline-updater')` 被调用；`sidebarEntry=false` / `tabEntry=false` 时不注册对应入口但保留主面板和详情页按钮；没有 `ctx.inject` 的旧环境不报错。
- 真实页面（刷新客户端后）：插件详情页出现“打开离线更新”按钮并成功打开主面板；工具栏出现“在插件页显示标签”复选框，取消勾选后插件页顶部标签立即消失、侧边栏入口仍在，重新勾选后标签恢复。

## 1.6.1

修复依赖探测漏掉 DSH Host 自带模块、把宿主已提供的包误报为“缺少”的问题，并把“缺失”和“版本不符”的措辞分开。

### 修复

- **解析链补上 Host 自带模块**（`lib/deps.js`）：此前只查插件真实目录逐级向上的 `node_modules` 和 `NODE_PATH`，没有算 DSH Host 在运行时提供给插件的包（Electron `resources/app.asar/dsh/node_modules` 里的 `undici`、`zod`、`ajv`、`yaml`、`js-yaml`、`commander`、`semver`、`@deepseek-ai/schemastery` 等）。新增 `hostModuleRoots()`：由 `process.resourcesPath` / `process.execPath` 推导 `app.asar`、`app.asar.unpacked`、`app` 下的 `dsh/node_modules`，再用 `import.meta.resolve` 对 `@deepseek-ai/schemastery` / `undici` 反查兜底；`DSH_HOST_NODE_MODULES` 可用于测试或非 Electron 安装。Host 目录排在插件自身解析链和 `NODE_PATH` 之后。
- **实测效果**：`dsh-image-gen 0.13.0` 不再报“缺少 undici”，而是如实报**版本不符**：声明 `undici: 8.13.1`（精确版本），DSH 自带 `undici 8.12.4`，实际解析到 8.12.4。它仍能运行，说明 8.12.4 对当前用到的 API 足够兼容，但确实比声明的版本旧一个补丁，存在依赖宿主版本的兼容风险。`dsh-ego-browser`、`dsh-prompt-enhance`、`dsh-vision-router` 缺失的 `@deepseek-ai/schemastery` 由 Host 3.20.1 满足；`dsh-vision-router` 的 `zod ^4.6.6` 由 Host 4.6.6 满足；`dshmarket` 的 `js-yaml ^4.3.2` 由 Host 4.3.3 满足；`dsh-skin-market` 的 `ajv ^8.17.1`、`yaml ^2.8.1` 由 Host 8.20.0 / 2.9.1 满足。

### 界面

- 未运行插件：启动必需的**缺失**用红字“启动必需依赖缺失…缺失会导致加载失败”；启动必需的**版本不符**用琥珀色“启动必需依赖版本不符…可能导致加载失败或运行异常”；按需加载用琥珀色“按需加载依赖不完整…启动不受影响；用到对应功能时可能失败”。
- 已运行插件：启动必需的**缺失**降为灰色说明；启动必需的**版本不符**保留琥珀色“已运行，但入口静态引用的依赖版本与声明不符…当前可能仍可工作，但存在兼容风险”；按需加载仍为琥珀色。
- 版本不符的显示从“装的是 x”改为“解析到 x”，因为实际来源可能是 Host 自带模块而不是插件目录里的安装。`describeDependencies` 同步。

## 1.6.0

依赖告警按“Host 入口如何使用这个包”分类，不再把懒加载或已打包的声明依赖一律说成“会无法加载”。

### 新增

- **`lib/usage.js`**：对未解析的声明依赖做静态使用分析。从 `package.json` 的 Host 入口（`exports["."]` 条件、`main`、`index.js`）出发遍历本地模块图，轻量词法分析会跳过注释、字符串、模板字符串和正则字面量；只读文件、不执行插件代码。结果分四类：
  - `startup`：从入口沿静态导入/顶层 `require()` 可达，入口求值即需要；缺失或版本不符会阻塞加载。
  - `lazy`：只在动态 `import()`（顶层 `await import()` 除外）、块/函数内的 `require()`、箭头函数表达式体的 `require()` 中出现；启动不受影响，用到对应功能时才失败。仅经动态边到达的本地模块，其内部静态引用同样算 `lazy`；同一文件既静态又动态到达时按 `startup` 算。
  - `unused`：可达 Host 代码中未发现引用，可能已打包进产物或仅在客户端使用；只是说明，不断言阻塞启动。
  - `unknown`：入口找不到或分析不完整（文件读不了、超过 6 MB、超过 600 个文件），`analysis.note` 给出原因。
- **探测结果扩展**（`lib/deps.js`）：`missing[]` / `mismatch[]` 每项带 `usage`，新增 `analysis: { entry, files, complete, note }` 与 `groups`（按四类分组）。只对未解析项运行分析，健康插件开销不变。`describeDependencies` 输出分类摘要，例如“启动必需：缺少 1 个（…）；按需加载：缺少 2 个（@napi-rs/canvas、pdf-parse）”。

### 界面与工具

- 卡片按类着色：未运行插件的 `startup` 用红字“启动必需依赖不完整…会导致加载失败”；`lazy` 用琥珀色“按需加载依赖未解析…启动不受影响；用到对应功能时会失败”；`unused`/`unknown` 用灰色说明。
- **已运行插件不再整段隐藏**：`startup` 项降为灰色说明（能跑起来说明并未真正阻塞，可能已打包进产物），`lazy` 项仍以琥珀色提示；任何未解析项都保留“补装依赖（N）”按钮。`plugin_updates` 的 `list`/`check` 摘要同样按类输出，不再只对未运行插件显示。
- 实测 `dsh-ai4scholar 0.8.9`：入口 `lib/index.js` 可达 46 个文件，`@napi-rs/canvas`、`pdf-parse` 判为“按需加载”（只在 `lib/pdf.js` 的 `await import()` 中加载）。`dsh-vision-router 3.6.2` 同时出现三类：启动必需（`@deepseek-ai/schemastery`、`zod`）、按需加载（`puppeteer-core`、`undici`）、未发现引用（`@visioncortex/vtracer`、`semver`）。
- 文档：README、`docs/DETAIL.md`、工具描述同步更新。

## 1.5.1

修复备份归属判断的前缀误匹配：`dsh-plugin` 会错误地显示并操作 `dsh-plugin-wallpaper-engine` 的备份。

### 修复

- **备份归属**：备份目录名是 `.offline-updater-backup-<safeName>-<ISO时间戳>`，此前只用 `startsWith(前缀)` 判断归属。`dsh-plugin` 的前缀 `.offline-updater-backup-dsh-plugin-` 恰好也是 `dsh-plugin-wallpaper-engine` 备份目录名的开头，于是 `dsh-plugin`（真实目录 `profiles\node_modules\dsh-plugin-hub`）显示“保留 1 份备份”，而共享目录里根本没有它的备份。现在要求前缀之后的剩余部分必须严格匹配时间戳格式 `YYYY-MM-DDTHH-MM-SS-mmmZ`（`isBackupOf`），并在备份列表、自动清理（`pruneBackups`）、删除备份三处统一使用。
- **连带风险**：同一误判还会让 `dsh-plugin` 的“回滚”把 `dsh-plugin-wallpaper-engine` 的备份换进 `dsh-plugin-hub`，或让“删除全部备份”删掉别的插件的备份。已一并修复并加测试：`dsh-plugin` 现在显示 0 份备份，对它回滚/删备份会被拒绝且不触碰任何目录；`dsh-plugin-wallpaper-engine` 仍正确显示并管理自己的 1 份备份（1.4.2 → 1.5.4）。

## 1.5.0

排查"在共享目录里的插件怎么都不运行"后新增：**依赖健康检查 + 一键补装依赖**。

### 新增

- **运行时依赖探测**（`lib/deps.js`）：按 Node 的解析规则从插件真实目录逐级向上查 `node_modules`（最后看 `NODE_PATH`），对 `dependencies` / `optionalDependencies` 逐项判断"能否解析到"以及"已装版本是否满足声明的范围"；`file:` / `link:` / `workspace:` / Git URL / dist-tag 只查存在性。纯读文件，不 import 插件、不执行插件代码。
- **状态接口与列表**：`/offline-updater/state` 每个插件新增 `dependencies: { checked, ok, missing[], mismatch[], optionalMissing[], peersMissing[] }`；`plugin_updates list` / `check` 摘要同样会带上缺失说明。
- **卡片告警**：对**没有在运行**的插件，依赖缺失或版本不符时用红字列出具体缺哪些包、哪些版本不对，并说明"插件会因找不到这些包而无法加载；更新版本不会补上它们"。已处于运行中的插件不告警。
- **一键补装**：红字旁的"补装依赖（N）"按钮 → 卡片内确认 → Host 在该插件自己的目录里运行 `npm install --omit=dev --no-audit --no-fund --no-package-lock --legacy-peer-deps`，装进 `<插件目录>/node_modules`；随后重新探测、尝试就地重载并回报结果。pnpm 管理的插件禁用此按钮。
- **新路由** `POST /offline-updater/deps`（`{ name, confirm: true }`）；**工具** `plugin_updates` 新增 `deps` 动作（同样需要 `confirm`）。

### 说明

- 之前为什么共享目录里的 dsh-im / wallpaper-engine 跑不起来：它们是 `link:` 进 profile 的，真实路径在 `profiles\node_modules\...`，Node 从真实路径向上找依赖时不会经过 `profiles\desktop\node_modules`；而它们的普通 `dependencies`（dsh-im 10 个、wallpaper-engine 10 个含 8 个同仓子包）从未被安装。更新源码解决不了缺依赖。现在用本插件的"补装依赖"即可，或手动 `npm install --prefix <插件目录>`。

## 1.4.0

修复"所有插件都显示来自 github"的误导：把**安装来源**和**更新源**分开，安装来源以 DSH profile 清单记录为准。

### 修复

- **来源误判**：此前更新源靠 `package.json` 的 `repository` / `homepage` 推测，而绝大多数 npm 包都会把仓库指向 GitHub，导致用 `dsh plugin add` 从 npm 安装的插件（如 `dsh-context`、`billion-context`、`dsh-whale-widget`）被显示成 `github:...`。现在先读取各 profile 的 `package.json` 依赖记录：版本范围 / tag 判为 npm，`github:` / `git+` 判为 Git，`link:` / `file:` 判为本地链接；只有没有记录时才回退到 package.json 推测，并明确标注"按 package.json 推测"。
- **传递依赖**：随某个 meta bundle 安装的子插件（如 `@linxin666/dsh-agents` 随 `@linxin666/dsh-web-all`）也能识别出来源，并标明"随 xxx 安装"。

### 新增

- **安装来源徽标**：卡片上新增 `来自 npm` / `来自 Git` / `本地链接` 等徽标，并有一行"安装来源：…，登记在 desktop 配置，记录：^0.84.1"。
- **更新源标注**：`更新源 npm:dsh-context（按安装记录）`，或 `手动指定` / `按 package.json 推测`，与安装来源分开展示，不再混为一谈。
- **Host 侧 `origin` 与 `sourceBasis`**：`/offline-updater/state` 每个插件新增 `origin`（`kind` / `spec` / `profile` / `transitive` / `parent`）与 `sourceBasis`（`override` / `recorded` / `inferred`）；`plugin_updates list` 也会输出安装来源。
- 更新源优先级：手动指定 > 安装记录（npm 版本范围或 GitHub spec）> package.json 推测。

## 1.3.0

工具栏的运行状态统计可点开列出名单；检查插件后可挑选具体版本并给出推荐。

### 新增

- **运行状态统计可点选**：`● 运行中 N` / `✕ 加载失败 N` / `○ 未运行 N` 变成可点击按钮，点一个就只显示属于该状态的插件，同时在顶部显示该状态的完整插件名单和数量；再点一次或点“显示全部”恢复。
- **可选版本列表**：检查某个插件后列出所有比已安装版本新的版本（npm 读 registry 的全部版本，GitHub 读 release / tag），每行显示发布时间、当前发布的 dist-tag、是否预发布、是否被废弃、是否声明 `dsh.bundle`、是否与当前环境兼容，以及不能选的原因。
- **推荐版本**：为每个插件在候选版本里挑出一个推荐版本并高亮——优先级为不废弃、兼容当前环境、确实是 DSH bundle、稳定版优先于预发布、同类取最新；不兼容、已废弃、源码包（缺构建产物）或非 bundle 的版本不会被推荐。
- **按环境判断兼容性**：以运行中的 DSH 版本、Node 版本和宿主平台为准，按 `engines.dsh`（否则 DSH peer 依赖）、`engines.node`、`dsh.bundle.platforms` 判断每个候选版本，内置一个不依赖外部包的 semver 范围求值器（`lib/semver-range.js`）。
- **选中版本再更新**：卡片里是单选按钮，默认选中推荐版本，确认文案会写明要升到哪个版本以及是否推荐；更新请求携带 `version`，Host 按所选版本下载校验。选中的版本若不兼容/废弃/源码包则禁用更新按钮并提示原因；直接调接口或工具传了不兼容版本也会被拒绝（除非显式 `allowIncompatible`）。
- **Agent 工具**：`plugin_updates` 的 `check` 结果新增 `versions` 与 `recommended`，`update` 新增 `version` 与 `allowIncompatible` 参数，`check` 摘要会列出可选版本。

## 1.2.0

每张插件卡片显示 DSH 当前是否启用了它、它是否在运行。

### 新增

- **运行状态徽标**：卡片标题行显示 `● 运行中` / `○ 已禁用` / `○ 未启用` / `✕ 加载失败`（加载失败时附带 Loader 的诊断信息）。
- **顶部与分组统计**：工具栏显示 `● 运行中 N` / `✕ 加载失败 N` / `○ 未运行 N`，分组标题显示该组运行中的数量。
- **未运行原因说明**：未登记的插件提示"当前 profile 没有启用它，DSH 并未加载"，已禁用的提示"当前配置里禁用了它"。
- **Host 侧 `runtime` 字段**：`/offline-updater/state` 每个插件新增 `runtime`（`status` / `label` / `enabled` / `phase` / `diagnostic`），取自 DSH Plugin Manager 的实时 Loader 状态。

### 说明

- 状态来自 `listPlugins()` 与 `listBundles()` 的实时结果，不是从安装路径猜的；只有真的被当前 profile 选中（bundle）或作为 Loader 行加载的插件才算运行中。

## 1.1.0

插件列表按安装位置分组，解决扫描范围扩大后"一长串分不清谁归谁"的问题。

### 新增

- **按安装位置分组**：列表拆成"desktop 配置 / web 配置 / 所有配置共享 / 本插件所在目录"等分组，每组有标题、插件数量和路径提示，一眼看出插件属于哪个 profile。
- **分组可折叠**：点分组标题即可收起或展开，默认全部展开；收起后标题仍显示该组数量。
- **分组筛选条**：顶部一排按钮可只看某一组（再点一次回到全部），另有"按名称 / 来源筛选"输入框，实时匹配插件名、描述和更新源。
- **搜索自动展开**：用输入框筛选时，即使某个分组此前被收起，也会临时展开以显示命中结果。
- **Host 侧 `groups` 字段**：`/offline-updater/state` 除 `plugins` 外新增 `groups`（含 `id` / `label` / `kind` / `count` / `plugins`），每个插件也带 `group` 信息，Agent 工具与页面看到的分组一致。
- 分组顺序固定为：具名 profile → 所有配置共享 → DSH 主目录 → 本插件所在目录 → 自定义 root。

### 修复

- 分组信息由扫描根目录推导，链接安装（`linked`）仍归到它被发现的那一组，不会因为真实路径在别处而错位。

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
