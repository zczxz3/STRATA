# STRATA 音乐终端

STRATA 是一款基于 foobar2000 的 Windows 音乐播放器。可以按专辑或音乐分区浏览曲库，在完整播放器里看频谱和同步歌词，也可以用置顶的桌面歌词窗切歌、拖动进度或调节音量。

## 下载与启动

[下载 Windows x64 预览版 v0.2.0-preview.1](https://github.com/zczxz3/STRATA/releases/download/v0.2.0-preview.1/STRATA-v0.2.0-preview.1-Windows-x64.zip) · [稳定版 v0.1.0](https://github.com/zczxz3/STRATA/releases/tag/v0.1.0) · [所有版本](https://github.com/zczxz3/STRATA/releases)

1. 将 ZIP 完整解压到有写入权限的文件夹，双击 `Start STRATA.cmd`。便携包自带运行环境，首次启动会在本地准备播放器并打开浏览器。
2. 首次启动时曲库为空。在「设置 → 专辑」中点「添加本地歌曲」，或去「音源」搜索。勾选免费筛选可以查找经过核验的免登录完整版。

要从某个分区移出歌曲，打开该分区的编辑窗口，点「移出歌曲」。

如果从压缩包预览中打开了启动脚本，按提示选择原始 Windows ZIP 和存放位置即可。向导会完整解压到新文件夹并启动，已有同名目录时会使用 `STRATA (2)` 等新名称。

## 界面预览

**播放器**默认使用亮场。播放《One Last Kiss（大肥鱼版）》时，蓝色从唱片一侧渐变到歌词区。右键歌词区可以搜索并选择歌词版本。

![亮场播放器播放《One Last Kiss（大肥鱼版）》，左侧为黑胶唱片，右侧为当前高亮的同步歌词](docs/screenshots/player.webp)

**专辑盒架**可以逐张翻看唱片。选中专辑后，右侧会显示曲目和时长。

![盒架中选中了《大肥鱼翻唱》，唱片盒从架上抬起，右侧显示专辑曲目](docs/screenshots/album-rack.webp)

**专辑画廊**可以在播放时横向浏览。切换封面时，画面上方继续显示当前歌曲的歌词。

![专辑封面在画廊中横向排开，上方显示同步歌词，底部保留播放进度](docs/screenshots/gallery.webp)

## 编译

准备 Node.js 24 和 npm，在本目录打开 PowerShell。首次安装依赖需要联网。

```powershell
npm.cmd ci
npm.cmd run build
```

构建会执行 TypeScript 检查，并把开场、音乐分区和专辑架写入 `dist/`。三个页面共用本地桥接服务，请通过 HTTP 打开。

运行 `node --test verification/*.test.mjs` 可检查便携目录隔离、桥接请求及两段原版音轨。

可选的播放器焦点检查会用 Microsoft Edge 打开构建结果，比较鼠标移近和移远时同一位置的清晰度。安装 Edge 后，在源码根目录的 PowerShell 中运行以下命令。测试使用模拟曲目，无需启动播放器。

```powershell
npm.cmd install --prefix "$env:TEMP\strata-focus-check" playwright-core
$env:PLAYWRIGHT_CORE = "$env:TEMP\strata-focus-check\node_modules\playwright-core"
node verification/music-focus.cjs
```

默认检查 `dist/`。也可在命令末尾追加已解压便携包的 `app/dist` 路径，包含空格时请加引号。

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
| `opening/native/DesktopLyrics.cs` | `app/opening/native/DesktopLyrics.cs` |
| `opening/online-runtime/` 的 JS、许可证和锁文件 | `app/opening/online-runtime/` |
| `release/start.mjs`、`release/setup-player.mjs` | `app/` |
| `release/Start STRATA.cmd`、`release/使用说明.txt` | 便携目录顶层 |

在线音源依赖按 `opening/online-runtime/package-lock.json` 安装。如果更改依赖，请在便携版对应目录执行 `npm.cmd ci --omit=dev --ignore-scripts` 并保留第三方许可证。成品应在首次启动前压缩，随后将 ZIP 解到另一目录验证。便携版会在首次使用时自行创建 `data` 和 `foobar2000`。

## 源码与素材

- `opening/src` 管理页面、曲库、地图、封面和播放交互。开场语音及提示音在 `opening/public/instrument`，均使用与便携版一致的 WAV。
- `opening/*.mjs` 提供本地媒体接口，`opening/online-runtime` 提供在线平台适配器。`opening/native/DesktopLyrics.cs` 是 Windows 桌面歌词窗。
- 素材与依赖的单项授权保存在 `opening/public/licenses`、`opening/public/instrument/LeePerrySmith_License.txt`、`opening/online-runtime/LICENSE` 及便携版的 `tools`。指纹图案的公版来源在 `opening/src/fingerprint.svg` 中注明。
