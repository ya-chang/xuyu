# 絮语 Xuyu · Android 移植方案（v2.2.15 基线）

> 目标：复用现有 Tauri 2 外壳 + React 前端 + Rust 引擎，把桌面版移植为可独立安装运行的 Android APK。
> 原则：桌面端零回归；Android 专属逻辑全部 `#[cfg(target_os = "android")]` / `#[cfg(desktop)]` 隔离；先跑起来，再适配，最后做体验。
> 本文所有「现状」均来自仓库真实代码（2026-12-16，v2.2.15，commit `700eb2c`）。

---

## 0. 一页结论

| 项 | 判断 |
|---|---|
| 可行性 | **高**。Tauri 2 官方支持 Android；数据层全部走 `app_data_dir()`（正好落在 Android 应用私有目录，免权限）；全部网络请求走 Rust `reqwest`（前端 CSP 锁死，移植后天然不受影响）；插件系统纯声明式无原生代码。 |
| 主要改动面 | ① Rust 桌面专属代码加 `cfg(desktop)` 门控（约 5 处）；② 前端做移动端布局（两栏 → 单栏）；③ APK 分发与自更新（替代桌面 updater）；④ Key 加密换 Android Keystore（可后置）。 |
| 预估 | M0–M2（能装能用）为移植主体；M3 移动端 UX 是最大工作量（前端 CSS 重排）；M4 分发收尾。 |
| 不做 | iOS（用户已定后续再说）、平板横屏专门适配、桌面↔手机云同步（本地优先，不做）。 |

---

## 1. 现状盘点（与移植直接相关的事实）

| 位置 | 现状 | 对 Android 的影响 |
|---|---|---|
| `src-tauri/Cargo.toml` 依赖 | `tauri = { version="2", features=["protocol-asset","tray-icon"] }`；`tauri-plugin-updater` 已用 `[target.'cfg(not(any(target_os="android", target_os="ios")))'.dependencies]` 排除；`reqwest = { version="0.12", features=["json","stream"] }`（默认 TLS = native-tls/OpenSSL） | ✅ updater 已排除；❌ `lib.rs:14` 仍无条件 `.plugin(tauri_plugin_updater…)` → Android 编译会失败；❌ `reqwest` 默认 TLS 交叉编译 Android 需要 OpenSSL，建议换 `rustls-tls` |
| `src-tauri/src/lib.rs:8,31-60,158-162` | 托盘（`TrayIconBuilder`、`on_tray_icon_event`、`remove_tray_by_id`）无门控 | ❌ Android 无托盘 API，需 `#[cfg(desktop)]` 包住 |
| `src-tauri/src/lib.rs:11` | `pub fn run()` 无 `mobile_entry_point` 属性 | ❌ Tauri 2 移动端要求 `#[cfg_attr(mobile, tauri::mobile_entry_point)]` |
| `src-tauri/src/lib.rs:20-26` | `app.path().app_data_dir()` → `store::paths::init(&data_dir)` | ✅ Android 上即 `/data/user/0/<pkg>/files/...`，应用私有目录，免存储权限 |
| `src-tauri/src/commands/extra.rs:63` | `ensure_notification_window` 创建第二个 `WebviewWindow`（"notification"） | ❌ Tauri 2 Android 是单 WebView Activity，多窗口不可用；需 `#[cfg(desktop)]`，移动端改用 `tauri-plugin-notification` 系统通知或应用内 Toast |
| `src-tauri/src/store/paths.rs:57-75` | `seed_from_workspace` 用 `std::env::current_dir()` 找 `data/`；`migrate_from_legacy` 找 `com.moli.min` | ⚠️ 无害但无意义，建议 `#[cfg(desktop)]` 跳过 |
| `src-tauri/src/store/secret.rs:11-52,90+` | `#[cfg(windows)]` 走 DPAPI；`#[cfg(not(windows))]` `protect/unprotect` **原样返回明文** | ⚠️ Android 上 API Key 会明文落盘（虽在应用私有目录）；M2 换 Android Keystore（AES-GCM）或依赖沙箱 + 关闭备份 |
| `src-tauri/tauri.conf.json` | `identifier: app.xuyu.desktop`；窗口 `decorations:false`、`1200×800`、`minWidth 900`；`assetProtocol.scope` 用 `$APPDATA/app.xuyu.desktop/plugins/**`、`.../assets/**`；CSP `connect-src 'self' ipc: http://ipc.localhost` | ⚠️ 窗口参数对 Android 无效但无害；需验证 Android 上 `$APPDATA` 作用域变量是否解析正确（头像/插件预览图走 `asset:` 协议）；CSP 的 IPC 源需在真机验证 |
| `src/renderer` 布局 | `AppLayout` 两栏桌面布局；全仓仅 3 处 `@media`（都是 `prefers-reduced-motion`），**无任何响应式断点**；自定义标题栏含 `data-tauri-drag-region`、最小化/最大化/关闭按钮（`window.electronAPI?.minimize()` 等） | ❌ 手机竖屏不可用，需做移动端布局 + 隐藏窗口按钮 |
| `src/renderer/index.html` | 已有 `viewport: width=device-width, initial-scale=1.0` | ✅ 基础 viewport 在了（后续补 `viewport-fit=cover` 以适配安全区） |
| TTS（`src-tauri/src/tts.rs`） | 已是云端 OpenAI 兼容 `/audio/speech`，**不再依赖本机 SAPI** | ✅ 网络走 Rust，Android 直接可用；后续可选项接系统 TTS |
| 插件系统 | 纯声明式（theme/prompt/sticker-pack），脚本类拒装；安装入口 `plugin_install_dialog`（dialog 文件选择）、`plugin_install_url` | ⚠️ 需验证 dialog 在 Android 上返回的路径形态（可能是 `content://` URI，`fs::read` 不能直接读）；`plugin_install_url` 不受影响 |
| 更新 | `tauri-plugin-updater` + `latest.json`（`platforms.windows-x86_64`） | ❌ Android 无 updater 插件；需自建「检查 latest.json → 下载 APK → 系统安装器」链路 |

---

## 2. 架构总览（移植后）

```
┌──────────────────────── Android APK (Tauri 2) ────────────────────────┐
│  Rust 核心（全部复用，零重写）                                          │
│   engine/ router.rs · commands/* · store/* · plugin/* · tts.rs         │
│   ├─ app_data_dir() → /data/user/0/app.xuyu.android/files  (私有,免权限)   │
│   ├─ 外网请求全部 reqwest（需切 rustls-tls）                              │
│   └─ secret.rs: #[cfg(windows)] DPAPI | #[cfg(target_os="android")] Keystore(AES-GCM) │
│  WebView (系统 WebView / Android System WebView)                        │
│   └─ 同一套 React 前端 + 移动端布局层（isMobile 分支 + CSS 单栏）          │
│  Android 壳层（tauri android init 生成）                                │
│   ├─ AndroidManifest: INTERNET / POST_NOTIFICATIONS / cleartext 配置     │
│   ├─ 更新：Rust 拉 latest.json(android 段) → 下载 APK → Intent 安装        │
│   └─ 通知：tauri-plugin-notification（替代桌面 notification 窗口）         │
└────────────────────────────────────────────────────────────────────────┘
```

**一个关键决策：前后端同仓、同 `package.json`、同 `vite` 构建**。Android 特有逻辑用：
- 前端：`src/renderer/lib/platform.ts` 导出 `isMobile`（`/Android/i.test(navigator.userAgent)`），只做展示层分支；
- 后端：`#[cfg(desktop)]` / `#[cfg(target_os = "android")]`。

**代码门控约定**（全仓统一）：
```rust
#[cfg(desktop)]   // 等价于 not(android) and not(ios)，Tauri 2 内置别名
```

---

## 3. 阶段计划（直接照做）

### M0 · 环境与骨架（半天）

**前置安装**（Windows 开发机）：
- JDK 17（`JAVA_HOME`）
- Android Studio（只装 SDK + Build-Tools 35 + Platform-Tools + NDK 27，不必开模拟器，真机 USB 调试更快）
- 环境变量：`ANDROID_HOME`、`NDK_HOME=%ANDROID_HOME%\ndk\<版本>`

**命令**（PowerShell）：
```powershell
# 1. Rust Android 目标
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android

# 2. 先确保前端产物存在（tauri android init 需要 frontendDist 存在）
npm run build:renderer

# 3. 生成 Android 工程（产出 src-tauri/gen/android）
npm run tauri -- android init

# 4. 真机/模拟器调试运行
npm run tauri -- android dev
# 只出包
npm run tauri -- android build --apk --target aarch64
```

**验收**：`src-tauri/gen/android` 生成；`npm run tauri -- android build --apk` 能进入 Gradle 构建（即便编译期报错也说明骨架打通）。
**注意**：`gen/android` 里的 `AndroidManifest.xml`、`build.gradle.kts` 后续要改，**建议提交进 git**（不要当纯产物忽略）。

---

### M1 · 编译通过 + 装上能打开（1~2 天）

按「阻断项」逐条改（见 §4 第 1 组），目标只有一个：**APK 装到真机，能启动到界面**。

**验收清单**：
- [ ] `npm run tauri -- android build --apk` 成功出 `.apk`
- [ ] 真机安装启动不闪退，看到主界面
- [ ] 能跟 AI 发一条消息并收到回复（说明 reqwest 网络/Rust 链路通）
- [ ] 应用数据确实落在私有目录（`adb shell run-as <pkg> ls files` 能看到 `global/`、`characters/`）
- [ ] 现有 320 个 vitest 绿；`cargo test -- --test-threads=1` 绿（桌面端零回归）

---

### M2 · 平台能力适配（2~3 天）

| 任务 | 说明 |
|---|---|
| ① 关闭多窗口通知 | `extra.rs` 的 `ensure_notification_window` 加 `#[cfg(desktop)]`；移动端测试消息改走 `tauri-plugin-notification` 系统通知（需 Android 13+ 运行时权限 `POST_NOTIFICATIONS`，首次开启通知开关时申请） |
| ② 权限声明 | `AndroidManifest.xml` 加 `<uses-permission android:name="android.permission.INTERNET"/>`；`POST_NOTIFICATIONS`；`REQUEST_INSTALL_PACKAGES`（M4 自更新用） |
| ③ 明文 HTTP 放行（仅局域网 Ollama 场景） | Android 9+ 默认禁明文。加 `network_security_config.xml`，只对私网段（192.168/10./172.16-31）放行 cleartext，不要全局 `usesCleartextTraffic="true"`；用户连自建 `http://192.168.x.x:11434` 才不被拦 |
| ④ 保持 `allowBackup=false` | `AndroidManifest` 设 `android:allowBackup="false"` + `dataExtractionRules` 排除，防止 adb 备份 / 云备份把 API Key 带走（Android 上 `secret.rs` 非 Windows 分支是明文透传，先靠沙箱+禁备份兜底） |
| ⑤ `asset:` 作用域验证 | 真机验证角色头像、插件预览图 `asset:` 能否加载；若 `$APPDATA` 变量在 Android 上解析不一致 → 改为 Rust 端返回绝对路径或放宽为 `$APPDATA/**` |
| ⑥ 插件文件导入 | 验证 `plugin_install_dialog` 在 Android 上返回的路径；若为 `content://` URI，改为读取 `tauri-plugin-dialog` 返回的文件（或走已有 `plugin_install_url`） |
| ⑦ 窗口 API 隐藏 | 前端 `lib/platform.ts` 导出 `isMobile`；`isMobile` 时隐藏 `TitleBar`/`ContactList`/`ContactDetail` 上的最小化/最大化/关闭按钮与 `data-tauri-drag-region` 拖动逻辑；`window.electronAPI` 窗口方法做成 no-op |
| ⑧ 桌面分支跳过 | `paths.rs` 的 `seed_from_workspace`、`migrate_from_legacy` 加 `#[cfg(desktop)]` |
| ⑨ Android Keystore 加密（可后置，M2 末尾做） | `secret.rs` 新增 `#[cfg(target_os="android")]` 分支：Android Keystore 生成 AES-256-GCM 密钥，落盘 `ks:`+base64(iv+cipher)；通过 `jni` 调用 `KeyStore.getInstance("AndroidKeyStore")` / `Cipher.getInstance("AES/GCM/NoPadding")`。做完后 API Key 与桌面 DPAPI 同级安全（不可跨设备迁移，换机需重填 Key） |

**验收**：真机上发消息**空回复/断网**时显示显式错误（不静默）；通知能被系统弹出；连局域网 Ollama 可用；杀进程重开数据仍在。

---

### M3 · 移动端 UX（3~5 天，最大工作量）

**现状**：`AppLayout` 两栏（左联系人列表 + 右聊天区），无断点；手机竖屏（360–430px 宽）直接不可用。

**方案：不改桌面结构，加一层「移动端外壳」**：
```
isMobile
 ├─ 路由式视图：'list' | 'chat' | 'settings' | 'plugins'   （useState 即可，不引 router）
 ├─ 列表页：全屏联系人列表（复用 ContactList，隐藏桌面 header 按钮）
 ├─ 聊天页：全屏 ChatWindow + 顶部返回按钮（Android 系统返回键 → 回列表）
 ├─ 底部 Tab（可选）：会话 / 设置
 └─ 抽屉（可选）：角色详情 / 插件中心
```
**具体清单**：
1. **安全区**：`index.html` viewport 改 `width=device-width, initial-scale=1.0, viewport-fit=cover`；根容器加 `padding-top: env(safe-area-inset-top); padding-bottom: env(safe-area-inset-bottom)`（Android 15 强制 edge-to-edge 必需）。
2. **软键盘**：确认 Manifest `windowSoftInputMode="adjustResize"`（Tauri 默认），输入框附近用 `100dvh` 代替 `100vh`。
3. **触控目标 ≥ 44px**：全仓按钮加移动端 `min-height: 44px` 兜底（`@media (max-width: 768px)` 内统一覆盖）。
4. **返回键**：监听 Android 硬件返回键（Tauri 2 JS 侧 `window.addEventListener('keydown')` 不行，用 `@tauri-apps/api` 的 `onBackButton`？以实际 API 为准：Tauri 2 Android 返回键默认行为会关窗口，需在 gen/android 的 Activity 覆写或 Tauri 插件处理）。若成本高，**最低要求**：聊天页顶部给显式返回按钮，不依赖硬件键。
5. **移动端样式层**：新增 `src/renderer/styles/mobile.css`，全部规则包在 `@media (max-width: 768px)` 内或 `.is-mobile` 类下——**桌面样式零改动**，便于用现有 320 个测试兜底回归。
6. **设置/插件中心**：桌面是弹层/侧滑，移动端改为全屏页（或全高 bottom sheet）。
7. **性能**：WebView 内消息列表加 `content-visibility: auto` / 虚拟滚动（若长会话 >200 条再引入，不预优化）。
8. **输入法/换行**：Enter 发送逻辑确认移动端输入法可见；`textarea` 高度自适应保持。

**验收**：真机 360px 宽竖屏下——能完整走通「列表→聊天→发消息→切角色→设置→插件中心」；无横向滚动条；所有按钮可点；键盘弹出不遮输入框；横竖屏切换不白屏。

---

### M4 · 打包、签名与分发（1 天）

| 事项 | 做法 |
|---|---|
| 签名 keystore | `keytool -genkeypair -keystore xuyu-android.jks -alias xuyu -keyalg RSA -keysize 2048 -validity 10000`，**keystore + 密码离线保存双份**（丢了不能覆盖升级，只能换包名重发）。`gen/android` 的 `app/build.gradle.kts` 配 `signingConfigs`，密码放本地（不入 git，模式同桌面 `updater-password.txt`） |
| 产物命名 | `Xuyu-Android-<version>.apk`，归档到 `C:\Users\admin\Desktop\Moli安装包\` |
| 版本号 | `versionName` 跟随 `package.json`（当前 2.2.15）；`versionCode` 用单调递增（`MAJOR*10000+MINOR*100+PATCH`，2.2.15 → `20215`） |
| `latest.json` 扩展 | 加 `platforms["android"]` 段：`{ url, version, versionCode, sha256 }`，生成脚本 `scripts/make-latest-json.js` 同步加 android 段（桌面端读不到不影响，updater 只认 `windows-x86_64`） |
| 应用内更新 | 新增 Rust 命令（仅 `#[cfg(target_os="android")]`）：拉 `xuyu.lxi.be/latest.json` → 比较 `versionCode` → 若新：前端提示 → 下载 APK 到 `cacheDir` → 通过 `Intent(ACTION_VIEW)` + FileProvider 交给系统安装器（需要 `REQUEST_INSTALL_PACKAGES` 用户授权）。**MVP 可先用浏览器打开 APK 直链**，不阻塞 |
| 分发 | 0 预算、不投国内商店：① 官网 `xuyu.lxi.be` 加「Android 版」下载按钮（直链 `download/Xuyu-Android-2.2.15.apk`）+ 二维码；② GitHub Releases 传 APK；③ 发布页/README 写清「需允许安装未知来源应用」。**不要**只放 GitHub 链接（国内不可达被质问过），主链必须走 lxi |
| Android 配置 | 建议新增 `src-tauri/tauri.android.conf.json`（Tauri 2 平台配置合并）：`identifier: "app.xuyu.android"`（与桌面 `app.xuyu.desktop` 区分，避免数据目录/包名混淆）、`productName` 保持、`bundle.android.minSdkVersion: 24`。生成后 `gen/android/app/build.gradle.kts` 的 `applicationId` 同步 |
| 图标/启动图 | `cargo tauri icon` 已有桌面图标集，Android 需补 `mipmap` 各密度（`tauri android init` 会从 `src-tauri/icons` 生成，检查 `icon.png` 是否 1024、圆角裁切是否被 Android 自适应图标裁掉） |

**验收**：真机从官网下载 APK → 安装 → 打开 → 聊天全流程 OK；`adb install -r` 覆盖安装不丢数据；签名校验通过（`apksigner verify`）。

---

### M5 · 发布后（可选，不阻塞）

- Android Keystore 加密补齐（若 M2 没做）；
- 系统 TTS 朗读（`android.speech.tts.TextToSpeech`，替代/补充云端 TTS）；
- 分享包 `.xuyu-share` 在 Android 上的「分享到微信/文件」；
- 深色模式跟随系统（若尚未做）；
- 平板横屏适配；
- iOS（Tauri 2 同一套 `#[cfg(target_os="ios")]` 思路，等 Android 稳了再开）。

---

## 4. 改动清单（按文件，M1 阻断项逐条给代码）

### 4.1 阻断编译（M1 必改）

**`src-tauri/Cargo.toml`**
```toml
# 1) reqwest 换 rustls，避免 Android 交叉编译 OpenSSL
reqwest = { version = "0.12", default-features = false, features = ["json", "stream", "rustls-tls"] }

# 2) tauri 的 tray-icon 特性只在桌面开（Android 不需要）
[dependencies]
tauri = { version = "2", features = ["protocol-asset"] }

[target.'cfg(not(any(target_os = "android", target_os = "ios")))'.dependencies]
tauri = { version = "2", features = ["tray-icon"] }
tauri-plugin-updater = "2"
```
> 改完先在 Windows 跑 `cargo test -- --test-threads=1` 回归（rustls 在 Windows 也正常）。

**`src-tauri/src/lib.rs`**
```rust
// 入口加移动端属性
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init());
    // 仅在桌面注册 updater
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    // 托盘整段（TrayIconBuilder / on_tray_icon_event / remove_tray_by_id）
    // 用 #[cfg(desktop)] 包住；Android 分支直接跳过
}
```
要点：
- 顶部 `use tauri::tray::…` 加 `#[cfg(desktop)]`；
- `setup` 内的托盘构建、`on_window_event` 的 `remove_tray_by_id` 同样 `#[cfg(desktop)]`；
- `show_main_window` 可保留（Android 上 `unminimize/show/set_focus` 是 no-op 或安全）。

**`src-tauri/src/commands/extra.rs`**
```rust
#[cfg(desktop)]
fn ensure_notification_window(app: &tauri::AppHandle) { … 原实现 … }

#[cfg(not(desktop))]
fn ensure_notification_window(_app: &tauri::AppHandle) { /* Android：不建第二窗口 */ }
```

### 4.2 平台适配（M2）

| 文件 | 改动 |
|---|---|
| `src-tauri/src/store/paths.rs` | `seed_from_workspace`、`migrate_from_legacy` 包 `#[cfg(desktop)]` |
| `src-tauri/src/store/secret.rs` | 新增 `#[cfg(target_os = "android")]` 的 Keystore 分支（见 M2 ⑨）；`#[cfg(not(any(windows, target_os="android")))]` 保留透传给 iOS 未来用 |
| `src-tauri/gen/android/app/src/main/AndroidManifest.xml` | 加 `INTERNET`、`POST_NOTIFICATIONS`、`REQUEST_INSTALL_PACKAGES`；`allowBackup=false`；`networkSecurityConfig="@xml/network_security_config"`（限私网明文）；`windowSoftInputMode="adjustResize"` |
| `src-tauri/gen/android/app/src/main/res/xml/network_security_config.xml` | 新建：`<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">192.168.0.0/16…`（注意：`<domain>` 不支持 CIDR，实际写法用 `10.0.2.2`、`192.168.*` 不行 —— 改用 `debug-overrides` 或让用户填 baseUrl 时说明可开；**最简可靠方案：`<base-config cleartextTrafficPermitted="true"/>` 仅对局域网需求，属可接受取舍**，并在 README 说明） |
| `src-tauri/tauri.android.conf.json` | `{ "identifier": "app.xuyu.android", "bundle": { "android": { "minSdkVersion": 24 } } }`（字段名以 tauri 2 schema 为准） |
| `src/renderer/lib/platform.ts` | 新增：`export const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent)` |
| `TitleBar.tsx` / `ContactList.tsx` / `ContactDetail.tsx` | `isMobile` 时隐藏窗口按钮（最小化/最大化/关闭）与拖拽 |
| `AppLayout.tsx` | 新增移动端分支：`isMobile ? <MobileShell/> : <DesktopLayout/>`；`MobileShell` 内维护 `view: 'list'\|'chat'\|'settings'\|'plugins'` |
| `src/renderer/styles/mobile.css` | 新增，全部规则包 `@media (max-width: 768px)`，在 `main.tsx` 引入 |
| `index.html` | viewport 加 `viewport-fit=cover` |

### 4.3 打包分发（M4）

| 文件 | 改动 |
|---|---|
| `scripts/build-release.ps1` | 可选加 `-Platform android` 分支：调 `npm run tauri -- android build --apk`，产物改名为 `Xuyu-Android-<ver>.apk` 归档到 `Moli安装包`，清缓存 |
| `scripts/make-latest-json.js` | 生成 `latest.json` 时增加 `platforms.android = { url, version, versionCode, sha256 }`（桌面端 updater 忽略该键） |
| `scripts/build-release-page.ps1` | 加 Android 下载按钮 + 二维码（可后续）；下载链接指向 `https://xuyu.lxi.be/download/Xuyu-Android-<ver>.apk` |
| 新增 Rust 命令 | `android_update_check`（仅 `#[cfg(target_os="android")]`）：读 latest.json → 比较 versionCode → 返回下载 URL；前端「检查更新」在移动端走它而不是 `tauri-plugin-updater` 的 JS API |
| `README.md` / `CHANGELOG.md` | 加 Android 安装说明（允许未知来源、支持 Android 7.0+） |

---

## 5. 测试方案

| 层 | 怎么测 | 门槛 |
|---|---|---|
| 前端单元 | `npm run typecheck` + `npx vitest run` | 现有 320 个全绿；新增 `platform.test.ts`（isMobile 判定）、移动端外壳渲染测试 |
| Rust 单元/契约 | `cargo test -- --test-threads=1` | 现有 133 全绿；新增 `secret.rs` Android 分支测试（`#[cfg(target_os="android")]` 下无法在 Windows 跑，需真机/模拟器 `cargo tauri android dev` 手测或用 `--target` 跑单测） |
| 桌面零回归 | Windows 出包后手测核心路径：启动、聊天、角色切换、删除两档、设置保存、更新检查 | 必须通过才发版 |
| Android 真机 | 见 M1 / M2 / M3 验收清单；建议覆盖 **Android 12 与 Android 15 各一台**（通知权限行为不同、Android 15 强制 edge-to-edge） | 全勾 |
| 弱网/断网 | 飞行模式发消息 → 有显式错误提示（不静默、不崩） | 必测 |
| 升级路径 | 装旧 APK → 装新版覆盖 → 数据仍在、Key 仍在（Key 解密正常） | 必测 |

---

## 6. 风险与绕行

| 风险 | 概率 | 绕行 |
|---|---|---|
| reqwest/native-tls 交叉编译 OpenSSL 失败 | 高（不改必遇） | 切 `rustls-tls`（§4.1 已列） |
| `tauri-plugin-shell` 在 Android 上调外部命令受限 | 中 | 仅用 `open` 打开外链的话没问题；若失败换 `tauri-plugin-opener` |
| `plugin_install_dialog` 在 Android 返回 `content://` | 中 | 先验证；不行则移动端暂时只走 URL 安装/内置市场（registry 已有） |
| `asset:` 协议 `$APPDATA` 作用域在 Android 不匹配 | 中 | 改为 Rust 返回绝对路径，或放宽 scope 到 `$APPDATA/**` |
| 系统 WebView 版本老旧导致 CSS 属性不兼容 | 低 | CSS 只用 2022 年前稳定特性；弹层避免 `:has()` 等新选择器 |
| 自更新 APK 安装被系统拦 | 中 | 用户手动授权「安装未知应用」一次；MVP 直接浏览器下载直链 |
| 服务器/域名成本 | 低 | lxi 已托管静态站，APK 放 `download/` 即可，0 预算维持 |
| 无模拟器/云电脑不能跑模拟器 | 中 | 直接真机 USB 调试（`adb devices` 识别即可），或 `--apk` 出包 `adb install` |

---

## 7. 时间线（可直接当排期）

| 阶段 | 内容 | 产出 |
|---|---|---|
| **M0** | 装 SDK/NDK、`tauri android init` | `gen/android` 骨架 |
| **M1** | 阻断项 5 处 cfg 门控 + rustls | APK 能装能开、能聊天 |
| **M2** | 通知/M1 权限/明文配置/asset 验证/Keystore | 平台能力齐 |
| **M3** | 移动端单栏外壳 + 安全区 + 触控 | 手机竖屏可用 |
| **M4** | 签名/打包/latest.json/官网直链 | `Xuyu-Android-2.2.15.apk` 上线 |
| **M5** | Keystore 完善、系统 TTS 等 | 体验补齐 |

---

## 8. 开工第一枪（复制即可）

```powershell
cd C:\Users\admin\Desktop\moli\moli-min

# 1. 先改 §4.1 的 Cargo.toml + lib.rs + extra.rs（5 处 cfg 门控）
# 2. 桌面回归
$env:PATH = "C:\Users\admin\.cargo\bin;$PWD\src-tauri\.cargo\toolchain\bin;$env:PATH"
$env:CARGO_TARGET_DIR = 'D:\moli-cargo-target'
npm run typecheck
cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1

# 3. 生成 Android 工程并编译
npm run build:renderer
npm run tauri -- android init
npm run tauri -- android build --apk --target aarch64

# 4. 真机装包
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/release/*.apk
```

> 每轮 cargo/tauri 构建后按既有习惯跑 `scripts/clean-target.ps1` 清缓存。