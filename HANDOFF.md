# HANDOFF：絮语 Xuyu（原 moli-min）交接状态

> 这是给"新对话"的入口文件。**状态以 `git log` 和实际运行为准**，本文件只是指路，不是权威。
> 每次收工前更新本文件的「当前状态」和「下一步」，不要改任务书（PROMPT-*）。

## 当前状态

- 版本：**2.1.3**（`package.json` / `package-lock.json` ×2 / `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml` + `src-tauri\Cargo.lock` 一致）。
- **2026-12-14 2.1.3 发版**：第十轮实测 9 项——①引用进 AI（InputArea 漏传 quoteMessageId + 引用句随用户消息进上下文）②「写1000字故事」敷衍根因=基础规则100字硬限 + max_tokens 1024 被 reasoning 吃光（改「明确要求篇幅优先」+「不假称完成」双通道注入，maxTokens 1024→4096）③提示音改首字信号 first_token 即响 ④TTS 只手动（移除自动朗读）⑤长按消息液态菜单（引用/删除）⑥删除改多选+确认按钮+只隐藏前端显示（落盘不动、隐藏清单存 kv）⑦删除动效 p29 灰飞消散右斜上飞（lib/dustDissolve.ts）⑧长按表情显示标签 ⑨[害羞] 类表情代码渲染成动图（别名+模糊兜底）。
- **2026-12-14 2.1.2 发版**：拍一碰方向 bug 修复（双击对方只出「你碰了碰对方」、双击自己只出「我自己碰了碰我自己的」，AI 随机碰一碰留桩 maybeAiPatBack）；TTS 去本机 SAPI（聊天服务商自带 TTS 优先、云端自填后备，音色预设 alloy/nova 等 9 款）。
- **2026-12-13 2.1.0 正式版发布**：2.0.0-rc.1 + 构建二至七全部实测迭代（插件契约/覆盖安装/朋友圈/UI 八项/人设导入导出/上下文压缩/提示音/内存优化/打字速度三档/上下文自动测试器）收口发版。验证：276 vitest（47 文件）/ cargo 串行 162 / tsc 干净；build-release.ps1 出包 + 发布页 -Publish + GitHub Release v2.1.0（exe+sig+latest.json）+ 两仓库推送。
- **2026-12-12 2.0.0-rc.1 批次（TTS 语音线 + 瘦身 + 发版形态 + 推广素材）**：
  - 2.0 共识（grill 访谈锁定）：2.0.0 = 推广就绪 + TTS 语音线（默认 SAPI 开箱即用 + 可选云端外置自填 Key；点按朗读 + 自动朗读开关 + 每角色音色/语速）；NSIS + 便携 zip（数据共用 `%APPDATA%`）；流程 = 红线门禁 → 2.0.0-rc 小圈子内测 3–5 天 → 正式版；渠道国内垂直社区 + GitHub 同步；SmartScreen 文案引导不买证书。
  - 已落地：P0 内置表情 PNG 128 色量化（3,035,034→754,923 B，−75%）、P1 tokio features 收敛（bdf0971）；TTS 后端 `src-tauri/src/tts.rs` + `commands/tts.rs`（0172d3d）、前端 `lib/tts.ts` + TtsConfigFields 等（f67687c）；版本 bump 2.0.0-rc.1 + CHANGELOG/TEST_REPORT/INSTALL_AND_DATA/README/EVIDENCE/SIZE-AUDIT/PRESS-DRAFT 同步。
  - 出包实测（2026-12-12）：`Xuyu-Setup-2.0.0-rc.1.exe` **8.85 MiB（9,281,553 B）**、`Xuyu-Portable-2.0.0-rc.1.zip` 12.76 MiB，latest.json 已生成，归档于 `C:\Users\admin\Desktop\Moli安装包\`；构建后已按截断法清 cargo 缓存（释放 7.56 GB）。
  - 测试基线：**vitest 203（36 文件）/ cargo 串行 153**，tsc 干净；门禁全绿后出包。
- **2026-12-12 构建二（版本号不变，交付标准全量测试 + 插件契约扩展 + 美化插件包）**：
  - 任务A 全量测试 7 个 bug 全修复：①记忆分词碎片污染 mem 桶（`clean_captured`）②气泡 width 前端钳位 1~600 对齐 ③manifest-spec width 文档 ④EVIDENCE 插件数 ⑤违禁字眼元描述 ⑥调参面板字符图标红线（icon-pack-audit 拦截）⑦发布页 SHA256 公示与 Release 资产不一致（以实际资产重新生成发布页；updater 链路核验健康：latest.json 签名 == Release .sig）。详见 `docs/CHAT-TEST-REPORT.md` 第二轮章节。
  - 任务B 契约扩展（只增不改，四处同步）：`theme.json` 新增 `layout`（侧栏/间距/圆角/三档密度）、`components`（toolbar 5 槽 + actionRow 1 槽的显隐/顺序/大小/颜色/圆角）、`params`（≤16 条可调参数声明）；theme.rs 校验 + 4 个 Rust 回归、build-registry.ps1 / validate-plugin.ps1 同步、前端 pluginTheme.ts + pluginParams.ts + PluginParamPanel（滑杆/枚举/取色，settings.json `pluginParams` 持久化）。
  - 美化插件包「柔光主题」soft-glow-theme 1.0.0 入库并发布市场（https://xuyu.lxi.be/registry.json 8 个插件）：絮蓝柔光配色/雾蓝背景/九宫格气泡/Sora 字体/settle+soft+mist 动效/可调布局与按钮 + 10 项可视化参数；含 previews 图、market 卡片（registry 驱动）、参数自定义说明（包内 README）、许可出处清单（xiaxia-motion-library MIT 改编留注释；WCLab GPL 不取；dawnui PolyForm NC 只借鉴思路）。
  - 门禁：tsc exit 0、**vitest 223/223（37 文件）/ cargo 串行 159**（只增不减：+14 vitest、+5 rust）；build-release.ps1 出包归档（8.9MB exe + 便携 zip，缓存截断清理 8.05GB）；敏感扫描两仓库零命中；版本 2.0.0-rc.1 不变 → 不造 Release、仓库根 latest.json 不动（构建脚本会重写，已 git 还原）。

- **2026-12-12 构建三（版本号不变，用户实测反馈修复）**：
  - ①应用程序覆盖安装：`src-tauri/nsis/reinstall-overlay.nsh` 同版本分支把「选择页已跳过、$ReinstallSelection 为空/0」误判为用户选卸载，先跑旧卸载向导；改为同版本/升级/降级一律直接覆盖（仅 WiX 迁移与 `/UPDATE` 保留原语义）。
  - ②朋友圈发布「缺少参数 authorName」：`momentsStore.fetchList` 经 ipc-bridge 双重包裹 `{ params: { params: … } }`；改扁平传参，`moments.test.tsx` 断言按契约更正 + 补 `moments:delete` 用例。
  - ③朋友圈封面改版：右上角 `PlusIcon` 加号开合发布器（发布成功自动收起）、右下「名字+头像」上移 + 下方可编辑签名（`userProfile.signature` 纯增量字段，Rust `user_save_profile` 接受、空串清空）、封面背景改絮蓝 #5B6CE8 系柔光渐变；`commands_contract.rs` 新增签名回归用例。
  - 门禁：tsc exit 0、**vitest 226/226（37 文件）/ cargo 串行 160**（只增不减：+3 vitest、+1 rust）；详见 `docs/CHAT-TEST-REPORT.md` 第三轮章节（含决策记录）。

- **2026-12-12 构建四（版本号不变，UI/体验批量升级 8 项，验收包）**：
  - ①卸载确认框 bug：WebView2 下 `window.confirm` 恒返回 true（点取消也卸载），全仓 5 处替换为应用内 `ConfirmHost`/`confirmStore`（Promise 拿真实选择，Esc/遮罩=取消）；②「我的角色」「朋友圈」右上角补窗口按钮（共用 `WindowControls`）；③侧边栏头像 36→44px；④插件安装引信爆燃进度条（`FuseProgressBar`，改编自 xiaxia-motion-library 27-progress-fuse.js，MIT；installUrl 无进度事件→动画式伪进度）；⑤液态玻璃搜索按钮（输入工具栏搜索钮 + 搜索框胶囊，借鉴 interface-specimens p16 思路自写）；⑥朋友圈加号改液态玻璃形变菜单（`MorphMenu`，goo+弹簧，改编自 p14「最简形变菜单」，出处画心人 simot0etf；菜单含发动态/更换封面/恢复默认封面）；⑦默认主题灰白+浅蓝（`global.css :root`，dark/pink/插件主题不动）；⑧朋友圈封面背景自定义（kv `moments-cover-image`，可恢复默认）。
  - 门禁：tsc exit 0、**vitest 238/238（40 文件）/ cargo 串行 160**（只增不减：+12 vitest）；详见 `docs/CHAT-TEST-REPORT.md` 第四轮章节（含决策记录）。
  - 收尾按用户拍板「验收后再发版」：仅出本地安装包/便携包（`C:\Users\admin\Desktop\Moli安装包\` 构建四产物）交付实测，**不发 Release、不动发布页、仓库根 latest.json 已还原**；用户验收通过后再走完整发版链路。

- **2026-12-12 构建五（版本号不变，人设文件 + 上下文答疑 + 测试工具，验收包）**：
  - ①人设文件：角色详情「人设描述」导入 .md/.txt 整段替换（应用内确认框兜底）；「从人设导出补丁包」走既有 `plugin:create-local`+`plugin:export` 出 `.xuyu-plugin` prompt 包（补丁列表默认不勾选防与人设叠加），契约零改动。新增 `persona-file.test.tsx` 4 例。
  - ②上下文/记忆机制答疑写入 `docs/CHAT-TEST-REPORT.md` 第五轮章节：胶囊=全会话字符估算（非压缩态、非记忆层）；实际请求=人设+最近 20 条+记忆注入 ≤600；记忆三层 CoreAnchor/ActiveContext/EphemeralState 管衰减；无聊天自动压缩，只有截断+记忆蒸馏（raw 500 条滚动/命中 ≥3 生成摘要）；1M 累计不影响单请求，超窗报 context_length 无自动截断（建议 2.1 自适应丢条）；召回=关键词 0.5/余弦 1.5/重要度 0.1。
  - ③`tools/context-tester/` 独立图形测试器（PowerShell 5.1 WinForms+UIA，Run.bat 启动）：一行一题（txt/md，自动剥行首编号）逐题剪贴板粘贴+Enter 发送，智能等待（UIA 盯「发送」按钮可用态）/固定等待两模式，导出 Markdown 报告；样例 10 题；PS 5.1 坑：脚本已转 UTF-8 BOM（无 BOM 中文会乱码报语法错）。
  - 门禁：tsc exit 0、**vitest 242/242（41 文件）/ cargo 串行 160**（只增不减：+4 vitest）；同构建四「验收后再发版」，仅出本地包不发 Release。

- **2026-12-12 构建六（版本号不变，用户实测截图反馈 8 项 + 上下文压缩，验收包）**：
  - ①形变菜单 1:1 重写：`MorphMenu` 按 interface-specimens p14「最简形变菜单」原算法逐字移植（spring(t,k=190,c=15) + 形状 A→M→B 三段 lerpR + rAF 直写 DOM + goo 滤镜 + 内容 blur 渐入），修复加号消失（按钮图标移出 goo 滤镜层——滤镜会糊内容产生伪影）与"动效延迟变形"（CSS 关键帧近似换 rAF 弹簧管线）；出处画心人（simot0etf），许可允许学习/修改/商用、注明出处（文件头注释）。
  - ②搜索按钮液态玻璃**回退**：p16 无明确开源许可，1:1 复刻与红线冲突，按用户拍板"做不到就回退，少占点代码"还原标准按钮/输入框。
  - ③默认头像图标包化：`DefaultUser/DefaultBot/DefaultGroup` 三图标（gen-icons.js 生成，35 导出）；占位 emoji（👤🤖💬🌸/空）显示图标包默认头像（`ui/AvatarIcon.tsx`），自选 emoji/图片照常；7 处渲染点统一 flex 居中、点按去阴影；侧栏头像 44→48px。
  - ④上下文压缩：`lib/contextCompress.ts`（提取式摘要、保留最近 20 条、摘要 ≤8000 字符、kv `ctx-compressed-<角色id>` 持久化）；胶囊口径=压缩后有效占用（未压缩=全量旧口径）；胶囊旁「压缩上下文」按钮 + **达所选窗口上限自动压缩**；`buildHistory` 前置摘要条目随请求携带；不动记忆契约、不加 Rust 命令。
  - ⑤消息提示音：`assets/notify.mp3`（用户提供）回复到达播放；设置「消息提示音」开关持久化 settings.json（`soundEnabled`）。
  - ⑥运行内存优化：长会话一次渲染最近 200 条 + 「加载更早」分段加载（搜索跳旧消息自动扩窗）；图片 lazy/async 解码。
  - 门禁：tsc exit 0、**vitest 272/272（46 文件）/ cargo 串行全绿**（只增不减：+30 vitest）；构建五出包实测已完成（21:31 归档 Moli安装包，latest.json 已还原）；同前「验收后再发版」，仅出本地包不发 Release、不动发布页。

- **2026-12-11 交付项目优化 / 发布页更新 / 仓库美化 / SEO 提权四件套已完成（无版本变更，仅文档与站点）**：
  - ①README 重写（一句话定位 + 六徽章 + 四支柱表 + TOC + Mermaid 架构图 + 截图占位 + 快速开始 + 插件系统 + 数据目录 + FAQ + 英文段落 + Star History）；门面文件补齐（`CONTRIBUTING.md`、`.github/ISSUE_TEMPLATE/` bug/feature/config、PR 模板、`docs/GITHUB-SETUP.md`）；`docs/SIZE-AUDIT.md` 瘦身清单（P0 压缩内置表情 PNG 预计省 2MB+、P1 tokio feature 收敛、P2 主包代码分割、P3 仓库资产，不动主题/插件契约）；文档一致性（EVIDENCE 按 1.7.0 全进程树同口径复测：安装包 11.0MB≈Electron 1/8、冷启动 0.73s、私有内存 142MB、数据目录 27.7KB 起步；INSTALL_AND_DATA 路径改 `app.xuyu.desktop`；基线统一 193/35 + 134）。
  - ②`build-release-page.ps1` 模板 SEO 升级（title 35 字 / description 121 字 / keywords / canonical / OG+Twitter / JSON-LD SoftwareApplication 含 SHA256 / h1 唯一 + section/article / 全图 alt / 首屏图 eager）；`sitemap.xml` + `robots.txt` + `og.jpg`（1280×640）生成并发布 LXI，线上 meta/结构化数据已验证生效；market.html 同步补 meta/OG/JSON-LD。
  - ③GitHub About（description 中英关键词 + website xuyu.lxi.be）/ Topics（10 个）/ v1.7.0 Release 美化稿已通过 API 应用；社交预览图 `docs/social-preview-1280x640.jpg`（1280×640，絮蓝 #5B6CE8 + slogan「未若柳絮因风起」+ 四支柱图标）已生成，**待手动上传 Settings → Social preview**。
  - ④`docs/SEO.md` 体检报告（关键词矩阵 + 逐项现状/改动/验证 + GSC/Bing 提交步骤）。
  - 门禁：tsc exit 0、vitest 193/193（35 文件）、cargo 串行 134 passed，测试只增不减；敏感扫描两仓库通过（仅测试假密钥与脚本注释命中，人工复核无风险）；站点已发布、两仓库已推送。
- **v1.7.0 = 图标包全面替换 + 思考过程开关 + 头像点开角色详情**：功能图标统一取 lucide-static v1.88.0（`.icon-src/`，2506 SVG），`tmp/icon-pack-backup/gen-icons.js` 生成 `Icons.tsx`（29 导出），清掉 × / ··· / 🖼️ / ↻ / ▾ 字符图标（icon-pack-audit 回归用例守住）；设置 → 聊天显示新增「显示思考过程」开关（settings.json 持久化，关掉后气泡不再渲染 reasoning 块）；聊天标题栏头像 / 消息头像单击打开角色详情页（复用通讯录对象详情，返回按来处回聊天或通讯录），双击仍是碰一碰（220ms 延迟区分）。测试基线：**193 vitest（35 文件）/ 134 cargo（串行）**。
- **v1.6.1 = 思考模型渲染修复**：`reasoning_content` 全链路保留（router/chat_engine/chat.rs），气泡上方可折叠思考块（流式默认展开、结束收起）。
- **v1.6.0 = 朋友圈一期**：手动以「我」/角色身份发动态（文字 + 9 图）微信式时间线；内置表情换中文文件名素材（AI 识别 `[表情|名]`）；红包未拆不显示金额。
- **v1.5.x = 表情包系统 + 红包/转账**：贴纸上传打标检索（sticker-pack 插件子类型）、内置表情；红包（普通/拼手气）/转账、拆包留痕、虚拟零钱账本、新应用图标。
- **v1.4.2 = LXI 站点迁移 + 市场体验升级已完成**：插件市场主源切到 LXI 独立站 `https://xuyu.lxi.be/registry.json`，拉取/下载三级兜底（LXI → raw → GitHub Pages，静默降级）；registry 新增 `image` 字段（`previews/<id>.jpg` 由 build-registry 自动写入），应用内市场卡片带预览图 + 详情弹窗（大图/说明/色板/动效/安装入口）；网络错误提示友好化（一句话 + 重试按钮，原始错误收进「技术详情」）；分类 chip 选中态实心填充修复。官网两页改版：发布页（scripts/build-release-page.ps1 生成，渐变 Hero + 预览拼贴 + 插件图集 + 深色下载卡 SHA256 一键复制 + 更新日志时间线）、market.html（卡片封面 + 详情弹窗 + 三重镜像）。xuyu-plugins 走 `build-registry.ps1 -PublishLxi` / `publish-lxi.ps1`（SFTP，含 previews/）双同步（LXI + GitHub，CI 重建 dist/registry 会 push，rebase 时 registry.json 冲突以本地重建解决）。测试基线：**114 rust（串行）/ 147 vitest（26 文件）**，tsc 干净。
- **v1.4.1 = 主题预设包 + 主题动效规范已完成**：theme.json 新增 `motion` 字段（bubble-enter / toggle / background-flow / speed 四键白名单预设，只点名不写 CSS，旧包兼容；带 `minAppVersion: 1.4.1` 的动效主题旧版友好拒装），前端 `data-motion-*` + `styles/motion.css` 落地（气泡浮现 4 预设、开关微交互 5 预设、背景流光 4 预设，`prefers-reduced-motion` 守卫），registry `preview` 内嵌动效快照、装前预览同步演示。xuyu-plugins 新增 4 套官方主题预设（liquid-glass / jelly / paper-minimal / cyber-neon，各含 CSS 变量覆盖集 + 气泡九宫格 + 聊天背景 + OFL 字体 + 动效），Pages registry.json 已同步 8 个插件。动效气质参考 xiaxia-motion-library（MIT）第 25 期「一颗开关的 10 种性格」等，纯 CSS 重新演绎。测试基线：113 rust（串行）/ 143 vitest（26 文件）。
- **v1.4.0 = 分享包 + 碰一碰彩蛋已完成**：角色分享包 `.xuyu-share`（`store/share_pack.rs` 校验核心 + `character_share_export/import` 命令，字段白名单、绝不外带 provider/model/baseUrl/apiKey，zip-slip/超限/非法 mime 拒收；角色卡「分享」+ 页面「导入分享包」）；碰一碰彩蛋（双击头像对方碰回来 ~45%、掉稀有彩蛋 ~10%，纯本地 `lib/patEgg.ts` 可测）。附带插件市场源切换 GitHub Pages + raw 兜底（`PluginCenter.tsx` 双源）。
- **v1.2.0 = 「絮语 Xuyu」一次性品牌迁移已完成**：productName「絮语 Xuyu」、identifier `app.xuyu.desktop`（含 NSIS 数据移交 + `paths::migrate_from_legacy` 双保险）、仓库已改名 `ya-chang/xuyu`（旧链接 301）、插件包扩展名 `.xuyu-plugin`、上游 `ya-chang/Moli` 已归档。计划与风险表见 `docs/MIGRATION-PLAN.md`。
- **插件开发体验已完成**（xuyu-plugins 仓库）：`scripts/validate-plugin.ps1` 单插件校验 CLI（目录/成品包两用，含 zip-slip 检查）、`docs/DEVELOPING.md` 开发指南、官方示例插件（sunrise-theme / starry-night-theme / cloud-sprite-daily 等，2026-12-12 应用户决定移除 pep-talk-prompt / slow-warm-prompt 两个提示词包）+ 主题预设 4 个（见上）。registry 构建脚本为主题条目内嵌 preview 快照（色板+尺寸+动效）与预览图 image 字段。
- **证据资产已完成**：`docs/EVIDENCE.md` 四支柱实测对比数据页（2026-12-11 已按 1.7.0 同口径复测更新：安装包 11.0MB≈Electron 版 1/8、冷启动 0.73s、运行内存全进程树私有 142MB、数据目录 27.7KB 起步全本地、主题/插件市场能力清单，附复测方法）。
- 下一步：**本批次（11/12/13）已收口**：出包+便携 zip+发布页 v2.0.0-rc.1 已上线（https://xuyu.lxi.be/ ）、两仓库已推送、GitHub Release v2.0.0-rc.1 已附 exe+sig+latest.json+便携 zip（演示视频按用户指示取消，截图 2 张+发布稿 `docs/PRESS-DRAFT.md` 已交付）。剩余：①2.0.0-rc 小圈子内测 3–5 天；②正式版 2.0.0 推广（发布稿待用户审）；③用户手动：GitHub Social preview 上传、GSC/Bing 提交 sitemap。Windows-MCP（桌面自动化 MCP，uv 工具安装于 `~/.local/bin`）已装好可复用。

## 已经做完的（1.1.x）

- 插件系统：`src-tauri/src/plugin/`（mod / theme / prompt_pack）+ `commands/plugin.rs`
  - zip 安装、manifest 校验、zip-slip 与体积白名单、安装回滚
  - 主题包（变量白名单、气泡九宫格、背景、字体）、主题单选
  - 提示词包（单角色生效）、本地包导出
  - 卸载/禁用前检查角色引用
- 插件中心页：`components/plugins/PluginCenter.tsx`（已安装 / 市场两页签）、`PluginInstallDialog.tsx`
- 服务商外置基础：`router.rs` 改动 + token/context UI
- 提示词变量：`lib/promptVars.ts`、`lib/promptAssembly.ts`
- 测试：`plugin-center` / `plugin-prompt` / `plugin-store` / `plugin-theme`

## 共识清单执行进度

> 共识：定位「絮语 Xuyu —— 本地优先的开源 AI 陪伴桌面应用」，四支柱=高度自定义/轻量化/本地数据/插件市场；moli-upstream 冻结归档；1 月中旬前不做移动端。逐项落地中：

- ✅ ①默认市场源：`PluginCenter.tsx` DEFAULT_REGISTRY_URL → `https://ya-chang.github.io/xuyu-plugins/registry.json`（GitHub Pages 部署，raw.githubusercontent 自动兜底；社区仓库 `ya-chang/xuyu-plugins`，含 4 示例插件 + manifest 规范 + 校验 CLI + 开发指南 + registry 构建脚本 + CI）
- ✅ ②插件版本更新提示：`checkUpdates()` 打开即后台静默拉 registry；已装卡片有新版本显示「更新」按钮；市场卡按钮三态 安装/更新/重新安装 + 角标
- ✅ ③去微信化（v1.2.0 改名的前置）：
  - 「拍一拍」→「碰一碰」（UI 文案/后缀键名之外的全部展示与生成文案；`intent.rs` 的 `pat_target` 兼容旧「拍了拍」写法，历史数据不丢）
  - 「微信」字样全清（`APP_NAME`→「絮语」、persona 文案、CSS/TS 注释）；`data/characters/` 用户数据不动
  - 主色弃 `#07C160` → 絮语蓝紫 `#5B6CE8`（hover `#4A5AD4`；暗色 `#6C7BF0`；气泡 `#D8DFFB`/暗 `#414D9E`；链接蓝 `#4A6FE3`；在线点 `#34C759`），全部组件 CSS 回退值同步；主题预设「默认绿」→「絮蓝」
  - 红包默认祝福「恭喜发财」→「一点小心意」（红包功能保留，视觉本就是通用礼物卡）
- ✅ ④文档补账：CHANGELOG 补 [1.1.2]/[1.1.3]/[1.1.4]（1.1.0/1.1.1 为未单独发布的开发迭代，已在 1.1.2 说明）；README 重写去机翻乱码并新增插件系统章节；TEST_REPORT 更新 1.1.4 测试基线（104 rust / 124 vitest）；`docs/CROSS-PLATFORM.md` 跨平台技术验证笔记
- 验证：`tsc --noEmit` ✅、`npx vitest run` 24 文件/124 用例 ✅、`cargo test -- --test-threads=1` 104 全绿 ✅

## 已完成的 1.1.3 优化（已提交 9c09d75）

- 前端：`tokenUsage.formatTokensExact` 修复「114 / 128k」单位不一致 → 现显示 `≈114 / 128,000`（带千分位）；`InputArea` 历史 token 改用 `useMemo`，清掉无用 `void characterId` 与 `.catch` 缩进
- 后端：`router.rs` 空 apiKey 时不再发 `Authorization: Bearer ` 空头（与 provider probe/models 一致）；`chat.rs` 导出过滤碰一碰/表情/红包，不再导出 `[emoji:xxx]` 占位

## 已知欠账

1. ~~CHANGELOG 没有 1.1.0 / 1.1.1 / 1.1.2 的记录~~（已补，1.1.x 与 1.2.0~1.4.1 均有记录）。
2. ~~1.1.x 的测试基线未记录在 `TEST_REPORT.md`~~（已补，最新基线见 `TEST_REPORT.md` 头部：1.7.0 = 193 vitest / 134 cargo 串行）。
3. ~~`README.md` 与 `INSTALL_AND_DATA.md` 里可能还没有插件系统的说明~~（已补：README 重写含插件系统章节与数据目录说明，INSTALL_AND_DATA 数据布局含 plugins/stickers）。

## 下一步候选（按性价比）

1. 共识清单④起：跨平台技术验证笔记、CHANGELOG 1.1.x 补账、3 分钟演示动线素材
2. v1.2.0 改名迁移（一次性）：GitHub 仓库改名（REST API `PATCH /repos/ya-chang/moli-min`，旧链接自动重定向）、productName/appId、README/演示稿/发布页
3. 插件市场闭环打磨（70% 权重）：registry 实装验证、更新提示实测、更多社区插件

## 环境与命令

工程根：`C:\Users\admin\Desktop\moli\moli-min`（Windows，Tauri 2 + React + Vite）。

```powershell
npm run typecheck
npx vitest run
npm run build:renderer        # 注意：没有 npm run build

cd src-tauri
$env:CARGO_TARGET_DIR='D:\moli-cargo-target'
$env:PATH="C:\Users\admin\Desktop\moli\moli-min\src-tauri\.cargo\toolchain\bin;C:\Users\admin\.cargo\bin;" + $env:PATH
& 'C:\Users\admin\.cargo\bin\cargo.exe' test -- --test-threads=1
```

坑：

- cargo 不在默认 PATH，用绝对路径 `C:\Users\admin\.cargo\bin\cargo.exe`
- `cargo test` 前台会超时，必须后台跑 + 输出重定向到日志文件
- 契约测试共享全局 `paths::base()`，**必须串行**（`-- --test-threads=1`）
- 每次构建完清缓存：`pwsh -NoProfile -File scripts/clean-target.ps1 -Target 'D:\moli-cargo-target'`
- 打包：`pwsh -NoProfile -File scripts/build-release.ps1`（归档到 `C:\Users\admin\Desktop\Moli安装包`、刷新 latest.json、自动清缓存）
- 版本：`node scripts/bump-version.js src-tauri/tauri.conf.json package.json <版本>`

## 硬约束

- 不递归删目录、不用通配符删除
- 不动 `knowledge` 与 `data/` 目录
- Git 提交前不要 push 未经确认的内容；发布等用户明确指令
- 数据目录 `%APPDATA%\app.xuyu.desktop\`（1.2.0 起；旧 `com.moli.min` 会自动迁移）

## 文档索引

| 文件 | 用途 |
| --- | --- |
| `PROMPT-1.1.0-plugin-system.md` | 1.1.0 插件系统的任务书（已完成，留作设计依据） |
| `CHANGELOG.md` | 版本变更，缺 1.1.x |
| `TEST_REPORT.md` | 测试基线，停在 1.0.9 |
| `AUDIT-2026-12-08-round3.md` | 第三轮审计（存储/头像/交互） |
| `ACCEPTANCE.md` | 验收清单 |
| `INSTALL_AND_DATA.md` | 安装与数据目录说明 |
| `ROLLBACK.md` | 回滚 |
