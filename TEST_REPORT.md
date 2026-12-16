# moli-min 1.0 上线前测试报告

> **最新基线（2026-12-16，2.2.13）**：cargo test 串行（`--test-threads=1`）**166 passed**（129 lib + 3 audit + 16 commands + 6 concurrency + 12 engine）；vitest **314/314（51 文件）**；`tsc --noEmit` exit 0。覆盖至 2.2.13 删除两档（仅隐藏/彻底删除/恢复，chatStore-hide 11 用例）、删除消息退出 AI 上下文、空响应显式报错（router 去兜底台词）。明细见 CHANGELOG `[2.2.13]`。
> **历史基线（2026-12-12，2.0.0-rc.1）**：cargo test 串行（`--test-threads=1`）**153 passed**（117 lib + 3 audit + 15 commands + 6 concurrency + 12 engine）；vitest **203/203（36 文件）**；`tsc --noEmit` exit 0。覆盖至 2.0 TTS 语音线（tts 服务/命令 16 用例、tts-lib 10 用例、角色 tts 字段与分享包防泄漏 3 用例）、表情 PNG 量化与 tokio 收敛（回归靠全量）。明细见 CHANGELOG `[2.0.0-rc.1]`。

> **1.7.0 基线（2026-12-11，1.7.0）**：cargo test 串行（`--test-threads=1`）**134 passed**（98 lib + 3 audit + 15 commands + 6 concurrency + 12 engine）；vitest **193/193（35 文件）**；`tsc --noEmit` exit 0。覆盖至 1.7.0 图标包统一（icon-pack-audit 3 用例）、思考过程开关（thinking-toggle + reasoning 渲染开关用例）、头像点开角色详情（avatar-detail 5 用例）。明细见 CHANGELOG `[1.7.0]`。

> **1.6.1 基线（2026-12-11，1.6.1）**：cargo test 串行 **132 passed**；vitest **180/180（31 文件）**；`tsc --noEmit` exit 0。覆盖 reasoning_content 思考过程渲染（reasoning-render 3 用例）。明细见 CHANGELOG `[1.6.1]`。

> **历史基线（2026-12-09，1.4.1）**：cargo test 串行（`--test-threads=1`）**113 passed**；vitest **143/143（26 文件）**；`tsc --noEmit` exit 0。覆盖至 1.4.1 主题动效规范（`motion` 白名单校验 1 rust + 5 vitest 用例）。明细见 CHANGELOG `[1.4.1]`。
>
> **1.1.4 基线（2026-12-09，1.1.4）**：cargo test 串行（`--test-threads=1`）**104 passed**（68 lib + 3 audit + 15 commands + 6 concurrency + 12 engine）；vitest **124/124（24 文件）**；`tsc --noEmit` exit 0。覆盖 1.1.2 插件系统、1.1.3 token/上下文显示统一与导出过滤、1.1.4 去微信化（碰一碰改名含旧写法兼容用例、品牌色 token）与插件市场更新提示。明细见 CHANGELOG `[1.1.2]`~`[1.1.4]`。
>
> **1.0.9 基线（2026-12-08 第三轮审计 + 角色详情编辑）**：cargo test 串行 **90 passed**（54 lib + 3 audit + 15 commands + 12 engine + 6 concurrency）；vitest **82/82（17 文件）**；typecheck / build:renderer exit 0。明细见 `AUDIT-2026-12-08-round3.md` 与 CHANGELOG `[1.0.9]`。

> **1.0.5 增补（2026-12-08）**：六视觉标本落地 + 设置面板拖动修复。验收实测：
> - `npm run typecheck`：exit 0
> - `npm run test`：**72/72 通过**（9 个测试文件；原 45 + 新增 27 = settings-panel-drag 5 + specimens-motion 22）
> - `npm run build:renderer`：exit 0（103 modules，index-SSAnwTVm.js 359.49 kB / index-8p33v-ki.css 68.74 kB）
> - 静态审计：无新增 npm 依赖、无外部字体/CDN/图片、reduced-motion 全模块守卫、rAF idle 停止、timer 代次编号。
> - 以下 1.0.4 历史记录保留原样，代表当时基线。

执行时间：2026-12-07 22:37–22:55（GMT+8）
工作目录：`C:/Users/admin/Desktop/moli/moli-min`
版本：package.json / tauri.conf.json / Cargo.toml 均为 1.0.4，identifier `com.moli.min`
原则：只加测试与工程配置，不改产品代码；所有改动先备份到 `tmp/testing-backup/`。

---

## 0. 基线核准（与需求给出的数字不一致，以实测为准）

| 项 | 需求描述 | 开工前实测 | 结论 |
|---|---|---|---|
| `cargo test` | 42 passed / 0 failed | **41 passed / 1 failed** | 不符 |
| 失败用例 | 无 | `engine::emotion::tests::trait_entry_uses_local_recognition_not_learning_stub` | 时间依赖缺陷 |
| 前端测试 | 零 | 4 个测试文件 / vitest | 本次新增 |
| CI / .gitignore | 无 | 无 | 本次新增 |

失败根因：`EmotionStub::process_message` 内部调用 `process_message_local`（用 `Utc::now()`），而该用例把 `last_interaction` 固定为 `2026-12-07T12:00:00Z`。当前 UTC 已过 14:00，沉默 >120 分钟惩罚使 `sadness` 由 10+5=15 变为 10+5+2=17，断言失败。该用例每天北京时间 22:00 之后必失败，属于产品测试代码问题；1.0.2 已改为 `emotion_at(&base, "trait", Utc::now())` 消除时间依赖，1.0.3 串行全量复验通过。

## 1. 后端测试（Rust）

### 1.1 执行命令

```bash
cd C:/Users/admin/Desktop/moli/moli-min
export PATH="/c/Users/admin/.cargo/bin:/c/Users/admin/Desktop/moli/moli-min/src-tauri/.cargo/toolchain/bin:$PATH"
export CARGO_TARGET_DIR="D:/moli-cargo-target"   # C 盘空间不足，构建目标改到 D 盘
cargo test --manifest-path src-tauri/Cargo.toml --lib
cargo test --manifest-path src-tauri/Cargo.toml --test commands_contract
cargo test --manifest-path src-tauri/Cargo.toml --test engine_contract
cargo test --manifest-path src-tauri/Cargo.toml --test concurrency_contract
```

### 1.2 结果

| 层 | 用例数 | 通过 | 失败 | 通过率 |
|---|---:|---:|---:|---:|
| lib 单元测试（原有） | 42 | 41 | 1 | 97.6% |
| `commands_contract`（新增） | 12 | 12 | 0 | 100% |
| `engine_contract`（新增） | 12 | 12 | 0 | 100% |
| `concurrency_contract`（新增） | 4 | 4 | 0 | 100% |
| **新增合计** | **28** | **28** | **0** | **100%** |

日志：`tmp/cargo-full3.log`、`tmp/cargo-commands_contract.log`、`tmp/cargo-engine_contract2.log`、`tmp/cargo-concurrency_contract.log`。

### 1.3 新增覆盖明细

- `commands/character.rs`：list/create/switch/update/delete/active 正常流与错误分支；空名称与重名现状特性；`safe_id` 中文折叠碰撞；删除当前角色后 active=null；8 线程并发创建一致性。
- `commands/settings.rs`：settings 往返、缺字段处理、损坏 JSON 回退 Null、非对象 patch 拒绝、KV 键越界不落盘为文件、userProfile 往返。
- `commands/avatar.rs`：png/jpeg base64 往返、非法 dataUrl、非法 base64、10 MiB+1 超大图、父目录不存在的穿越路径被拒、缺失头像。
- `commands/extra.rs`：emoji 配置默认值/更新/读取、通知设置持久化、clicked/hidden 返回。
- `engine/stubs.rs`：14 个桩默认方法调用不 panic；memory/emotion 真实现角色隔离。
- 六条 bug 回归：时钟跨轮转单调、豆包三态机与 hint 跨重启、共情 hint 进 system prompt、摘要全量注入、情感原子写无临时文件残留、relevant 单条截断不超 120 字符且不丢命中。
- 流式链路：SSE 分片保序、END 最后、残留先 flush、multipart 保序、接收端断开不 panic。
- 并发：RwLock 多写多读无损、原子写无半截 JSON、双角色不串状态、`paths::init` 并发安全。

### 1.4 失败详情（唯一失败项）

```text
---- engine::emotion::tests::trait_entry_uses_local_recognition_not_learning_stub stdout ----
assertion `left == right` failed
  left: 17.0
 right: 15.0
src\engine\emotion\tests.rs:460:5
```

根因见 §0。修复建议（超出本次边界，未执行）：把断言改为相对基线断言，或在测试中把当前时间注入为固定 `now`。

## 2. 前端测试（vitest）

### 2.1 执行命令

```bash
npm ci                    # CI 环境
npm run test              # vitest run
npm run test:coverage     # vitest + V8 覆盖率报告
npm run typecheck
npm run build:renderer
```

### 2.2 结果

| 项 | 结果 |
|---|---|
| vitest | **45/45 通过**（7 个测试文件） |
| typecheck | exit 0 |
| build:renderer | exit 0 |

日志：`tmp/update-full-test.log`、`tmp/update-typecheck.log`、`tmp/update-build.log`。累计新增 10 条用例：3 条 P1 跨角色数据流回归、1 条焦点环 CSS 回归、1 条角色配置空 catch 回归、5 条更新提示（只检查不安装、入口不自动检查、弹窗展示/稍后/立即更新/无更新不渲染）。

### 2.3 覆盖明细

- `ipc-bridge.test.ts`：18 个声明通道（17 个可 invoke + `chat:chunk` 事件通道）、`:`/`-`→`_` 映射、`user:loadProfile/saveProfile` 的 snake_case 覆盖、`:params` 扁平参数、`settings:update`/`kv:set` 具名参数、结果包壳、错误分支、fire-and-forget、事件 on/off 与先 off 后 on、三个窗口按钮。
- `stores.test.ts`：uiStore 视图切换、contactStore 选中态、chatListStore 会话增删去重、未读/头像版本更新。
- `components-character.test.tsx`：空列表、多角色高亮、切换、新建完整参数、删除二次确认。
- `components-chat.test.tsx`：InputArea 发送/禁用/Shift+Enter/历史按钮、TitleBar 三按钮与拖动标记、ChatWindow 60px 行高虚拟滚动占位。

### 2.4 覆盖率

总体 **70.71%**（73150/103447 bytes，V8 执行区间口径）。报告：`coverage/coverage.txt`、`coverage/index.html`、`coverage/coverage-summary.json`、`coverage/vitest-results.json`；采集日志 `tmp/update-coverage.log`。新增 `UpdateDialog.tsx` 后总体覆盖率略降，属新增 UI 分支未被全部执行。

覆盖率实现：`scripts/coverage.mjs` 通过 `NODE_V8_COVERAGE` 采集 V8 区间，按边界切段取最内层计数汇总，**未引入第 4 个 npm 依赖**。

### 2.5 覆盖缺口（未覆盖/低覆盖组件）

| 文件 | 覆盖率 | 说明 |
|---|---:|---|
| `components/chat/InputArea.tsx` | 43.85% | 图片选择/FileReader/大图提示未测 |
| `components/chat/SearchBar.tsx` | 43.16% | 搜索与跳转高亮未测 |
| `components/layout/TitleBar.tsx` | 53.94% | 菜单、头像上传、拍一拍后缀未测；视觉开关已在 1.0.2 移除 |
| `components/layout/ChatWindow.tsx` | 61.35% | 引用/拍一拍/删除模式/搜索跳转未测 |
| `components/icons/Icons.tsx` | 55.58% | 仅测到被引用图标 |
| `stores/chatStore.ts` | 低 | 225 行，仅通过 ChatWindow 间接加载 |
| `stores/userStore.ts` | 低 | 未写专项用例 |
| `ipc/storage.ts` | 73.65% | 异常分支未测 |

## 3. 人工验收

见 `ACCEPTANCE.md`。证据目录 `tmp/acceptance-evidence/`，16 条自动检查全部 PASS；GUI 目视动作逐项列出。

## 4. CI 与工程配置

- `.github/workflows/ci.yml`：npm ci → typecheck → vitest + coverage → build:renderer → cargo test → tauri build --bundles nsis。私钥与密码来自 GitHub Secrets，不写仓库。
- `.gitignore`：排除 `node_modules/`、`src-tauri/target/`、`out/`、`tmp/`、`*.key`、`*updater-password*`、`.env` 及 `coverage/`。
- `git status --ignored` 验证：使用临时 bare 仓库（`tmp/testing-backup/ignore-git`）避免在项目内创建 `.git`；结果 `!! node_modules/`、`!! out/`、`!! tmp/`、`!! coverage/`、`!! src-tauri/gen/`，未跟踪列表中无 `*.key`/`*password*`/`.env`。
- README：第 57 行测试数量改为以 TEST_REPORT 为准；第 174 行占位地址改为真实部署步骤；产物文件名 0.1.0 → 0.1.2。

## 5. 签名 NSIS 构建

```bash
export NSIS_PATH="/c/Users/admin/AppData/Local/tauri/NSIS-3.13/Bin"
export TAURI_SIGNING_PRIVATE_KEY="C:/Users/admin/.tauri/moli-min.key"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat tmp/updater-backup/updater-password.txt)"
export CARGO_TARGET_DIR="D:/moli-cargo-target"
npm run tauri build -- --bundles nsis
```

实测结果：**exit 0**。产物 `D:/moli-cargo-target/x86_64-pc-windows-gnu/release/bundle/nsis/Moli Min_1.0.4_x64-setup.exe`（6.79 MiB）与同名 `.sig` 均已生成；日志 `tmp/build-1.0.4.log`。

```text
Finished 1 bundle at:
  D:\moli-cargo-target\x86_64-pc-windows-gnu\release\bundle\nsis\Moli Min_1.0.4_x64-setup.exe (6.79 MiB)
Finished 1 updater signature at:
  D:\moli-cargo-target\x86_64-pc-windows-gnu\release\bundle\nsis\Moli Min_1.0.4_x64-setup.exe.sig
```

已归档到 `C:\Users\admin\Desktop\Moli安装包\Moli-Setup-1.0.4.exe` 与同名 `.sig`，SHA-256 `ed6bccf07df1aa78865d50a31083ad4a07f01ff9f8d2eb5b1d5228a84101b500`，与构建产物逐字节一致。仓库根目录 `latest.json` 已生成，`url` 指向 `https://github.com/ya-chang/moli-min/releases/download/v1.0.4/Moli-Setup-1.0.4.exe`。三处版本源一致（package.json / tauri.conf.json / Cargo.toml 均为 1.0.4）。

更新端点为 `https://raw.githubusercontent.com/ya-chang/moli-min/main/latest.json`，`dangerousInsecureTransportProtocol` 已删除；推送到 `main` 后 1.0.3 客户端会发现 1.0.4 并弹出确认框。

## 6. 已知设计取舍（未当作 bug 修复）

- `relevant` 命中永不裁剪，只做单条 120 字符截断。
- `quality::check` 只打印日志，不拦截回复。
- 12 个系统仍为空桩；knowledge 与 data/ 为待定区；1.0.2 已移除 vision 与 proactive 两项。
- 情感 `apply_decay` 只衰减 5 维、沉默惩罚双算，与上游一致。

## 7. 验收门槛逐项判定

| 门槛 | 状态 | 说明 |
|---|---|---|
| cargo test 全过且数量 ≥ 42 | PASS | 串行 70/70（42 + 12 + 4 + 12），时间依赖用例已修；`tmp/p2-cargo.log` |
| 新增后端测试全过 | PASS | 28/28 |
| vitest 全过且产出覆盖率 | PASS | 45/45，覆盖率 70.71%；`tmp/update-full-test.log`、`tmp/update-coverage.log` |
| typecheck / build:renderer exit 0 | PASS | 均 exit 0；`tmp/p2-typecheck.log`、`tmp/audit-build-after.log` |
| 签名 NSIS 构建 exit 0 | PASS | 6.79 MiB setup.exe + .sig，`tmp/build-1.0.4.log` |
| ACCEPTANCE.md 每项有结论和证据 | PASS | 8 项均有 PASS + 日志路径 |
| 敏感文件不进入 git | PASS | git status --ignored 已验证 |
| 更新端点为 HTTPS 且可达 | 待发布 | 配置已改为 raw.githubusercontent.com，`latest.json` 推送到 `main` 后可达 |
