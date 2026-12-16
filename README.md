# 絮语 Xuyu

> **絮语 Xuyu —— 本地优先的开源 AI 陪伴桌面应用。** 一款轻量的开源 AI 桌面软件 / Windows AI 聊天客户端：聊天记录与角色数据都留在本地、不上传云端，内置插件市场（主题美化包 / 提示词能力包），支持 AI 角色扮演对话，基于 Tauri 2 构建，安装包约 9 MB。

[![Release](https://img.shields.io/github/v/release/ya-chang/xuyu?color=5B6CE8&label=Release)](https://github.com/ya-chang/xuyu/releases)
[![Downloads](https://img.shields.io/github/downloads/ya-chang/xuyu/total?color=5B6CE8&label=Downloads)](https://github.com/ya-chang/xuyu/releases)
[![License](https://img.shields.io/badge/license-MIT-5B6CE8)](./LICENSE)
[![Tests](https://img.shields.io/badge/tests-309%20vitest%20%C2%B7%2051%20files-22C55E)](./TEST_REPORT.md)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-8B5CF6)](https://xuyu.lxi.be/)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB)](https://tauri.app/)

**官网发布页**：[https://xuyu.lxi.be/](https://xuyu.lxi.be/) ｜ **插件市场**：[https://xuyu.lxi.be/market.html](https://xuyu.lxi.be/market.html) ｜ **插件社区仓库**：[ya-chang/xuyu-plugins](https://github.com/ya-chang/xuyu-plugins)

> English summary: **Xuyu (絮语)** is a **local-first, open-source AI companion desktop app** for Windows — a lightweight AI chat client built with Tauri 2. All characters, chat history and settings stay **100% on your device** (no account, no cloud upload), and a built-in **plugin market** offers theme packs & prompt packs for deep customization. Download: [Releases](https://github.com/ya-chang/xuyu/releases) · Website: [xuyu.lxi.be](https://xuyu.lxi.be/).

---

## 目录

- [核心特性（四支柱）](#核心特性四支柱)
- [截图](#截图)
- [快速开始](#快速开始)
- [架构总览](#架构总览)
- [插件系统](#插件系统112-起)
- [数据目录（本地数据）](#数据目录本地数据)
- [轻量化实测](#轻量化实测)
- [打包与发布](#打包与发布windows)
- [自动更新（Tauri Updater）](#自动更新tauri-updater)
- [FAQ](#faq)
- [贡献指南](#贡献指南)
- [文档索引](#文档索引)
- [License](#license)

## 核心特性（四支柱）

| 支柱 | 说明 | 实测数据 |
|---|---|---|
| 🎨 **高度自定义** | 主题美化包（16 色 + 3 尺寸 + 气泡九宫格 + 背景 + 字体 + 动效）、提示词能力包（人格补丁按角色生效）、角色分享包 `.xuyu-share`；装前可「试一试」实时预览 | 一个主题包 = 16 色 + 3 尺寸 + 气泡 + 背景 + 字体 |
| ⚡ **轻量化** | Tauri 2（Rust + WebView2）原生实现，无 Electron 运行时；启动快、体积小 | 安装包约 **9 MB**；冷启动 0.73 s（实测） |
| 🔒 **本地数据** | 零账户、零上传：角色、聊天记录、记忆、配置全部落在 `%APPDATA%\app.xuyu.desktop`，卸载重装数据不丢 | 数据目录 **27.7 KB** 起步，全部用户数据 |
| 🧩 **插件市场** | 开放 registry 清单 + 社区仓库 PR/CI 全自动发布；主题 / 提示词 / 表情包三类插件，应用内市场一键安装、后台静默检查更新 | 官方示例 9 个，含规范、校验 CLI、开发指南三件套 |

> 实测口径与复测方法见 [`docs/EVIDENCE.md`](./docs/EVIDENCE.md)（四支柱对比数据页），宣传引用请以该页为准。

## 截图

> 📸 **截图占位**（待补真机截图：建议 1280×800 窗口 + 2 倍图；当前发布页主题图为插画示意，非软件截图）

| 聊天主界面（消息小喇叭 = 点按朗读） | 朋友圈 |
|---|---|
| *（待补图）* | *（待补图）* |

## 快速开始

### 环境要求

- **Node.js** 22.x（实测 v22.23.4 / npm 10.9.9，需支持 ESM 与 `import.meta`）
- **Rust**：rustup stable，目标三元组 `x86_64-pc-windows-gnu`；链接器 / ar / dlltool 随项目放在 `src-tauri/.cargo/toolchain/bin/`，无需安装 MSVC
- **WebView2 运行时**：Windows 需已装 Microsoft Edge WebView2 Runtime（实测 158.0.470.61）；缺失时报 `0x80040c01`，可装微软官方 Evergreen Bootstrapper
- **Windows x64**：当前仅 Windows 目标（macOS / Linux 规划见 [`docs/CROSS-PLATFORM.md`](./docs/CROSS-PLATFORM.md)）

### 首次配置工具链

`src-tauri/.cargo/config.toml` 的 linker/ar 走相对路径，但 `windows-sys`、`parking_lot_core` 等 crate 的 build script 按 PATH 查找 `dlltool.exe` / `windres.exe`，因此必须把工具链 bin 落到真实用户 PATH。项目根目录执行（幂等）：

```bat
setup-toolchain.bat
```

运行后**重开终端 / IDE** 继承新 PATH。不想重开时手动注入：

```bash
export PATH="/c/Users/admin/.cargo/bin:/c/Users/admin/Desktop/moli/moli-min/src-tauri/.cargo/toolchain/bin:$PATH"
```

### 开发与构建

```bash
npm install                     # 安装前端依赖
npm run dev:vite                # 仅启动 Vite 渲染进程（http://localhost:5173）
npm run build:renderer          # 构建前端到 out/renderer/
npm run typecheck               # TypeScript 全量类型检查
npm run test                    # vitest 全量前端测试
npm run tauri dev               # Vite + Tauri 联合开发
npm run tauri build             # 构建 Release 并产出 msi / nsis 安装包
```

Rust 侧（`src-tauri/` 目录，需先注入 PATH）：

```bash
cargo check
cargo test -- --test-threads=1  # 全量测试（契约测试共享临时目录，必须串行）
```

### 测试基线

**314 vitest（51 文件）/ cargo 串行全绿 / `tsc --noEmit` exit 0**（2.2.13）。明细与历史基线以 [`TEST_REPORT.md`](./TEST_REPORT.md) 实测为准。

## 架构总览

```mermaid
flowchart LR
    subgraph UI["WebView2 前端（React 19 + TS + Vite）"]
        A[聊天 / 通讯录 / 朋友圈] --> B[Zustand stores]
        B --> C[Tauri IPC invoke]
    end
    subgraph CORE["Rust 后端（Tauri 2）"]
        C --> D[commands\nchat / character / plugin / ...]
        D --> E[engine\nrouter / sampling / quality / intent]
        D --> F[plugin\ntheme / prompt_pack / sticker_pack]
        D --> G[store\n本地 JSON 存取]
    end
    G --> H[("%APPDATA%\app.xuyu.desktop")]
    F --> I[".xuyu-plugin 插件包"]
    UI -.registry.json.-> J[(插件市场\nxuyu.lxi.be)]
```

<details>
<summary><b>目录结构</b>（点击展开）</summary>

```
moli-min/
├── src/
│   ├── renderer/              # React 前端（components / hooks / stores / services / styles / public）
│   └── shared/                # 前后端共享类型与常量
├── src-tauri/
│   ├── src/
│   │   ├── commands/          # Tauri commands（chat / character / settings / avatar / extra / plugin）
│   │   ├── engine/            # 对话引擎：router / sampling / quality / humanizer / intent / splitter / stubs
│   │   ├── plugin/            # 插件系统：主题包 / 提示词包 / 表情包 / manifest 校验
│   │   ├── store/             # 本地 JSON 存储与角色/模型数据结构
│   │   ├── lib.rs             # Tauri 应用装配与命令注册
│   │   └── main.rs            # 入口
│   ├── .cargo/
│   │   ├── config.toml        # GNU 目标 + 相对路径 linker/ar
│   │   └── toolchain/bin/     # 随项目 llvm-mingw ucrt 工具链（约 738 MB，不入库）
│   ├── icons/                 # 32/128/256/1024 PNG 与多尺寸 ico（.icon-src + gen-icons.js 生成 Icons.tsx）
│   ├── capabilities/          # Tauri 权限声明
│   └── tauri.conf.json        # 窗口 / CSP / bundle 配置
├── out/renderer/              # 前端构建产物（tauri.conf.json 的 frontendDist）
├── data/                      # 运行时生成：角色配置 / 消息 / KV / 日志
├── docs/                      # 开发文档、EVIDENCE 实测数据、SEO 报告、发布页源
├── scripts/                   # bump-version / build-release / build-release-page / clean-target 等
├── setup-toolchain.bat        # 工具链 PATH 初始化
└── vite.config.ts             # 前端构建配置（outDir = out/renderer）
```

</details>

## 插件系统（1.1.2 起）

四支柱之一。后端 `src-tauri/src/plugin/`（theme / prompt_pack / sticker_pack / mod）+ `commands/plugin.rs`，前端 `components/plugins/`（插件中心 + 安装对话框）：

- **插件包**：`.xuyu-plugin`（zip）+ `plugin.json` manifest 校验；安装带 zip-slip 与体积防护、失败回滚。
- **主题包**：CSS 变量白名单、气泡九宫格、聊天背景、字体、动效白名单；主题单选（启用一个停用其他）。
- **提示词包**：单角色生效（人格补丁可排序），可导出本地包。
- **表情包 / 贴纸**：sticker-pack 插件子类型，上传打标检索；内置表情 AI 可识别 `[表情|名]` 标记。
- **插件市场**：主源为官网 [`xuyu.lxi.be`](https://xuyu.lxi.be/market.html) 的 `registry.json`（国内可达性好），拉取/下载失败自动静默降级 raw → GitHub Pages 兜底；打开插件中心即后台静默检查更新，已装插件有新版本提供「更新」。
- **提交 / 审核 / 发布**：全部在社区仓库 [`ya-chang/xuyu-plugins`](https://github.com/ya-chang/xuyu-plugins)（PR + CI 校验），主程序只读清单。仓库含 manifest 规范 `docs/manifest-spec.md`、单插件校验 CLI `validate-plugin.ps1`、开发指南 `docs/DEVELOPING.md` 与官方示例插件。

## 数据目录（本地数据）

数据全部落在 `%APPDATA%\app.xuyu.desktop`，**无云端账户体系**：

```
avatars/    角色头像
characters/ 角色配置（人设、提示词、人格补丁引用）
emotions/   表情包
global/     全局设置（主题、服务商配置等）
memory/     记忆数据
messages/   聊天记录
plugins/    已安装插件（.xuyu-plugin 解包）
```

- 覆盖安装 / 卸载重装数据不丢；1.2.0 品牌迁移自动从旧目录（`com.moli.min`）移交，带幂等标记。
- 覆盖安装、卸载与数据继承的完整实测见 [`INSTALL_AND_DATA.md`](./INSTALL_AND_DATA.md)。

## 轻量化实测

与上游 Moli（Electron 33 完整版）同机对比，完整口径与复测命令见 [`docs/EVIDENCE.md`](./docs/EVIDENCE.md)：

| 指标 | 絮语 Xuyu（Tauri 2） | Moli（Electron 33） |
|---|---|---|
| 安装包 | **9.0 MB**（2.2.12） | 88.8 MB |
| 冷启动 | **0.73 s**（3 次取代表值） | 1.6 s |
| 运行内存（全进程树私有） | ≈142 MB（7 进程） | ≈151.5 MB（4 进程） |
| 数据目录 | 27.7 KB 起步（全本地） | — |

## 打包（Windows）

`bundle.targets` = `["msi", "nsis"]`。日常发布用一键脚本（签名构建 + 归档 + latest.json + 自动清 cargo 缓存）：

```powershell
node scripts/bump-version.js src-tauri/tauri.conf.json package.json patch
pwsh scripts/build-release.ps1
```

产物：`Xuyu-Setup-<版本>.exe`（NSIS，带 updater 签名约 9 MB）+ `.sig`。NSIS 手动等价命令与 `NSIS_PATH` 注意事项（必须指向 `NSIS-3.13/Bin`）见 [`CHANGELOG.md`](./CHANGELOG.md) 与 `scripts/build-release.ps1` 头注释；MSI 需本机可下载 WiX 3.14（或预装后加入 PATH）。

> 完整发版链路：`tsc + vitest + cargo 全绿 → build-release.ps1 出包 → build-release-page.ps1 -Publish 发布页 → 敏感扫描 → git 推送两仓库 → GitHub Release 附 exe+sig+latest.json → clean-target.ps1 截断法清 cargo 缓存`。

## 自动更新（Tauri Updater）

官方 updater：客户端 `check()` → 端点返回 `latest.json` 清单 → 校验 `.sig` → 下载安装 → 重启生效（自更新，非热替换）。端点：

```
https://raw.githubusercontent.com/ya-chang/xuyu/main/latest.json
```

- 客户端生产包启动 5 秒后静默「只检查」，弹窗由用户决定「稍后再说 / 立即更新」。
- 清单由 `scripts/make-latest-json.js` 生成，`url` 指向 GitHub Release 资产；无新版本返回 204。
- **密钥**：私钥 `C:\Users\admin\.tauri\moli-min.key`（绝不提交、绝不外发），密码在 `tmp/updater-backup/`；丢失后已发布用户将收不到有效更新。

## FAQ

**Q：我的聊天记录会上传吗？**
不会。零账户、零上传，所有数据（角色 / 消息 / 记忆 / 配置）只写本地 `%APPDATA%\app.xuyu.desktop`；仅对话时按你自己配置的模型 API 地址发出请求。

**Q：卸载会丢数据吗？**
默认不丢。卸载不勾选「删除应用数据」时 Roaming 数据原样保留，重装自动继承；覆盖安装由 Tauri 内置保护，绝不删数据。详见 [`INSTALL_AND_DATA.md`](./INSTALL_AND_DATA.md)。

**Q：安装包为什么这么小？**
Tauri 2 用系统 WebView2 替代 Electron 运行时，不随包分发浏览器内核；9 MB 主要是应用本体与内置表情资源。实测对比见 [`docs/EVIDENCE.md`](./docs/EVIDENCE.md)。

**Q：支持 macOS / Linux 吗？**
当前仅 Windows x64；跨平台技术验证笔记见 [`docs/CROSS-PLATFORM.md`](./docs/CROSS-PLATFORM.md)。

**Q：插件从哪里来？安全吗？**
插件市场主源是官网 registry（`xuyu.lxi.be`），提交审核走社区仓库 PR + CI；主题包只允许 CSS 数据值白名单（`url(` / `javascript:` / `expression` 等双重拒绝），安装带 zip-slip 与体积防护。

**Q：模型 API Key 会被打包进分享包吗？**
不会。角色分享包 `.xuyu-share` 字段白名单，绝不外带 provider / model / baseUrl / apiKey。

**Q：哪些系统是空桩？**
`learning`、`knowledge`、`filter`、`music`、`consciousness`、`tts`、`social` 等 12 个系统在 `stubs.rs` 中仅保留类型与 trait 默认实现（接口占位），启用时替换对应 impl 即可，`chat_engine.rs` 无需改动；`memory`（NMAFC 三层衰减记忆）与 `emotion`（11 维情感状态机）已是实装系统。1.0.2 已移除 vision 与 proactive 两项。

## 贡献指南

欢迎 Issue 与 PR！请先读 [`CONTRIBUTING.md`](./CONTRIBUTING.md)（开发环境、测试要求、提交规范）；bug / 需求请用 [.github/ISSUE_TEMPLATE](./.github/ISSUE_TEMPLATE) 模板。插件提交请到 [`ya-chang/xuyu-plugins`](https://github.com/ya-chang/xuyu-plugins)。

## 社区与链接

- 🌐 官网发布页：[xuyu.lxi.be](https://xuyu.lxi.be/)（含下载、SHA256 公示、更新日志）
- 🧩 插件市场：[xuyu.lxi.be/market.html](https://xuyu.lxi.be/market.html)
- 📦 Release 与下载：[github.com/ya-chang/xuyu/releases](https://github.com/ya-chang/xuyu/releases)
- 📈 Star History：

[![Star History Chart](https://api.star-history.com/svg?repos=ya-chang/xuyu&type=Date)](https://star-history.com/#ya-chang/xuyu&Date)

## 文档索引

| 文档 | 内容 |
|---|---|
| [`docs/EVIDENCE.md`](./docs/EVIDENCE.md) | 四支柱实测对比数据页（演示 / 宣传引用口径） |
| [`INSTALL_AND_DATA.md`](./INSTALL_AND_DATA.md) | 覆盖安装 / 卸载 / 数据继承实测 |
| [`TEST_REPORT.md`](./TEST_REPORT.md) | 测试基线与明细 |
| [`CHANGELOG.md`](./CHANGELOG.md) | 各版本变更记录 |
| [`ROLLBACK.md`](./ROLLBACK.md) | 备份位置与回滚步骤（`tmp/` 各轮备份） |
| [`docs/SEO.md`](./docs/SEO.md) | 站点 SEO 体检报告 |
| [`docs/GITHUB-SETUP.md`](./docs/GITHUB-SETUP.md) | GitHub About / Topics / 社交预览图 / Release 文案 |
| [`docs/CROSS-PLATFORM.md`](./docs/CROSS-PLATFORM.md) | 跨平台技术验证笔记 |

## License

[MIT](./LICENSE) © Xuyu
