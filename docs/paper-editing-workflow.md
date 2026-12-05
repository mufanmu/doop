# Paper 操作对照与个人版复验

编辑工作区从集成分支 `mufanmu/local-dec6-acceptance` 的 `9fa35b659436ea30c920a689155fd122905cb4ce` 开始。本地安装的 Paper Desktop 为 **0.5.19**，包构建号 `261113wtgdq1unn`，与 2026-12-05 查到的下载页一致。编辑器服务端可独立更新。 [Paper 下载](https://paper.design/downloads)

## 首批联调

- 渐变在检查器填充行右侧开启画布手柄。线性渐变拖任一端改角度，拖旁边的色标改位置。径向渐变拖中心。拖动时直接预览，松手产生一次可撤销编辑，Esc 在拖动中取消预览。Shift 吸附角度和径向中心。已有背景层继续保留，色标中的 CSS 变量继续引用。
- 设备预设接入使用 `placeFramePreset(name, width, height): Promise<void>`，路径为 `src/lib/drawing.ts`。接入方在单击设备行时调用。创建基于画布当前视图和活跃页面，沿用画板存储与撤销，退出 Frame 工具后选中新画板。

用 Node 26.13.1 从此工作区构建，选择两个空闲的回环端口，使用新目录运行测试。

```sh
bun run build
PORT=54893 DEFAULT_LOCALE=zh-CN DOOP_DATA_DIR="$(mktemp -d)" bun run start:personal
```

在另一个终端运行。可用 `CHROME_PATH` 指定 Chromium。

```sh
node scripts/bench/paper-editing-workflow.mjs http://127.0.0.1:54893 ./data.editor-evidence/run
```

脚本每次新建合成测试画布。打开 `results.json` 可复查地址、浏览器版本、视口和断言。截图来自独立 Chromium 中运行的 Doop 编辑器。Paper 的快捷键、画布间距和渐变手柄使用官方文档核对，已有原生中文样例及剪贴板产物见本机 `paper-local-handoff-research/research/paper-local-handoff/REPORT.md`。 [Paper 支持](https://paper.design/docs/support) · [Paper 更新记录](https://paper.design/build-log)
