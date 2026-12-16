# Changelog

All notable changes to this project are documented in this file.

## [2.2.15] - 2026-12-16

正式打包版本：API Key 落盘加密（DPAPI）+ 发布页改真机截图，并包含此前草稿中的地区识别、公告板、双源镜像、API Key 引导、更新节流、两档删除。

### Added

- **API Key 落盘加密（DPAPI）**：角色 `config.yaml` 的 `apiKey` 落盘前用 Windows DPAPI 加密（`dpapi:`+base64），载入内存解密供引擎使用；配置文件被拷走也解不开。旧明文 / `${ENV}` 值向前兼容，加密失败回退明文不阻断保存。回归测试保证磁盘无明文 Key。
- **发布页真机截图**：hero 主图改真机聊天截图（如实标注「真机截图」），源图版本化入库 `docs/preview-src/`，构建自动拷出并随发布上传。

### Changed

- 版本口径统一 2.2.15（含 `location-aware` 插件 minAppVersion）。

## [2.2.14] - 2026-12-16

新增地区识别能力 + 插件市场改版。

### Added

- **地区识别**：提示词变量新增 `{{location}}`（`promptVars.ts` / `lib/location.ts`）。位置来源优先级：手动设置城市（零网络）→ IP 归属地自动判断（会联网，带 30 分钟缓存）→ 未知（AI 据实说不知道）。仅当启用的提示词包用到 `{{location}}` 时才解析，避免无谓网络请求；定位失败不打断发消息。
- **「地区识别」插件**（`location-aware`，提示词包）：安装启用后 AI 能据实回答「我在哪里」，只在被问到时提及，不编造具体街道。

### Changed

- **插件市场改版**：下架原有 7 套主题 + 1 表情包，市场现仅保留「地区识别」等实用插件；主题改为应用内置。
## [2.2.14] - 2026-12-16

地区识别 + 免费 token 公告板 + 更新节流 + API Key 引导 + 双源镜像。

### Added

- **地区识别**：提示词变量 `{{location}}`（`lib/location.ts`）。位置来源优先级：手动设城市（零网络）→ IP 归属地（联网，30 分钟缓存）→ 未知（AI 据实说不知道）。仅当启用的提示词包用到 `{{location}}` 才联网；定位失败不打断发消息。配套「地区识别」提示词包插件。
- **免费 token / 活动公告板**（`lib/notices.ts` + `NoticeBoard`）：本地公告卡片，非联网弹窗广告。从 registry 同域 `notices.json` 拉取（LXI→raw→Pages 三级兜底），只展示「有效且未关闭」的公告，每条带来源标识 + 「不再显示」；断网/失败完全静默。
- **API Key 首次引导**：角色配置页按服务商（DeepSeek/硅基流动/智谱/百炼/Kimi/Ollama）给官方获取入口 + 三步图文，Ollama 提示免 Key。
- **双源镜像**：updater 端点改 `xuyu.lxi.be` 主源 + `raw.githubusercontent` 备源；发布页/构建脚本加「国内镜像下载」入口。

### Changed

- **更新节流**：启动检查 12 小时内不重复弹「发现新版本」，降低打扰；手动检查不受限。
- **插件市场改版**：下架 7 主题 + 1 表情，市场现仅保留「地区识别」等实用插件；主题转内置。
## [2.2.13] - 2026-12-16

隐私修复 + 删除两档 + 空响应显式报错 + 文档去夸大。

### Fixed

- **删除的消息仍进 AI 上下文（隐私）**：此前「删除」只藏前端显示，但发送请求仍读库里的全部消息（含隐藏），被删内容会随下一条消息发给第三方模型。现「仅隐藏」与「彻底删除」都不再进 AI 上下文、不计入 token，发送与计数统一走可见消息口径（`useChat.ts` / `InputArea.tsx`）。
- **模型返回空正文被静默替换**：此前上游返回空/只回 reasoning 时悄悄塞一句随机兜底台词（「嗯嗯」「哈哈」），用户以为程序抽风。现改为显式报错「模型返回为空（可能触发内容审核、额度不足…）」，前端给出可操作提示（`router.rs` / `useChat.ts`）。
- **发布页夸大文案**：「海量主题一键换」→「主题一键换，装前可预览」；「内存占用小」→「体积小」（实测内存与 Electron 版量级相当）；「插件市场 AI」→「插件市场」；插画预览图明确标注「风格示意图，非软件截图」。

### Added

- **删除分两档，用户自选**：长按/多选删除时可选「仅隐藏」（不显示不进上下文，记录保留在本地可随时恢复）或「彻底删除」（从本地聊天记录文件移除，二次确认，不可恢复）；删除模式工具栏新增「恢复已隐藏 (n)」一键找回（`chatStore.ts` 新增 `restoreHiddenMessages`）。

### Changed

- **去 moli 品牌残留**：`package.json` name `moli-min`→`xuyu`、description/author 对齐品牌；Rust crate `moli-min-tauri`/`moli_min_tauri_lib`→`xuyu-tauri`/`xuyu_tauri_lib`（bin 名仍为 `xuyu.exe`，不变）。
- 版本基线：vitest **314（51 文件）**/ cargo 串行全绿 / tsc 干净。
## [2.1.3] - 2026-12-14

第十轮用户实测反馈 9 项批量修复：引用识别 / 「写1000字故事」敷衍根因 / 提示音时机 / TTS 只手动 / 长按菜单 / 删除动效与多选 / 表情标签 / [害羞] 渲染。

### Fixed

- **引用 AI 看不见**：发送时漏传引用消息 id，引用只在界面显示、AI 全程收不到（InputArea 补传 quoteMessageId、发送后清引用条）；引用句同时随用户消息本体进上下文（chat_engine build_messages 前缀「我引用了这句话」），不再只藏在 system prompt。
- **「写 1000 字故事」敷衍、假称写好了**：定位为应用侧两件事而非纯模型差——①基础规则「回复简短，不超过100字」把长文请求按住（该轮思考过程原话「必须遵守基础规则：回复简短，不超过100字……不能写1000字」）；②max_tokens=1024 被思考过程吃光，正文被截断成空（聊天记录里有一条 content_len=0 的空回复，reasoning 半句截断）。修复：基础规则改「通常不超过100字，对方明确要求篇幅时按要求写全写够」+「说到做到、绝不假称已完成」（新角色模板与每轮运行时注入双通道）；默认/存量 maxTokens 1024→4096。
- **提示音延迟**：流式管线新增「首字信号」（first_token 事件，打字节奏层直接透传），AI 思考完、正文第一个字符到达即播提示音，不再等缓冲出第一个分片。

### Added

- **长按消息菜单**：长按气泡约 0.5s 弹「引用 / 删除」液态形变菜单（复用朋友圈加号 MorphMenu 同源的 goo 弹簧形变）；右键仍直接引用。
- **删除改版**：长按选「删除」→ 多选模式（复选框/全选/「确认删除」按钮），删除 = 只消除前端显示：灰飞消散动效 + 聊天记录文件原样保留（隐藏清单存 kv，重启后继续不显示，隐藏消息不进 AI 上下文）。
- **删除动效「灰飞消散」**：interface-specimens p29「删除的四种手法」第 1 种——气泡 5px 取样成沙粒（扁椭圆、沿用气泡色向右渐浅）、从左往右错开约 0.4s 起飞、向右上飞 0.6–0.9s 过半淡出（`lib/dustDissolve.ts`，含粒子生成纯逻辑单测）。
- **长按内置表情显示标签**：长按（或悬停 0.5s）显示表情名标签。
- **表情代码渲染成真表情**：AI 发的微信式代码 [害羞]（含别名表 + 名称模糊兜底）渲染成内置动图表情，认不出的剔除不透传；[新消息] 分条分隔符受保护。

### Changed

- **TTS 只手动**：移除「新消息自动朗读」（自动合成持续消耗服务商 token），只保留消息上的喇叭手动朗读；旧配置 autoRead 字段自动忽略。

## [2.1.2] - 2026-12-14

第九轮用户实测反馈修复：拍一碰方向 bug + TTS 语音线去本机。

### Fixed

- **拍一碰方向 bug**：双击对方头像只出「你碰了碰对方的XX」，不再触发对方回碰；双击自己头像只出「我自己碰了碰我自己的XX」。后续「AI 随机有概率碰一碰」已留桩（`patEgg.maybeAiPatBack`，调用点就绪）。

### Changed

- **TTS 不再使用本机系统语音（SAPI）**：朗读改为「聊天服务商自带 TTS 优先（角色同款 baseUrl/Key 调 OpenAI 兼容 /audio/speech），云端自填配置后备」；音色列表改为云端/服务商通用预设（alloy/nova 等 9 款），模型/音色自动兜底 tts-1/alloy。设置面板移除「声音来源」选择，云端配置改为常显后备。

## [2.1.1] - 2026-12-13

第八轮用户实测反馈 8 项批量修复（验收包，不发版）。

### Fixed

- **回复文本残留 `**`/句中昵称**：新建 `components/chat/MessageText.tsx` + `lib/inlineEmoji.ts` 剔除未解析标记，useChat persona 加称呼规则。
- **提示音延迟**：`lib/notify.ts` 预热单例 + 每条回复到达即播。
- **多问题挤一段**：新建 `lib/messageSplit.ts`（`[新消息]` 拆条）+ useChat emitReplySegments。
- **双击己方头像拍一拍**（MessageBubble onPat 加 self 参数）；碰一碰彩蛋删除（patEgg.ts 收窄）；碰一碰消息喂 AI（useChat buildHistory 放行 type==='pat'）。
- **桌面图标改名「絮语」**：NSIS 包装函数 `CreateOrUpdateDesktopShortcutXuyu` 创建后把 `.lnk` 改名（产品名/注册表键保留，覆盖升级不受影响），卸载段同步清理。
- **关闭窗口弹三选项**：点关闭不再直接退出，弹「取消 / 最小化到后台 / 关闭应用程序」（WebView2 window.confirm 恒 true，应用内弹窗）；「最小化到后台」为真托盘（tray-icon，左键唤回、右键菜单退出），窗口隐藏后应用继续存活。

### Changed

- `capabilities/default.json` 增加 `core:window:allow-hide`；tauri features 增加 `tray-icon`。

## [2.1.0] - 2026-12-13

正式版：在 2.0.0-rc.1 基础上吸收构建二至七共六轮用户实测迭代——插件契约扩展（layout/components/params）+ 可视化调参 + 官方美化插件包「柔光主题」；应用覆盖安装免卸载；朋友圈发布修复与封面改版（加号发布/签名位/背景自定义）；UI/体验批量升级（应用内确认框、窗口按钮统一、侧栏头像图标包化、形变菜单 p14 原实现 1:1 复刻、灰白浅蓝默认主题、插件安装引信爆燃进度条）；人设 .md/.txt 导入与人格补丁导出；上下文压缩（手动+达上限自动）；消息通知提示音；长会话渲染内存优化；**打字速度三档设置（快/标准/即时，默认快）**；上下文自动测试器（tools/context-tester）。验证：276 vitest（47 文件）、cargo 串行 162、typecheck 干净。

### Added（2.1.0 相对 2.0.0-rc.1）

- **打字速度三档**：设置「聊天显示 → 打字速度」快（30–80ms/段，默认）/标准（拟人 100–300ms/段）/即时（整段直出），后端 `deliver_stream` 节奏参数化（`pace_delay_range`，未知值按标准兜底），持久化 `settings.json`。
- **上下文压缩**：胶囊旁「压缩上下文」按钮 + 达所选窗口上限自动压缩；摘要持久化并随请求携带，胶囊口径=压缩后有效占用。
- **人设文件**：角色资料支持导入 .md/.txt 人设（整段替换、确认兜底），并可从人设导出人格补丁包（.xuyu-plugin）。
- **上下文自动测试器**：`tools/context-tester/`（Run.bat 入口），一行一题自动灌题、智能等待回答完成、导出 Markdown 报告。
- **消息通知提示音**：回复完整到达播放，设置可关（`soundEnabled`）。
- **插件契约扩展**：`theme.json` 新增 `layout`/`components`/`params` 三段（白名单校验、四处同步），插件中心可视化调参；官方美化插件包「柔光主题」soft-glow-theme 1.0.1。
- **UI/体验**：应用内确认框（修复 window.confirm 恒真）、窗口按钮统一右上角、侧栏头像图标包化居中、形变菜单 p14 原实现 1:1（spring 弹簧 + goo 滤镜，出处画心人 simot0etf）、默认主题灰白+浅蓝、插件安装引信爆燃进度条、朋友圈封面改版与背景自定义、应用覆盖安装免卸载。

### Fixed（2.1.0 相对 2.0.0-rc.1）

- 记忆分词碎片污染压缩桶（`clean_captured`）；气泡 width 前端钳位对齐 1~600；朋友圈发布「缺少参数 authorName」（ipc-bridge 双重包裹）；插件 `plugin.json` 误带 `tags` 字段拒装（soft-glow-theme 1.0.1）；上下文测试器窗口误抢与题目打进搜索框（优先 xuyu 进程 + 跳过搜索框取最下方聊天输入框）；长会话内存占用（渲染窗口 200 条 + 图片 lazy）。

## [2.0.0-rc.1] - 2026-12-12

推广就绪版候选：新增 TTS 语音线（系统语音开箱即用 + 云端可选、每角色音色语速），工程瘦身落地（表情 PNG 量化 −2.3MB、tokio 收敛），发布形态补齐便携绿色版。验证：203 vitest（36 文件）、cargo 153 用例（串行）、typecheck 干净、NSIS 签名构建通过。

> 2026-12-12 构建二（版本号不变）：插件契约扩展（layout / components / params）+ 可视化调参面板 + 官方美化插件包「柔光主题」+ 交付标准全量测试修复。验证：223 vitest（37 文件）、cargo 159 用例（串行）、typecheck 干净。

> 2026-12-12 构建三（版本号不变）：用户实测反馈修复——应用程序覆盖安装（免先卸载）、朋友圈发布修复、朋友圈封面改版（右上角加号发布 / 头像上移签名位 / 絮蓝柔光渐变）。验证：226 vitest（37 文件）、cargo 160 用例（串行）、typecheck 干净。

> 2026-12-12 构建四（版本号不变，验收包）：UI/体验批量升级 8 项——卸载确认框修复（window.confirm 恒真 bug）、我的角色/朋友圈右上角窗口按钮、侧边栏头像放大、液态玻璃搜索按钮与形变菜单加号、插件安装引信爆燃进度条、默认主题灰白+浅蓝（保留可切换）、朋友圈封面背景自定义。验证：238 vitest（40 文件）、cargo 160 用例（串行）、typecheck 干净。按「验收后再发版」仅出本地包，未发 Release/发布页。

> 2026-12-12 构建五（版本号不变，验收包）：人设文件（.md/.txt）导入 + 从人设导出人格补丁包（.xuyu-plugin）；独立图形「上下文自动测试器」（tools/context-tester，一行一题自动灌题）；上下文/记忆机制答疑写入测试报告。验证：242 vitest（41 文件）、cargo 160 用例（串行）、typecheck 干净。

> 2026-12-12 构建六（版本号不变，验收包）：用户实测截图反馈 8 项——形变菜单加号修复并按 p14 原实现 1:1 重写（spring 弹簧 + 三段 lerpR + rAF + goo 滤镜）；搜索按钮液态玻璃回退（p16 无明确许可，按用户拍板回退省代码）；默认头像图标包化（占位 emoji 换 lucide 图标、居中、点按无阴影、侧栏头像 44→48px）；上下文压缩（胶囊旁「压缩上下文」按钮 + 达所选窗口上限自动压缩，摘要持久化并随请求携带）；消息通知提示音（设置可关）；长会话渲染窗口内存优化（最近 200 条 + 加载更早）。验证：272 vitest（46 文件）、cargo 串行全绿、typecheck 干净。

> 2026-12-12 构建七（版本号不变，验收包）：回复速度优化——新增「打字速度」三档设置（快/标准/即时，默认快档），逐段投递节奏由写死的 100–300ms/段改为可配置；上下文自动测试器修复输入定位（题目误打进顶部搜索框 → 跳过搜索框取最下方聊天输入框）。验证：276 vitest（47 文件）、cargo 串行全绿、typecheck 干净。

### 构建七（2026-12-12）变更明细

- **打字速度三档**：后端 `deliver_stream` 打字节奏参数化（standard=100–300ms/段、fast=30–80ms/段、instant=整段直出，未知值按 standard 兜底），前端设置「聊天显示 → 打字速度」持久化 `settings.json`，`chat:send` 随请求传 `typingPace`；默认「快」档保留逐段打字手感但显著提速。Rust 补 `pace_delay_range` 映射用例 + 打字节奏分支投递顺序用例。
- **上下文自动测试器输入定位修复**：`Find-EditBox` 从"取 UIA 树第一个编辑框"（会命中顶部搜索框）改为遍历全部编辑框、跳过名字含「搜索」的、取最靠窗口下方的聊天输入框，多编辑框时写日志。

### 构建六（2026-12-12）变更明细

- **形变菜单 1:1 复刻**：`MorphMenu` 按 interface-specimens p14「最简形变菜单」原算法重写（spring(t,k=190,c=15)、A→M→B 三段 lerpR、rAF 直写、goo 滤镜、内容 blur 渐入），加号图标移出滤镜层修复"加号消失/动效延迟变形"；出处画心人（simot0etf），许可允许学习/修改/商用、注明出处。
- **搜索按钮玻璃动效回退**：p16 无明确开源许可、1:1 复刻与许可红线冲突，按用户拍板回退为标准按钮/输入框。
- **默认头像图标包化**：新增 `DefaultUserIcon/DefaultBotIcon/DefaultGroupIcon`（gen-icons.js 从图标包生成）；占位 emoji（👤🤖💬🌸/空）显示图标包默认头像，自选 emoji/图片不变；统一 flex 居中、点按去阴影。
- **上下文压缩**：`lib/contextCompress.ts` 提取式摘要（保留最近 20 条，摘要 ≤8000 字符），kv `ctx-compressed-<角色id>` 持久化；胶囊口径=压缩后有效占用（未压缩=全量旧口径）；手动按钮 + 达窗口上限自动压缩；`buildHistory` 前置「较早对话的压缩摘要」条目。
- **消息通知提示音**：`assets/notify.mp3`（用户提供）回复到达播放；设置「消息提示音」开关持久化 `settings.json`。
- **运行内存优化**：长会话一次渲染最近 200 条 + 「加载更早」分段加载；搜索跳旧消息自动扩窗；图片 lazy/async 解码。

### Added

- **TTS 语音线（混合式）**：点按朗读单条消息 + 新消息自动朗读开关 + 每角色音色/语速配置；默认 Windows 系统语音（SAPI）开箱即用，可选云端 TTS（OpenAI 兼容 `/audio/speech`，服务商外置自填 Key，只存本机）。
- **便携绿色版**：`Xuyu-Portable-<版本>.zip` 解压即用，数据与安装版共用 `%APPDATA%\app.xuyu.desktop`，发布页提供下载与数据位置说明。
- **插件契约扩展（只增不改）**：`theme.json` 新增 `layout`（侧栏宽度/间距/列表圆角/三档密度）、`components`（工具栏与发送行按钮的显隐/顺序/大小/颜色/圆角，固定槽位宇宙内增删改）、`params`（可调参数声明：默认值/范围/说明，上限 16 条）三段；白名单校验、逃逸写法拒收，theme.rs / build-registry.ps1 / validate-plugin.ps1 / pluginTheme.ts 四处同步，含 Rust 校验用例（接受/越界拒绝/逃逸拒绝/装卸全流程）。
- **插件中心可视化调参**：主题卡片新增「调参」入口，滑杆/枚举/取色器按包内 `params` 声明渲染，改动即生效并持久化到 `settings.json` 的 `pluginParams`，支持「恢复默认」；卸载后残留参数无害，重装自动生效。
- **官方美化插件包「柔光主题」（soft-glow-theme）**：絮蓝柔光配色 + 雾蓝渐变背景 + 九宫格气泡 + Sora 字体 + settle/soft/mist 动效 + 可调布局/按钮，内置 10 项可视化参数；含市场预览图、参数自定义说明与许可出处清单。（1.0.1：修复 `plugin.json` 误带 `tags` 字段被应用端拒装；xuyu-plugins 校验脚本补 plugin.json 键白名单，与应用端安装校验一致）

### Changed

- **内置表情 PNG 量化**：8 张 512×512 表情经 128 色量化同名覆盖，资源 3.03MB → 0.75MB（−75%），视觉无明显色带。
- **tokio features 收敛**：`full` → 实际所需 7 项（rt-multi-thread/macros/fs/time/io-util/net/sync），编译与二进制双收益。
- README「空桩系统」清单修正：`memory`（NMAFC 记忆）与 `emotion`（11 维情感状态机）已是实装系统。
- 动效白名单只增：`bubble-enter` 增 `settle`、`toggle` 增 `soft`、`background-flow` 增 `mist`（soft 预设参数改编自 xiaxia-motion-library，MIT，注释留出处）；registry `preview` 快照新增 `layout` 段。

### Fixed（2026-12-12 交付标准全量测试）

- **记忆分词碎片污染压缩桶**：`memory/mod.rs` `local_extract` 的正则捕获会把截在词中间的碎片存进 mem 桶；新增 `clean_captured` 清洗（剥标点/停用字、实义字不足丢弃），回归用例 `extraction_drops_tokenization_fragments`。
- **气泡 width 前端钳位不一致**：`pluginTheme.ts` 前端钳位下限 16 与后端校验 1~600 不一致，窄边框主题被悄悄改宽；对齐为 1~600（默认 24），回归用例见 `plugin-theme.test.ts`。
- **调参面板关闭按钮误用字符图标**：改用图标包 `CloseIcon`（`icon-pack-audit.test.ts` 拦截后修复）。
- 文档三处：`manifest-spec.md` 气泡 width 范围改 1~600（slice 1~64）；`EVIDENCE.md` 官方示例数量更正；两处文档的违禁字眼元描述改写为不含该字样的表述。

### Fixed（2026-12-12 用户实测反馈）

- **应用程序覆盖安装**：双击安装包安装同版本时会先弹旧版卸载向导（`reinstall-overlay.nsh` 的同版本分支把「页面已跳过、选择为空」误判为用户选了卸载）；现在同版本/升级/降级一律不卸载直接覆盖，用户数据不受影响（仅 WiX 迁移与 `/UPDATE` 保留原语义）。
- **朋友圈发布报「缺少参数 authorName」**：`momentsStore` 调桥接层时参数被双重包裹（`{ params: { params: … } }`），Rust 取不到字段；改为与其余通道一致的扁平传参，发布/删除恢复可用，回归断言按契约更正并补删除通道用例。

### Changed（2026-12-12 用户实测反馈）

- **朋友圈封面改版**：发布器默认收起、封面右上角「+」为发布入口（发布成功自动收起）；右下身份区改为「名字 + 头像」上移、下方新增可编辑签名（持久化到 `userProfile.signature`，纯增量字段，空串清空）；封面背景改为絮蓝 #5B6CE8 系柔光渐变。

### Fixed（2026-12-12 第四轮 UI/体验升级）

- **插件卸载确认框点「取消」也卸载**：`window.confirm` 在 WebView2 宿主下返回值恒为 true，确认形同虚设（删除消息/删除对象同样隐患）；新增应用内确认框（`ConfirmHost` + `confirmStore`，Esc/遮罩=取消），全仓 5 处 `window.confirm` 全部替换，补「取消不执行」回归用例。

### Added（2026-12-12 第四轮 UI/体验升级）

- **「我的角色」「朋友圈」右上角窗口控制按钮**（最小化/最大化/关闭，Windows 惯例位置），共用 `WindowControls` 组件，标题栏可拖窗口。
- **液态玻璃形变菜单加号**（朋友圈）：SVG goo 融合 + 弹簧形变展开 + 内容模糊渐入（改编自 interface-specimens p14「最简形变菜单」，出处画心人 simot0etf），菜单含发动态/更换封面背景/恢复默认封面。
- **液态玻璃搜索按钮**：聊天输入工具栏搜索钮改玻璃胶囊（折射高光/内侧模糊/弹簧 hover），搜索输入框同套玻璃语言（参考 interface-specimens p16 视觉思路，仅借鉴未抄代码）。
- **插件安装引信爆燃进度条**：麻绳引信/烧蚀余烬/星芒火核/火星青烟/黄铜雷管帽/终爆火环（改编自 xiaxia-motion-library 27-progress-fuse.js，MIT），覆盖市场安装/更新/全部更新。
- **朋友圈封面背景自定义**：选图压缩后存本地 kv（`moments-cover-image`），可一键恢复默认封面；自定义时叠暗色渐变保证白字可读。

### Changed（2026-12-12 第四轮 UI/体验升级）

- **默认主题改灰白 + 浅蓝**：`:root` 背景/文字/边框/滚动条/焦点整组换浅色系（导航 #DCE2EF、激活项絮蓝白图标、焦点边框 #A9B6F2）；dark / pink 可切换主题与插件主题机制不动。
- **侧边栏头像放大**（36→44px）；搜索面板输入框改液态玻璃胶囊。

### Added（2026-12-12 第五轮 人设文件 + 测试工具）

- **人设文件导入**：角色详情「人设描述」支持导入 .md/.txt，整段替换（替换前应用内确认），Markdown 原样保留。
- **从人设导出人格补丁包**：一键把人设描述打包成 `.xuyu-plugin`（prompt 类型，复用 create-local + export 通道），可分享/插件中心安装，补丁列表默认不勾选防叠加。
- **上下文自动测试器**（`tools/context-tester/`，独立图形小工具）：一行一题（txt/md）自动逐题发送到絮语输入框、智能等待回答完成、导出 Markdown 测试报告；PowerShell 5.1 WinForms + UIA 实现，零依赖。

## [1.7.0] - 2026-12-11

界面图标全面换成图标包 + 思考过程显示开关 + 头像点开角色详情页。功能图标统一取自 lucide-static v1.88.0（2506 个 SVG 的图标包），由 `tmp/icon-pack-backup/gen-icons.js` 一键生成 `Icons.tsx`（29 个组件，currentColor 描边跟随主题），清掉界面上遗留的 × / ··· / 🖼️ / ↻ / ▾ 等字符图标。思考过程可在设置里开关显示；聊天页点头像直达角色详情页，双击仍是碰一碰。验证：193 vitest（35 文件，含 8 个新增用例）、cargo 132 用例（串行）、typecheck 干净、NSIS 签名构建通过。

### Added

- **「显示思考过程」开关**（设置 → 聊天显示）：控制气泡上方的模型思考过程是否展示，关闭后不再渲染思考块，回复内容不受影响；状态存 `settings.json`，启动时恢复。
- **聊天页点头像打开角色详情页**：点击聊天标题栏头像或消息里的对方头像，直接打开对象详情（改头像 / 名字 / 模型服务 / API Key / 性格与人设 / 人格补丁），详情页「返回」回到来处（聊天或通讯录）；单击延迟 220ms 与「双击碰一碰」共存不打架。

### Changed

- **界面图标统一图标包**：侧边栏 / 输入工具栏 / 标题栏 / 弹窗关闭 / 新建 / 更多菜单 / 展开收起 / 返回 / 刷新 / 图片选择等全部按钮图标来自 lucide-static 图标包，新增 MoreIcon / PlusIcon / ChevronDownIcon / ChevronRightIcon / ArrowLeftIcon / RefreshIcon / UploadIcon / FolderPlusIcon 等导出；`Icons.tsx` 由生成脚本产出，改图标改映射表重跑即可。
- 新增图标审计回归用例：组件 JSX 不允许再出现字符图标，且图标引用必须能解析到 `Icons.tsx` 导出。

## [1.6.1] - 2026-12-11

修复豆包等思考模型的渲染：此前 `reasoning_content` 流式字段被整体丢弃，思考过程完全看不到。现在思考过程在气泡上方以可折叠块展示，流式输出时默认展开（「思考中…」），完成后收起，随时可点开回看。验证：180 vitest（31 文件，含新增 reasoning 渲染用例）、cargo 132 用例（串行）、typecheck 干净。

### Fixed

- **思考模型 reasoning 渲染**：`router.rs` / `chat_engine.rs` / `chat.rs` 全链路保留 `reasoning_content` 并写进消息 `reasoning` 字段，前端 `MessageBubble` 新增可折叠思考过程块（▾/▸ 折叠、流式默认展开、结束收起）。

## [1.6.0] - 2026-12-11

朋友圈一期 + 内置表情素材升级 + 红包体验打磨。朋友圈为微信式时间线：手动以「我」或任一角色的身份发动态（文字 + 最多 9 图），AI 不自主发，点赞/评论留后续；内置表情换中文文件名素材，AI 可识别 `[表情|名]` 标记挑表情；红包未拆前完全不显示金额，拆包后留痕可回看。

### Added

- **朋友圈一期（`components/moments`）**：封面 + 发布器（发布身份下拉 / 文字 / 多图）+ 时间线（头像、相对时间、九宫格配图、删除）；后端 `moments:publish / list / delete` 本地存储。

### Changed

- **内置表情换中文文件名素材**：`public/emoji/*.gif` 全部改为中文名（如 `[微笑.gif]`），提示词里以 `[表情|微笑]` 标记，模型按名挑选后前端还原成表情图。
- **红包未拆不显示金额**：未拆红包只显示封面与「点击拆开」，金额完全隐藏，拆包动画后才展示（留痕可回看）。

## [1.5.1] - 2026-12-10

红包 / 转账上线（微信式）：红包面板支持普通 / 拼手气红包与转账，拆包留痕、虚拟零钱账本（仅供娱乐）；红包未拆不显示金额。附带全新应用图标。

### Added

- **红包 / 转账（1.5.1）**：`components/chat/RedPacketPanel`（发红包 / 转账双页签、金额与祝福语、快捷金额）与 `RedPacket`（拆包动画、状态流转：待收款 → 收款 / 退还）；虚拟零钱账本 `stores/ledgerStore`，仅本地娱乐记账。
- **新应用图标**：重绘应用图标（icon.png / icon.ico / 各尺寸），安装包与窗口同步换新。

## [1.5.0] - 2026-12-10

表情包系统上线：贴纸上传（多选 / 文件夹）、手动打标（情绪 / 场景 / 关键词，绝不自动打标）、本地搜索排序、最近使用置顶、管理（改标签 / 删除 / 分组）与显示大小调节；内置表情面板（[表情|名] 标记体系先行铺垫）；插件系统新增 `sticker-pack` 子类型。

### Added

- **表情包系统（1.5.0）**：`stores/stickerStore` + `components/chat/StickerPanel`，图片压缩入库、按标签本地检索、频率模式（少出现 / 正常 / 常出现）、大小滑杆；消息里以贴纸消息渲染，不进正文气泡。
- **内置表情**：`public/emoji` + `EmojiPicker`，文本内联表情标记由 `lib/inlineEmoji.ts` 解析渲染。
- **插件子类型 `sticker-pack`**：manifest 校验、安装 / 卸载与主题 / 提示词包同套门禁（zip-slip、体积、mime 白名单）。

## [1.4.2] - 2026-12-09

LXI 站点迁移：插件市场主源从 GitHub 切到 LXI 独立站点（xuyu.lxi.be），官方发布页与插件市场静态页上线；客户端新增三级兜底链与下载换镜像重试，根治 raw.githubusercontent 拉取 / 下载失败问题。市场体验升级：插件卡片带预览图、点击看详情页，网络错误改为友好提示，官方发布页与市场页整体改版。验证：114 rust 用例（串行，含 1 个新增根目录资源回归用例）、147 vitest（26 文件，含 4 个新增市场源兜底 / 详情弹窗用例）、typecheck 干净、NSIS 签名构建通过。

### Added

- **LXI 官方站点（xuyu.lxi.be）**：官方发布页（项目四支柱简介、GitHub Release 直链下载、安装包大小与 SHA256、CHANGELOG 摘要、仓库与插件市场入口）+ 插件市场静态浏览页 `market.html`（分类 / 搜索 / 色板预览 / 下载），`registry.json` 与 `dist/*.xuyu-plugin` 同站托管。仓库与 Release 仍在 GitHub，LXI 只做站点托管与流量入口。
- **市场源三级兜底链**：默认 registry 主源 `https://xuyu.lxi.be/registry.json`，拉取失败 / 超时静默降级 `raw.githubusercontent.com` → GitHub Pages（console.warn 可查，对用户透明）；下载插件包失败自动换镜像重试（LXI → raw → Pages）；自定义用户源不兜底、单试即止。
- **发布脚本（xuyu-plugins）**：`build-registry.ps1 -PublishLxi` 构建后经 `publish-lxi.ps1`（SFTP）一键发布 registry / market.html / dist 到 LXI，push 后 LXI 与 GitHub 两处 registry 同步，GitHub Pages 保留为冗余兜底。
- **发布页生成器**：`scripts/build-release-page.ps1` 从 package.json / CHANGELOG / 安装包归档生成 `docs/site/index.html`，`-Publish` 一键发布到 LXI 站点首页。
- **插件预览图与详情页**：registry 新增 `image` 字段（`previews/<id>.jpg`，由 `build-registry.ps1` 自动写入），应用内市场卡片带封面图，点「详情」打开详情弹窗（预览图 / 完整说明 / 色板 / 动效参数 / 安装入口）；`market.html` 卡片与详情弹窗同样用预览图打底，附三重下载镜像链接。

### Changed

- 设置里保存的旧官方市场地址一律归一到 LXI 主源；文档同步市场地址表述（README / docs/DEVELOPING.md / docs/manifest-spec.md / docs/EVIDENCE.md）。
- **官网改版**：官方发布页重做（渐变 Hero + 预览拼贴、四支柱特性卡、插件预览图集、深色下载卡带 SHA256 一键复制、更新日志时间线）；`market.html` 重做（Hero 手机样机、分类筛选、卡片封面图、详情弹窗）。

### Fixed

- **插件包安装**：允许主题包把背景 / 气泡 / 字体等资源放在包根目录安装（此前误只放行 `assets/` 导致拒装）。
- 修复上述回归用例自身的两处问题：fixture `theme.json` 内含十六进制色值 `"#…"` 会提前终止 `r#"..."#` 原始字符串（改用 `r##"..."##`），以及 `bubble.self.width` 超出 40~600 校验范围（改为 200）。
- **市场错误提示友好化**：拉取 / 下载失败不再把 `error sending request for url (…)` 之类的原始网络错误直接抛给用户，改为一句话说明 +「重试」按钮，原始错误收进「技术详情」与 console。
- **市场分类选中态**：「全部 / 美化 / 能力」选中态改为实心填充（此前悬停时会被浅色背景盖掉，只剩蓝色描边）。

## [1.4.1] - 2026-12-09

主题预设包 + 主题动效规范：主题包新增 `motion` 字段（气泡浮现 / 开关微交互 / 背景流光 / 节奏四键白名单预设，只点名不写 CSS，旧包完全兼容），配套 xuyu-plugins 上架 4 套官方主题预设（液态玻璃 / 果冻 / 极简纸感 / 赛博霓虹），装前预览同步支持动效。验证：113 rust 用例（串行，含 1 个新增动效校验用例）、143 vitest（26 文件，含 5 个新增动效用例）、typecheck 干净、NSIS 签名构建通过。

### Added

- **主题动效规范（`theme.json` 的 `motion` 字段）**：`bubble-enter`（none / fade-rise / jelly / glass-float / pop）、`toggle`（default / apple / jelly / glass / metal / cyber）、`background-flow`（none / aurora / sheen / scan / drift）、`speed`（slow / normal / fast），全部为枚举预设名，后端白名单校验 + 前端二次过滤，绝不注入 CSS 文本；不写 `motion` 完全向后兼容，带 `minAppVersion: 1.4.1` 的动效主题在旧版上会被友好拒装。CSS 动画气质参考夏夏动效库（MIT）的果冻弹跳 / 液态玻璃 / 极简苹果 / 金属拨杆 / 全息赛博开关，以纯 CSS keyframes 重新演绎。
- **市场装前预览支持动效**：registry `preview` 快照新增 `motion`，「试一试」临时套色时同步演示动效，退出预览一并恢复。
- **4 套官方主题预设包**（xuyu-plugins）：液态玻璃（磨砂玻璃气泡 + 流光）、果冻（糖果色 + Q弹压扁回弹）、极简纸感（暖米纸面 + 纸片落位，无背景流光）、赛博霓虹（深空霓虹 + 扫描线）；每套含 CSS 变量覆盖集、气泡九宫格、聊天背景、OFL 开源字体与动效适配，registry 条目内嵌 preview 色板与动效快照。

### Changed

- xuyu-plugins `validate-plugin.ps1` / `build-registry.ps1` 同步动效白名单（三处一致），气泡资源检查适配 `bubble.self/other` 格式；`docs/manifest-spec.md` 补 motion 字段与九宫格规范说明。

## [1.4.0] - 2026-12-09

分享包 + 碰一碰彩蛋：角色一键导出 `.xuyu-share` 分享包（人设+头像+提示词包，绝不外带服务商配置与密钥），双击头像「碰一碰」对方会碰回来、小概率掉稀有彩蛋。随版本附带插件市场源切换到 GitHub Pages（raw 兜底）。验证：112 rust 用例（串行，含 5 个新增分享包校验用例）、138 vitest（26 文件）、typecheck 干净、NSIS 签名构建通过。

### Added

- **角色分享包（.xuyu-share）**：角色卡「分享」一键打包导出人设 + 头像 + 提示词包内容（zip = share.json）；角色管理页「导入分享包」还原为新角色（提示词包还原为可编辑本地包、图片头像自动落盘）。安全红线：分享包字段白名单，provider / model / baseUrl / apiKey 绝不进包；导入侧同样只认白名单字段，zip-slip、超限、非法头像 mime 一律拒收。
- **碰一碰彩蛋**：双击对方头像「碰一碰」后对方有机会「碰回来」（碰一碰消息），约 10% 掉稀有彩蛋回复；纯本地模板不走模型。彩蛋掷点抽成纯函数 `lib/patEgg.ts`，可测可控。

### Changed

- **插件市场源**：默认 registry 从 raw.githubusercontent 切换到 GitHub Pages（`ya-chang.github.io/xuyu-plugins/registry.json`），拉取失败自动回退 raw 地址（自定义源不回退），解决 raw 拉取不稳定问题。
- DEMO-SCRIPT 演示动线同步分享包与彩蛋环节。

## [1.3.0] - 2026-12-09

市场体验升级：搜索筛选、批量更新、主题装前预览。配套 xuyu-plugins 仓库新增单插件校验 CLI（`validate-plugin.ps1`）、开发指南（`docs/DEVELOPING.md`）与 2 个新官方示例插件（星空主题 / 元气打气），registry 为主题条目内嵌预览色板。验证：107 rust 用例（串行）、128 vitest、typecheck 干净、NSIS 签名构建通过。

### Added

- **市场搜索与分类**：市场页新增关键词搜索（匹配名称/描述/作者/ID）与「全部/美化/能力」分类页签，无结果显示专门空态。
- **批量更新管理**：有新版的已装插件超过一个时，市场工具栏显示「全部更新（N）」，串行逐个更新并显示进度（x/N），单个失败不中断其余，结束汇总成功/失败。
- **主题装前实时预览**：registry 为主题条目内嵌颜色/尺寸快照（`preview` 字段），市场主题卡显示 5 色色板与「试一试」——点击即把配色临时套到全界面（不落缓存、不动气泡图/字体），预览横幅可「安装此主题」或「退出预览」一键恢复；关闭插件中心自动恢复正式主题。

## [1.2.0] - 2026-12-09

**絮语 Xuyu 一次性品牌迁移**（计划见 `docs/MIGRATION-PLAN.md`）：产品由 moli-min 更名为「絮语 Xuyu」，历史 Release 全部保留。升级用户数据无缝迁移（安装器移交 + 应用首启双保险），内置 updater 可从 1.1.x 直接升级。验证：107 rust 用例（含 3 个新增迁移用例，串行）、124 vitest、typecheck 干净、NSIS 签名构建通过。

### Changed

- **品牌**：`productName` `Moli Min` → `絮语 Xuyu`（安装包 `Xuyu-Setup-x.y.z.exe`）；窗口标题「絮语 Xuyu」；可执行文件 `moli-min-tauri.exe` → `xuyu.exe`；设置「关于」页、通知胶囊同步更名。
- **identifier**：`com.moli.min` → `app.xuyu.desktop`。数据目录随之变更，双向迁移：NSIS 安装器在安装前把 `%APPDATA%\com.moli.min` 整体移交到新目录（目标已存在则不覆盖），应用首启 `paths::migrate_from_legacy` 兜底覆盖免安装升级路径，幂等标记防重复执行。
- **插件包扩展名**：`.moli-plugin` → `.xuyu-plugin`（安装筛选、导出命名、拖放提示同步）；内部键名 `moli-theme-cache-v1` / `moli-plugin-font` / `moli:ctx-window:` 等一并更名（主题缓存会重建一次，无损）。
- **仓库**：GitHub `ya-chang/moli-min` → `ya-chang/xuyu`（旧链接自动重定向）；updater 端点与 `latest.json` 下载地址改用新仓库。
- **NSIS 安装器**：新增旧产品「Moli Min」接管段——先移交数据目录，再静默卸载旧版（不带 /DELETEAPPDATA），避免产品更名后旧安装成孤儿。

### Fixed

- 插件最低版本提示文案「插件需要 Moli …」→「插件需要 絮语 Xuyu …」。

## [1.1.4] - 2026-12-09

De-WeChat branding prep (ahead of the v1.2.0 rename to 絮语 Xuyu) plus the plugin-marketplace loop. Verified with 104 rust tests (`--test-threads=1`), 124 vitest tests (24 files), clean typecheck and release build.

### Added

- **Plugin marketplace default source:** the plugin center now points at the community registry `ya-chang/xuyu-plugins` (`registry.json`), a standalone repo for submitting, reviewing and publishing plugins. Two official sample plugins and the manifest spec live there.
- **Plugin update notifications:** opening the plugin center silently checks the registry in the background; installed plugins with a newer version show an 「更新」 button, and market cards have three states (安装 / 更新 / 重新安装) with an update badge.
- **Cross-platform verification notes:** `docs/CROSS-PLATFORM.md` records what a macOS/Linux port must verify (toolchain, webview, bundles, updater signing, data paths) — planning notes only, no code change.

### Changed (de-WeChat)

- **拍一拍 → 碰一碰:** new pat messages, chat-list previews and hints use 「碰一碰」; the backend intent rule still accepts the legacy 「拍了拍」 phrasing so old history and habit-typed input keep working.
- **Brand color:** primary `#07C160` (WeChat green) replaced with 絮蓝 `#5B6CE8` (dark theme `#6C7BF0`), self-bubble `#D8DFFB`/`#414D9E`, link blue `#4A6FE3`, online dot `#34C759`; all component CSS fallbacks updated. The theme preset 「默认绿」 is now 「絮蓝」.
- **Wording scrub:** no 「微信」 references remain in source (app name is now 「絮语」, persona prompts say 「像真人聊天一样」); the red-packet default greeting is 「一点小心意」. Historical docs (AUDIT-*/PROMPT-*) keep their original wording on purpose.

## [1.1.3] - 2026-12-09

Unified token/context display and export filtering. Verified with 104 rust tests, 122 vitest tests, clean typecheck and release build.

### Fixed

- **「114 / 128k」 unit ambiguity:** the context capsule mixed an estimated token count with a `128k` shorthand. It now shows `≈114 / 128,000` with thousands separators (`formatTokensExact`); history token cost is memoized instead of recomputed per render.
- **Empty `Authorization` header:** `router.rs` no longer sends `Authorization: Bearer ` when the API key is empty (aligned with provider probe/models behavior).
- **Export included local event placeholders:** exported chat logs now skip 碰一拍/表情/红包 placeholder lines (`is_exportable_text`), so no `[emoji:xxx]` noise in exports.

## [1.1.2] - 2026-12-08

Plugin system debut (61 files, +6,895 lines): theme packs, prompt packs and the plugin center. Covers the unpublished 1.1.0/1.1.1 development iterations — those version numbers were never released separately.

### Added

- **Plugin system** (`src-tauri/src/plugin/` + `commands/plugin.rs`): zip install, manifest validation, zip-slip and size whitelists, install rollback; theme packs (variable whitelist, nine-slice bubbles, backgrounds, fonts) with single-active selection; prompt packs scoped to one character; local pack export.
- **Plugin center UI** (`components/plugins/`): installed / market tabs, install dialog.
- **Prompt variables:** `lib/promptVars.ts` + `lib/promptAssembly.ts`.
- **Token/context UI** and the foundation for pluggable model providers (`router.rs`).

### Fixed

- **IPC params bridge:** Tauri invoke argument passing fixed end to end.
- **Unified character form:** create/edit dialogs share one form path.

## [1.0.9] - 2026-12-08

Third audit pass: storage path performance, avatar data placement, interaction details, and an editable character detail page. No new npm dependency, no scope change; `knowledge` / `data/` untouched. Verified with 90 rust tests (`--test-threads=1`), 82 vitest tests, clean typecheck and build.

### Added

- **Character detail is editable:** name, model service, model, API key, base URL (custom relays), traits, catchphrase and persona can now be changed from 对象详情 instead of being read-only. Saving invalidates the 5 s config cache, updates the chat-list and open session name, and rewrites the old name inside the persona so the model stops calling itself by its previous name. API key is masked by default and cleared with `null` (not an empty string).

### Fixed

- **kv.json was parsed on every read:** `kv:get` read and parsed the whole file each call, and the chat list calls it once per conversation (`char-avatar-<id>`); with base64 backgrounds the file can reach several MB. Reads now use a process-wide snapshot keyed by `(size, mtime)`, so external writers are still detected while repeated reads stay in memory.
- **Inline avatars in `config.yaml`:** character avatars were saved as full base64 into the config, so `character:list` carried the images on every call — including the one made before each message send. Avatars now live in `avatars/` plus kv; existing configs are migrated on startup (file write + kv copy + emoji fallback), and the role manager reads the kv avatar so cards are unchanged.
- **Character list pulled before every send:** the config lookup is cached for 5 s and invalidated on create/delete.
- **Deleted characters could resurrect their history:** a 500 ms pending save still held the character's messages; flushing after delete wrote them back to disk. Pending saves are dropped with the conversation, and history writes no longer leave unhandled rejections.
- **webp / gif avatars loaded as broken images:** `avatar:load` labelled everything but jpeg as `image/png`. Mime now follows the stored extension.
- **Avatar and pat-suffix bled across characters:** switching A→B quickly let A's slower kv read overwrite B's state; responses are cancelled on switch.
- **User avatars stored as originals:** the title bar and side nav were the only two upload paths still reading the raw file (multi-MB base64 into kv). Both now compress to 256 px and reset the file input so re-picking the same image works.

### Improved

- Right-click on a bubble no longer swallows the system menu when text is selected — copy works again; right-clicking empty space still quotes.
- Opening an old conversation no longer rewrites its list timestamp to "now".
- Font-size slider writes are merged into one settings write per 300 ms instead of one per pixel.
- Character dialogs: removed a duplicate Esc handler that could close the dialog mid-create; operation notices auto-dismiss.
- Deleting a character that fails now shows an inline notice instead of only logging.
- Delete mode exits on Esc.
- Error messages distinguish insufficient balance (402), missing model (404) and context overflow, instead of dumping raw provider JSON.
- Update dialog can skip a version, and shows download progress instead of a static "installing".
- Search trims the keyword consistently, skips placeholder messages and reports when results are truncated.
- Dark theme: remaining hardcoded light hover backgrounds replaced with tokens; pink theme no longer shows green primary buttons; added `--text-link` / `--typing-color`.
- Settings "about" section replaced the development-era copy with version, local-only data note and repository link.

## [1.0.8] - 2026-12-08

Two audit passes over backend, renderer, layout and interaction (37 fixes total). No new npm dependency, no scope change; `knowledge` / `data/` untouched.

### Fixed

- **Avatar path traversal:** `avatar_save` used the dataURL mime directly as a file extension, so a crafted `data:image/../../evil;base64,…` could write outside the avatars directory. Extensions are whitelisted (png/jpeg/gif/webp).
- **Concurrent kv writes lost keys:** `kv.json` is whole-file read-modify-write with no lock; switching a character writes `char-avatar-*` / `patSuffix-*` / `chatBg-*` concurrently and the later writer overwrote the earlier ones. Reads/writes are now serialized and `mutate_kv` merges atomically (profile name + avatar no longer clobber each other).
- **`chat:history` wiped history on a typo:** a non-array `messages` payload was silently saved as an empty history. It now errors without touching existing history.
- **Character ids could collide and overwrite:** `character_create` generated ids from millisecond timestamps without holding the lock first — same-millisecond creates overwrote each other's `config.yaml`. Ids are generated under the lock with a suffix fallback.
- **Laughter was eaten by dedupe:** `deduplicateText` collapsed same-character runs, turning 「哈哈哈哈」 into 「哈哈」. Same-character runs are kept; genuine whole-sentence repetition is still collapsed.
- **Race in contact detail:** switching contacts quickly let a stale response overwrite the current one (first request returning last). Responses are cancelled on switch.
- **kv.json ballooned to MBs:** avatars and chat backgrounds were stored as raw base64 originals. They are now compressed before storage (avatar 256px square, background max 1600px, GIF kept as-is, size limits reject oversize files).
- **Silent create failures:** character creation and switch/delete had no error handling; failures left the dialog dead. All show error feedback and sync the backend active character.
- **Stale timers after unmount:** chat highlight timeout / scroll rAF, search autofocus and avatar-load effects could update unmounted state; all are cleaned up now.

### Improved

- Dark theme consistency: hardcoded light backgrounds in seven component stylesheets (create dialog, error bubbles, search highlight, toolbars) replaced with theme tokens; error pages no longer hardcode white.
- Keyboard access: chat/contact list items respond to Enter/Space with `aria-current`; window buttons got `aria-label`; settings and create dialogs close on Esc.
- Settings panel applies `default` theme consistently with startup; avatar/background uploads report failures instead of swallowing them.
- Non-array settings/profile writes no longer silently drop data; empty catch blocks replaced with `console.warn` throughout.

- **Cross-turn anti-repetition was dead:** `chat_send` built a fresh `ChatEngine` per request, so `recent_replies` and the in-memory memory index never survived one message. Now a process-wide singleton engine is reused.
- **SSE tail loss:** the last `data:` line frequently arrives without a trailing newline (some providers omit `[DONE]\n` too); the residual buffer was dropped, cutting the end of the reply. Residual lines are now parsed after the stream ends.
- **Settings never survived restart:** the panel writes `settings.json`, while startup read `kv.app-settings`. Theme, font size and the user name (`loadAvatar` only) were reset on every launch; the last opened session was also not restored. Startup now reads `settings:get`, `loadAll()` and restores the session (falling back to the newest character).
- **Chat list order was random per launch:** `character_store::list` iterated a `HashMap`. Now ordered by `createdAt`.
- **Deleting a character left its data behind:** history, emotion state, memory files and avatar stayed on disk while the confirm dialog promised removal. `character_delete` now purges them (explicit known paths, no recursive delete).
- **`kvDelete` only cleared the in-memory cache**, leaving dead keys in `kv.json` forever. `kv_set(null)` now removes the key.
- **Empathy hint polluted every reply:** the LISTEN line ("我在听，你慢慢说") was injected into every system prompt, turning a companion into a counselor. Hint is injected only when an emotion label was actually recognized.
- **System events in history:** pat/emoji/system entries were forwarded as `role: "system"` mid-conversation (some providers 400). History is filtered (no error bubbles, no local-only events) and non-assistant roles fold to `user`; empty content is dropped.
- **Emoji-only replies swallowed real answers:** the 3% branch could replace a paragraph with a single emoji. Now limited to replies ≤20 characters.
- **Fake virtual scrolling:** the 60px row-height estimate created gaps/overlaps and wrong jump targets for variable-height messages. All messages render now; jump/highlight scroll directly.
- **Chinese IME Enter sent mid-composition**; long input scrolled inside a one-line box; Enter during a reply cleared the text even though the send was rejected. Input now ignores composing Enter, auto-grows (max 160px), keeps text when rejected, and stays typable while the AI replies.
- **Chat-list search had two conflicting meanings** (contact filter and message search). It filters contacts only now; in-conversation search stays on Ctrl+F / the toolbar icon.
- **Character page and chat list disagreed:** switching there did not move the chat window, deleting left a ghost session, and creating produced an empty `persona` (character name never reached the prompt). All three are synced through `services/character.ts`.
- **Chat background / pat suffix were not re-read after restart**; contact-page avatar changes did not reach the list or title bar.
- **Delete-message dialogs claimed nothing was written to disk** while the deletion is persisted. Wording corrected; export now shows a toast instead of silently succeeding.

### Verification

- cargo test (serial): 85 passed (51 lib + 3 audit + 13 commands + 12 engine + 6 concurrency).
- vitest 75/75 (15 files); typecheck exit 0; build:renderer exit 0 (329 KB JS / 60 KB CSS).
- Backups: `tmp/audit-optimize-backup/` (round 1), `tmp/ui-backend-audit-backup/` (round 2, with `round2.diff` + `ROLLBACK.md`). Audit reports: `AUDIT-2026-12-08.md`, `AUDIT-2026-12-08-round2.md`.

## [1.0.7] - 2026-12-08

Delivery cleanup: all six visual-specimen effects removed, three pre-delivery P1 findings fixed.

### Removed

- All six visual specimens (p14/p16/p24/p25/p29/p30) and the `src/renderer/anim/` infrastructure were removed; the affected components and styles were restored to their 1.0.4 baseline. Net removal: 3,428 lines. Bundle size dropped from 365 KB to 324 KB (JS) and 69 KB to 59 KB (CSS).
- Specimen-only tests (`specimens-motion.test.ts`, `audit-125-regression.test.tsx`) removed.
- Non-specimen fixes are kept: version auto-derivation from `package.json`, NSIS reinstall without uninstall prompt, and the settings-panel drag-region isolation.

### Fixed (pre-delivery audit)

- **P1 — rapid-send race:** `useChat.sendMessage` checked the `isLoading` value captured in the render closure. Two clicks in the same frame both passed and issued two `chat:send` calls, leaving `assistantIdRef` pointing at the second message. Now reads `useChatStore.getState().isLoading` at call time.
- **P1 — avatar path traversal:** `avatar_save`/`find_avatar` joined a raw id into the avatars path. Both now go through `paths::safe_id()`, consistent with character/history/memory paths.
- **P1 — character config mix-up:** provider/model were read using `actualCharId` (session id) while persona was read using `charId` (store id). Both now use `actualCharId`.

### Verification

- cargo test (serial): 72 passed; vitest 57/57; typecheck exit 0; build exit 0.
- Backup `tmp/remove-specimens-backup/`, diff `remove-specimens.diff`, rollback in `ROLLBACK.md` §11.

## [1.0.6] - 2026-12-08

Independent audit of the 1.0.5 specimen landing (separate session, no prior conclusions trusted). Six issues found, all fixed with a POC regression suite (7 tests: 7 failed before the fix, 7 passed after).

### Fixed

- **P0 — cross-character delete corruption.** `handleRequestDelete` removed the message from the visible `messages` array only; five seconds later `deleteMessages()` wrote the deletion under `currentCharacterId`. Switching characters during the undo window deleted from the wrong character and left the original message intact on disk. Added `chatStore.removeMessagesForCharacter(characterId, ids)` and routed soft-delete, commit and undo through the message's owning character id. Deletes now persist to the correct character immediately.
- **P1 — empty catch** in `chatStore.loadCharacterMessages` swallowed load failures; now logs a warning and keeps the cached messages.
- **P1 — edge-swipe stuck:** `useEdgeBack(120)` had no `onBack`, so a completed swipe left the message area permanently offset by 120px. Without an `onBack` callback the gesture now snaps back to 0.
- **P1 — "blurry left edge of chat background":** `.chat-window__edge-back` carried a permanent blue gradient over the left 24px of the message area. The hot zone is kept but its background is now transparent.
- **P1 — p14 WebGL glass was never wired:** `MORPH_FS`/`MORPH_VS`/`packShapes` existed only in tests. Added `anim/useMorphGlass.ts` to compile and draw the shader under the ⋮ dropdown with smin k=40; rAF unsubscribes when the menu closes.
- **P1 — p29 stardust was never wired:** `spawnStardust` was imported but unused. The long-press menu now has an "元素消散" option that calls it.

### Verification

- POC regression: 7 failed before fix → 7 passed after.
- `npm run test`: 79/79 (10 files); `npm run typecheck`: exit 0; `npm run build:renderer`: exit 0 (104 modules); `cargo test -- --test-threads=1`: exit 0.
- Backup `tmp/audit-125-backup/`, diff `audit-125.diff`, rollback instructions in `ROLLBACK.md` §10.

## [1.0.5] - 2026-12-08

Six visual specimens landed into the renderer components; the settings-panel scroll no longer drags the whole window.

### Added

- Six specimens from `tmp/specimens-source/repo/packs/` (p14/p16/p24/p25/p29/p30), implemented against the real HTML/GLSL/JS sources — `AI提示词.md` was used only as background. Every parameter (geometry, springs, shaders, timings) is taken from source and asserted in `specimens-motion.test.ts`.
  - p14 liquid-glass morph menu → `TitleBar.tsx` ⋮ dropdown (`openGeo`/`closeGeo` segmented frames, smin k=40, spring(t/30,190,15), fly stretch 0.28, blur cleared only in the last 30%).
  - p16 liquid-glass search → `SearchBar.tsx` (WebGL2 glass shader cropped into `anim/searchGlass.ts` + `useSearchGlass.ts`, DPR capped at 2, Ctrl+F and search IPC unchanged; CSS fallback when WebGL2 is unavailable).
  - p24 page motions → `ChatList`/`ChatItem` (pull-to-refresh `d=150(1−e^(−raw/190))`, 1.3s skeleton shimmer, long-press reorder k320/c26), `ChatWindow` (large-title shrink `p=scrollTop/150`, edge-swipe parallax), `MessageBubble` (swipe delete + 5s undo).
  - p25 edge glow → `UpdateDialog` and `TitleBar` streaming status (`edge-glow.frag` ported verbatim: `perim()`/`pal()`/four-layer gaussian/wavefront, `premultipliedAlpha:true`, DPR≤2).
  - p29 four delete methods → `MessageBubble`/`ChatItem` (long-press 480ms with 8px cancel, dust `rng(7)`/5px grid/8% skip/five-color palette/600–900ms, 720 stardust with zero reflow, swipe 160px threshold 70px red `#FF3B30`, collapse k280/c22, undo k260/c16, 5s undo-line drain).
  - p30 seven popovers → `SettingsPanel` (bottom sheet, rect-pinned CSS vars, unsaved-confirm bar), `UpdateDialog` (centered alert, concrete action buttons), `CharacterSelector` (action sheet with a separate cancel card), `InputArea` (5s snackbar + undo above the send button). Overlays cover only their own panel; Esc closes the topmost layer and restores focus.
- `src/renderer/anim/` module: one `Spring` class, one global rAF loop (stops when idle), one reduced-motion hook, DPR≤2 canvas helper, generation-tagged timers.
- Tests: `settings-panel-drag.test.tsx` (5) and `specimens-motion.test.ts` (22). Vitest 45 → 72.

### Fixed

- Settings panel: scrolling inside the panel no longer drags the whole Tauri window. Root cause — the overlay/content did not stop `mousedown`/`pointerdown`, so the gesture bubbled to the lower `data-tauri-drag-region`. The overlay, panel and content now stop propagation (excluding explicit drag regions) and set `touch-action: pan-y` / `overscroll-behavior: contain`. The 80vh panel height and `min-height:0` are preserved.

### Notes

- No new npm dependency, no external font/CDN/image. Reduced-motion, mouse + touch, idle rAF shutdown and generation-tagged timers are enforced across all new motion code.

## [1.0.4] - 2026-12-08

Update prompt release. Updates are no longer installed silently on startup.

### Changed

- Startup performs a check-only update lookup. A modal dialog shows the new version and its notes; the user chooses "稍后再说" or "立即更新".
- Download/install/restart happens only after the user confirms. Dismissing the dialog leaves the installed version untouched.

## [1.0.3] - 2026-12-08

Audit follow-up release. Two P1 data-flow defects and four P2 findings from the independent audit are fixed.

### Fixed

- Cross-character delayed save: `chatStore.ts` kept a single pending-save slot, so switching characters within 500 ms dropped the previous character's unsaved messages. Pending saves are now keyed by character and all are flushed.
- Streaming chunk after character switch: `handleChunk` wrote the reply into the currently selected character. Messages are now routed back to the owning character via `findMessageCharacter(id)`.
- Keyboard focus: a later `:focus-visible` rule restores the neutral focus ring that the mouse-focus `outline: none !important` rule was overriding.
- Character config read failures are logged and surfaced to the user instead of being swallowed and silently falling back to a default API key.

### Changed

- Auto-update endpoint now uses HTTPS: `https://raw.githubusercontent.com/ya-chang/moli-min/main/latest.json`; `dangerousInsecureTransportProtocol` removed.
- `TEST_REPORT.md` corrected to the measured 70 Rust / 40 vitest results and version 1.0.3.

## [1.0.2] - 2026-12-08

Ongoing cleanup release: removed two deferred subsystems and fixed focus/interaction polish.

### Removed

- Vision (image understanding): backend `image_url` request branch, `SendParams` image/vision fields, character config vision fields, and the whole frontend chain (image picker, `ImageMessage` component, `image` message type, eye toggle in TitleBar, vision settings in ContactDetail). No image sending anymore.
- Proactive messaging: `ProactiveStub` trait/impl/aggregate field/tick call in Rust, proactive settings UI in ContactDetail, and the stale Electron-era `src/main`/`src/preload` dead code that still referenced both subsystems. Stub system count: 15 -> 14.

### Fixed

- Input focus ring: neutral grey-blue `--focus-ring` / `--focus-border` across all themes; text inputs, textareas and search boxes no longer show a green outline or green border on focus. Send button keeps its primary green as a functional marker.
- Missing left divider: content panes (`.chat-window`, `.contact-detail`, `.app-layout__placeholder`) now own `border-left: 1px solid var(--border-color)`; message bubble left tail got a border-colour outline so it stays visible in every theme.
- Interaction audit: unified button `active` / `focus-visible` states, added `overscroll-behavior: contain` to all remaining scroll containers.

### Added

- `INSTALL_AND_DATA.md`: verified coverage-install / data-inheritance behaviour with real NSIS tests.
- Static audit tests: assert no `vision` / `proactive` references remain in shipped source.

## [1.0.0] - 2026-12-07

First release candidate of the lightweight port. Tauri 2 + Rust shell with the
React UI and conversation pipeline from the upstream project.

### Added

- Tauri 2 desktop shell replacing Electron, signed NSIS installer with Simplified Chinese UI.
- Jasmine flower application icon, generated for all Windows icon sizes.
- Conversation engine in Rust: SSE streaming, vision (`image_url` base64), sampling, quality check, Humanizer cadence, intent analysis, router, splitter.
- Memory subsystem ported in Rust: three-layer decay (CoreAnchor / ActiveContext / EphemeralState), LTP reinforcement, REM consolidation, dream tidy, two-tier JSON storage, inverted index, 256-dim bigram hash vector, semantic dedup, token budget.
- Emotion subsystem ported in Rust: upstream 11-dimension state machine plus a local recognition layer (LISTEN → LABEL → SUPPORT), cross-character isolation, disk persistence.
- Independent character management view: list, switch, create, delete with confirmation.
- 18 lucide-style SVG icons, window controls (minimize / maximize / close) wired through Tauri capabilities.
- Test suite: 41 lib unit tests, 28 Rust contract tests, 27 Vitest frontend tests, V8 coverage report, CI workflow, `.gitignore`, `TEST_REPORT.md`, `ACCEPTANCE.md`.
- `LICENSE` (inherited MIT from upstream) and this changelog.

### Fixed

- Streaming END event could be emitted before residual buffer, leaving UI stuck in `sending` state.
- Window control buttons were silently blocked by missing Tauri capabilities and empty `catch` handlers.
- Flex scroll containers lacked `min-height: 0` and would not scroll when content overflowed.
- License/activation-adjacent startup crash under `ELECTRON_RUN_AS_NODE=1` (`app.isPackaged` access).
- Missing IPC handlers for character switch/delete, avatar, user profile, chat export.
- Memory turn counter used buffer length and regressed after `RAW_MAX` rotation, freezing decay / consolidation / dream clocks.
- Emotion empathy hint was generated but never consumed by the system prompt.
- Doubao three-state machine and response hint were not persisted across engine restarts.
- Emotion state was written non-atomically; now uses temp file + rename.

### Known limitations

- Only 2 of the 15 backend subsystems are implemented (memory, emotion). `knowledge` and its data structures remain deferred by design; the other 12 remain interface stubs with call sites preserved in the conversation engine.
- Frontend UI for music, plugins, emoji, TTS, notification center and the upstream standalone character selector page is not ported.
- Windows x86_64 only; WebView2 Runtime required.
- Auto-update requires the `latest.json` asset in the repository root and the installer/.sig assets in the GitHub Release; until those are published, users upgrade by re-running the installer.

[1.0.4]: https://github.com/ya-chang/moli-min/releases/tag/v1.0.4
[1.0.3]: https://github.com/ya-chang/moli-min/releases/tag/v1.0.3
[1.0.2]: https://github.com/ya-chang/moli-min/releases/tag/v1.0.2
[1.0.0]: https://github.com/ya-chang/moli-min/releases/tag/v1.0.0
