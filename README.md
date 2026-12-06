# STRATA 音乐终端

STRATA 是一款基于 foobar2000 的 Windows 便携音乐播放器。把专辑放进 3D 盒架，在画廊里边听边逛，或打开播放器看同步歌词与实时电平。曲库、音源与桌面歌词都由同一个播放进度驱动。

## 下载与启动

[下载 Windows x64 完整包 · v0.2.0-preview.2](https://github.com/zczxz3/STRATA/releases/download/v0.2.0-preview.2/STRATA-v0.2.0-preview.2-Windows-x64.zip) · [从 preview.1 增量更新](https://github.com/zczxz3/STRATA/releases/download/v0.2.0-preview.2/STRATA-v0.2.0-preview.2-update-from-preview.1.zip) · [发行说明与校验值](https://github.com/zczxz3/STRATA/releases/tag/v0.2.0-preview.2) · [稳定版 v0.1.0](https://github.com/zczxz3/STRATA/releases/tag/v0.1.0)

1. 将 ZIP 完整解压到有写入权限的文件夹，双击 `Start STRATA.cmd`。便携包自带运行环境，首次启动会在本地准备播放器并打开浏览器。
2. 首次启动时曲库为空。在「设置 → 专辑」中点「添加本地歌曲」，或去「音源」搜索。勾选免费筛选可以查找经过核验的免登录完整版。

**已安装 preview.1**：暂停播放，完成当前扫码或导入操作，关闭 STRATA 网页。解压增量包，将整个 `STRATA-update` 文件夹放在原有 `Start STRATA.cmd` 旁，双击其中的 `Apply update.cmd`。看到新版就绪后，用原启动脚本重新打开。更新只替换程序文件，原曲库、账号与 foobar2000 配置继续使用。

要从某个分区移出歌曲，打开该分区的编辑窗口，点「移出歌曲」。

如果从压缩包预览中打开了启动脚本，按提示选择原始 Windows ZIP 和存放位置即可。向导会完整解压到新文件夹并启动，已有同名目录时会使用 `STRATA (2)` 等新名称。

## preview.2 更新

- **盒架后台回收显存和内存。** 停止翻动后保留清晰静帧，切到后台约 8 秒后释放 3D 场景。回到盒架时恢复选中的专辑，播放和歌词继续跟随当前曲目。
- **实时电平按需读取。** 展开「播放电平」即可查看 foobar2000 输出的峰值柱状图。暂停、收起或离开页面时停止采样，浏览器无需再读取整首音频做频谱分析。
- **在线音源服务按需启动。** 空闲约一分钟后退出辅助进程。正在进行的音频传输和扫码会话会保留所需服务。

### 内存实测

同一台 Windows 机器、同一曲库、播放暂停，比较本轮盒架缓冲优化前后。每个值取 6 次采样的中位数，统计独立无头 Edge 进程树、本地服务及 foobar2000 的私有工作集。后台通过模拟页面隐藏约 10 秒测得，实际占用随曲库、窗口、缩放和浏览器变化。

| 视口与缩放 | 前台盒架静置 · 优化前 → 后 | 后台盒架 · 优化前 → 后 | 后台节省 |
| --- | ---: | ---: | ---: |
| 1440 × 900 · 100% | 658.2 → 642.4 MiB | 610.2 → 488.6 MiB | 121.6 MiB |
| 1536 × 864 · 125% | 709.0 → 713.5 MiB | 658.6 → 492.5 MiB | 166.1 MiB |

## 界面预览

以下三张截图均取自 STRATA 实际播放星落落oi《One Last Kiss（大肥鱼版）》时的界面。切换到盒架和画廊后，可以继续看同一首歌的同步歌词。

**播放器与实时电平**　封面为亮场背景取色，当前歌词随播放高亮。下方的柱形记录最近的输出强弱，最新读数在右侧。

![播放《One Last Kiss（大肥鱼版）》时的亮场播放器、同步歌词和实时电平](docs/screenshots/player.webp)

**专辑盒架**　选中一张唱片即可查看曲目；静置后仍能看到封面和盒架细节。

![盒架中选中的《大肥鱼翻唱》，右侧为正在播放的曲目](docs/screenshots/album-rack.webp)

**专辑画廊**　播放时可以继续翻看封面，上方保留当前歌曲的歌词。

![画廊中选中《大肥鱼翻唱》的封面，上方显示正在播放的歌词](docs/screenshots/gallery.webp)

## 编译

准备 Node.js 24 和 npm，在本目录打开 PowerShell。首次安装依赖需要联网。

```powershell
npm.cmd ci
npm.cmd run build
```

构建会执行 TypeScript 检查，并把开场、音乐分区和专辑架写入 `dist/`。Windows 构建会将播放电平读取程序放入 `dist/native/`，随便携版一起分发。三个页面共用本地桥接服务，请通过 HTTP 打开。

运行 `node --test verification/*.test.mjs` 可检查便携目录隔离、桥接请求及两段原版音轨。

播放器焦点检查会用 Microsoft Edge 对比三档唱片柔焦下的歌词和控件，并验证鼠标悬停、键盘操作和「减少动态效果」。安装 Edge 后，可在源码根目录的 PowerShell 中运行以下命令。测试使用模拟曲目。

```powershell
npm.cmd install --prefix "$env:TEMP\strata-focus-check" playwright-core
$env:PLAYWRIGHT_CORE = "$env:TEMP\strata-focus-check\node_modules\playwright-core"
node verification/music-focus.cjs
```

默认检查 `dist/`。也可在命令末尾追加已解压便携包的 `app/dist` 路径，包含空格时请加引号。

同一环境下运行 `node verification/spectrum-lifetime.cjs` 可验证播放电平的按需订阅与释放，并检查浏览曲库和切歌时的音频读取。展开播放器的「播放电平」可查看 Windows 报告的 foobar2000 输出峰值。暂停、收起或离开页面后会停止采样。当前输出不支持时会显示提示。

## 在本机开发和试听

1. 在本目录新建 `.strata-dev`，把同版本便携包里的整个 `tools` 文件夹复制到其中，得到 `.strata-dev/tools`。
2. 执行下列命令。第二条命令会准备专用的便携播放器并启动 Vite。

```powershell
npm.cmd ci --prefix opening/online-runtime --omit=dev --ignore-scripts
npm.cmd run dev
```

浏览器打开 <http://127.0.0.1:5274/interactive.html>。音乐分区在 `/zones.html`，专辑架在 `/library.html`。要检查刚编译的生产页面，可先用 Ctrl+C 停止开发服务，再执行 `npm.cmd run preview`。开发页面使用 5274，便携播放器按开发目录选用独立的本机端口。导入的歌曲、登录数据和播放器配置分别保存在 `.strata-dev/data` 与 `.strata-dev/foobar2000/profile`，个人界面设置使用该地址对应的浏览器存储。

## 组装便携版

使用同版本、首次启动前的 Windows x64 便携 ZIP 作为干净底包。先解压到新目录，保留其中的 `tools`、依赖及其许可证。按下表将构建结果和维护过的源码复制到相应位置。若源码删过文件，请在干净目录中重新组装，以免带上旧文件。

| 本源码中的位置 | 便携目录中的位置 |
| --- | --- |
| `dist/` | `app/dist/` |
| `opening/*.mjs` | `app/opening/` |
| `opening/native/*.cs` | `app/opening/native/` |
| `opening/online-runtime/` 的 JS、许可证和锁文件 | `app/opening/online-runtime/` |
| `release/start.mjs`、`release/setup-player.mjs` | `app/` |
| `release/Start STRATA.cmd`、`release/使用说明.txt` | 便携目录顶层 |

在线音源依赖按 `opening/online-runtime/package-lock.json` 安装。如果更改依赖，请在便携版对应目录执行 `npm.cmd ci --omit=dev --ignore-scripts` 并保留第三方许可证。成品应在首次启动前压缩，随后将 ZIP 解到另一目录验证。便携版会在首次使用时自行创建 `data` 和 `foobar2000`。

## 源码与素材

- `opening/src` 管理页面、曲库、地图、封面和播放交互。开场语音及提示音在 `opening/public/instrument`，均使用与便携版一致的 WAV。
- `opening/*.mjs` 提供本地媒体接口，`opening/online-runtime` 提供在线平台适配器。`opening/native/DesktopLyrics.cs` 是 Windows 桌面歌词窗。
- 素材与依赖的单项授权保存在 `opening/public/licenses`、`opening/public/instrument/LeePerrySmith_License.txt`、`opening/online-runtime/LICENSE` 及便携版的 `tools`。指纹图案的公版来源在 `opening/src/fingerprint.svg` 中注明。
