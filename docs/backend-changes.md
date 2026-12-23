# 后端变更清单

口径：截至提交 `4db7392`（分支 `android-build`），只统计 `src-tauri`（Rust 主体 + 随它一起删的 Kotlin / 前端资源）与 `tauri.conf.json`、`Cargo.toml`。前端 `src/` 本轮未删任何文件。

Rust 源：**28,703 → 22,955 行**（-5,748），文件 59 → 49 个。

## 一、三轮提交总览

| 提交 | 主题 | 文件 | 增 / 删 |
| --- | --- | --- | --- |
| `10235f0` | 删 Rust 侧与前端的重复歌词实现 | 8 | +7 / -2,340 |
| `e7d49ee` | 删浮动歌词与桌面平台残留 | 20 | +263 / -7,139 |
| `ea3f672` | 删许可验证、更新检查与媒体控制的桌面半 | 7 | +37 / -1,632 |
| `4db7392` | 清 10 个注册但无人调用的孤儿命令 | 13 | -289 |

净删 11,400 行，其中 3,393 行是 `Cargo.lock` 自动收敛，其余是 Rust 源、Kotlin 与前端资源文件。

## 二、已删除：与前端重复的歌词实现

前端实际只调用 `lyric_http_get` 一个跨域代理，歌词源匹配、格式解析、逐字合并全在 TS 侧完成（`src/lyrics/qrc.ts` 505 行、`qrcMerge.ts`、`lyricSources.ts` 587 行 + `lyric-kit` 0.6.0），Rust 那份是逐字翻译的副本。

| 文件 | 行数 | 原职责 |
| --- | --- | --- |
| `lyrics/provider.rs` | 896 | QQ / 网易 / 本地三源匹配与抓取 |
| `lyrics/ttml.rs` | 917 | TTML 解析与逐字时间轴展开 |
| `lyrics/qrc.rs` | 403 | QRC 解密、逐字合并 |
| `lyrics/mod.rs` | 19 | 模块导出 |

`commands/lyrics.rs` 181 → 94 行，只留 `lyric_sidecar_path`、`save_track_lyrics`（歌词落盘是前端做不到的那一类）。连带移除依赖 `flate2`（QRC 的 zlib 解压）、`regex`（源名匹配）。

## 三、已删除：桌面平台整链

浮动歌词、托盘、Linux 专用的 CEF 运行时全部删除，安卓是唯一目标。

| 文件 | 行数 | 原职责 |
| --- | --- | --- |
| `commands/desktop_lyric.rs` | 637 | 浮层窗口管理、逐字推送、位置/样式下发 |
| `platform/linux/desktop_lyric.rs` | 617 | CEF 离屏渲染合成到 GTK4 窗口 |
| `platform/linux/mod.rs` | 11 | Linux 平台入口 |
| `platform/tray.rs` | 94 | 托盘图标与菜单 |
| `assets/desktop-lyric-overlay.js` | 1,088 | 浮层页面脚本 |
| `assets/desktop-lyric-overlay.html` | 484 | 浮层页面 |
| `DesktopLyricBridge.kt` | 132 | 浮层 JNI 桥 |
| `DesktopLyricService.kt` | 374 | 浮层前台服务 |
| `platform/android.rs` 中的浮层段 | ~193 | JNI 方法、状态位 |
| `capabilities/desktop-lyrics.json` | 24 | 浮层窗口权限 |

配置与依赖同步收敛：

- `Cargo.toml` 的 `[target.*]` 段从 6 个收敛到 1 个（只剩 android），`souvlaki`、`tauri-runtime-cef`、三平台 `keyring` 后端、`tray-icon` feature、`xdg-portal` 对话框后端全部退出依赖图
- `tauri.conf.json` 去掉 `additionalBrowserArgs`（CEF 启动参数）
- `AndroidManifest.xml` 去掉 `SYSTEM_ALERT_WINDOW`、`FOREGROUND_SERVICE_SPECIAL_USE` 与 `.DesktopLyricService` 服务块
- `engine.rs` 里只服务浮层的 `is_playing()`、`playback_rate()` 一并删除

## 四、已删除：许可验证与更新检查

前端核查结论：`activate_pro`、`get_pro_status`、`check_update`、`install_update`、`proStatus`、`isPro` 在 `src/**` 中 0 处引用，`settingsSchema.ts` 里也没有「更新 / Pro / 许可 / 激活」任何条目，即这两块早已没有入口。

| 文件 | 行数 | 原职责 |
| --- | --- | --- |
| `commands/license.rs` | 461 | `activate_pro` / `get_pro_status`，Ed25519 签名的 JWT 激活码验签 |
| `commands/update.rs` | 453 | macOS / Windows 走 Tauri updater 自动安装，Android / Linux 查 GitHub Releases |
| `platform/media_control.rs` | 724 → 190 | 桌面半：souvlaki 句柄、`CachedSnapshot` 去重、时间轴重锚、桌面封面 URI |

`lib.rs` 移除 5 处命令注册、updater 插件初始化与 `PendingUpdate` 托管状态。依赖 `ed25519-dalek`、`semver` 移除。

媒体控制保留的只有安卓真正在用的部分：四个命令（`media_control_update` / `media_control_position` / `media_control_clear` / `media_control_take_control`）、`android_payload()`（封面 base64 内联）、`push_update()`（播放线程直推，不依赖 webview 存活）、`resolve_meta()`（从 `source_id::path` 反查标签与封面）。

## 五、前端还没做的后端能力（本轮保留）

这 6 个命令实现完整、已注册，参数与返回结构都在，缺的只是前端 UI：

| 命令 | 入参 | 返回 |
| --- | --- | --- |
| `audio_get_equalizer` | — | `EqualizerState`（bands、preamp、开关） |
| `audio_set_equalizer` | `EqualizerState` | — |
| `audio_get_effects` | — | `EffectsSettings` |
| `audio_set_effects` | `EffectsSettings` | — |
| `audio_get_limiter` | — | `LimiterSettings` |
| `audio_set_limiter` | `LimiterSettings` | — |

它们直接读写 `engine.shared()` 的实时状态，DSP 链（biquad / fade / reverb / delay / limiter）已在 `playback/` 内实现，接上 UI 即可生效，不需要补后端。前端目前没有任何均衡器、音效、限幅器入口。

## 六、已清理的孤儿命令（第四轮）

上一版列出的 10 个「注册但两侧都无人调用」的命令已全部删除，同时清掉由它们带出的死代码。

| 命令 | 删除依据 |
| --- | --- |
| `build_sponsor_claim` | 许可模块删除后无任何调用方，claim 已没有消费者 |
| `read_track_metadata` | 前端统一用 `read_track_metadata_batch` |
| `get_cached_metadata` | 前端用 `load_cached_tracks` |
| `get_cover` | 前端用 `get_cached_cover` / `cover_path` |
| `list_source_audio` | 前端用 `list_source_audio_under` / `list_source_directory` |
| `playback_state` | 前端用 `playback_restore` |
| `media_control_position` | 前端只走 `media_control_update` 全量快照 |
| `lyric_sidecar_path` | 前端只调 `save_track_lyrics` |
| `echo` | Tauri 模板残留，只被自己的测试使用 |
| `get_install_id` | 仅启动期自用，撤销 IPC 暴露，函数保留 |

连带删除的死代码：`profile::local_nickname`（只服务 claim）、`Context::snapshot`（只服务 `playback_state`）、`android::media_control_position` 与 Kotlin 侧 `MediaControlBridge/MediaPlaybackService.updatePosition`（只服务那条命令）。

仍保留、但前端确实没接的只剩 12 个 `audio_*`，其中 6 个是待做 UI 的均衡器/音效/限幅器（见上一节），6 个是被 `playback_*` 取代的历史命令（`audio_load` / `audio_play` / `audio_pause` / `audio_stop` / `audio_state` / `audio_devices`），按你的要求保留未删。

## 七、当前后端体量

| 目录 / 文件 | 行数 | 职责 |
| --- | --- | --- |
| `playback/` | 9,443 | 解码渲染、队列与播放上下文、DSP、智能过渡；`engine.rs` 5,007、`context.rs` 1,861 |
| `analysis.rs` | 3,705 | BPM / 调性 / 响度分析与缓存 |
| `commands/` | 3,289 | IPC 层；`media.rs` 897 最大，其余按域切分 |
| `data/` | 3,081 | WebDAV 客户端（`dav.rs` 1,382）、标签解析（`metadata.rs` 819）、来源与续播 |
| `streaming/` | 1,856 | 流式缓存与手动缓存 |
| `platform/` | 858 | `android.rs` 621（JNI/MediaSession/SAF/字体）、`media_control.rs` 180、`fonts.rs` 49 |
| `core/` | 451 | 错误、日志、网络、兼容层 |
| `lib.rs` + `main.rs` | 272 | 命令注册与启动 |

IPC 现状：注册 102 个命令，前端调用 83 个，其余 19 个是 12 个 `audio_*` 加 7 个由变量名动态调用（`probe_track`、`load_sort_readings`、`save_library_cache`、`playback_play` 等）。

## 八、仍未决

- `sponsor.rs`：`get_install_id` 是启动期自用，`build_sponsor_claim` 随许可删除已无消费者，是否整块删掉待定。
- `gen/android` 是否软链到仓库外，减少一层目录嵌套（CLI 写死路径，只能软链）。
- 6 个旧 `audio_*` 命令的去留（已确认保留，可随时再清）。

## 附：验证

- `cargo check --target aarch64-linux-android`：四轮提交各自 0 error 0 warning
- `pnpm exec vue-tsc --noEmit`、`pnpm build`：通过
- Android CI：`ea3f672`（run 48974144780）success；`4db7392` 打包结果见当轮 CI

## 六、追加：删除在线歌词获取（前端主导）

在线取词整条链路移除，歌词只剩「本地同名 `.lrc` 侧车 → 设备缓存」两级来源。

| 侧 | 删除内容 |
| --- | --- |
| Rust | `core/compat.rs` 的 `lyric_http_get`（跨域代理）与 `ALLOWED_HOSTS`、`http_client`、UA 常量；`lib.rs` 的注册行 |
| 前端 | `src/lyrics/lyricSources.ts`（587 行，网易 / QQ / AMLL 三源解析与抓取）、`LyricProviderOrder.vue`、`LyricsSettings.vue`；`lyricsStore` 的来源顺序、`persistLyrics`、全局开关；`LyricsEditorView` 的「下载歌词」面板与自动搜索；`preferences.ts` 的 `LYRIC_PROVIDERS` / `normalizeLyricProviders`；`lyricLink.ts` 的 ID/地址解析 |

保留：`get_cached_lyrics`、`read_track_lyrics`、`save_track_lyrics`（本地落盘与 WebDAV 侧车同步），封面抓取（`neteasecover.rs` / `qqcover.rs`）与在线刮削不受影响。设置页大类由 12 项减为 11 项。

