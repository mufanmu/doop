# 相邻画板与长板 Flex 复验

2026-12-05 从编辑工作区的 `34ebe7b57c1836244645c04e6072f384eb19c0a4` 开始。修复提交 `0ba576d3769d2508908315193b358b3fdefc5a22` 包含 Stage、FrameView、ElementMove 和浏览器回归，`b4e42ab` 修复 FlexCanvasHandles 的数值提示。已在隔离的中文个人版生产构建验证，用 `git merge-tree` 检查可干净合入联合分支的 `8c79749`。

## 相邻画板

两张画板均为 280 × 220，间隔 80 px。每板各有一个容器、一段中文和一个色块。100% 下先快速点甲再点乙，下一轮反向。双击文字后输入标记，按 Esc 提交。修饰键深选色块后用方向键右移 1 px。每轮检查左栏选中字、目标画板和节点 ID，以及两板保存的 HTML，再用 Cmd+Z 恢复。

- **基线复现** 快速双击甲、乙时，前一板已经抬键、下一板才按键，两板间的位移事件为无按键状态。基线仍把整个甲组写进乙板，甲板正文在保存后为空。两次复验都得到源数据跨板迁移，另有双击最后选到容器的记录。
- **Doop 修复后** 深选并移动 8/8，双击并改字 8/8。两种操作交替验证甲→乙及乙→甲，均选中目标子层，先点击的画板 HTML 逐字一致。Cmd+Z 后保存的两板 HTML 和目标渲染一起恢复。另有浏览器测试主动延后命中回包，覆盖同一类时序。
- **Paper 浏览器亲测** 双击甲→乙，左栏落在「乙文字」。按 Enter 进入文字编辑，输入「乙 · 跨板复验」，Esc 后甲板仍显示「甲 · 交接清单」，撤销恢复乙文案。Cmd 快速点击相反方向的色块，左栏落在「甲矩形」。将宽改为 132 px，乙矩形仍为 120 px，撤销后甲矩形回到 120 px。Paper 的导入容器使用 Flex，Doop 的子层使用绝对定位，因此对照实际编辑身份和归属，具体编辑动作分别为改宽和方向键位移。

修复后，每次按下和释放对应同一手势。另一板后到的抬键无法为未返回的旧命中提交拖动。跨板发生新按键后，旧的异步点选不能抢回选区，双击最后命中实际文字子层。源 HTML 及撤销协议沿用现有接口。

## 长画板的 Flex

合成画板 600 × 2200。上、下两组分别在 Y84 和 Y1570，各有宽 348 px 的 Flex 容器，内含两块 268 × 70 子层，初始 gap 16 px，padding 24 px。两个产品使用对应组并核对实际命中点。100% 下先在上方拖 gap，再用滚轮到下方，重新选中后拖 gap 和顶部 padding。低倍时重复上、下操作。

| 条件             | Doop 首轮亲测                                                                                                                          | Paper 浏览器亲测                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 100%，上方 gap   | 命中 20 CSS px 手柄，拖 24 CSS px，16 → 40 px                                                                                          | 粉色手柄命中，拖 24 CSS px，16 → 64 px                                                                                                       |
| 100%，滚轮后     | 下组 gap 16 → 40 px，顶部 padding 24 → 56 px，分别确认命中的手柄                                                                       | 下组 gap 16 → 64 px，顶部 padding 24 → 76 px。左 padding 单测 24 → 76 px。两次 padding 拖动均只改变对应的一边                                |
| 低倍，滚轮后     | 26.21%，上、下组 gap 16 → 40 px，下组顶部 padding 24 → 56 px，命中区仍宽 20 CSS px                                                     | 28% 下按 100% 手柄的对应位置拖，下组中心为移动，顶边为缩放，gap 与 padding 数值均保持。Undo 恢复位置与高度。29% 的上组对应点也落到移动或缩放 |
| 预览、保存与撤销 | 六次拖动均在松手前更新渲染，存储 HTML 无变化。松手后保存，Undo 与 Redo 均核对保存和渲染。低倍最后一次保存的顶部 padding 56 px 重开仍在 | 100% 命中时光标拖动立即更新数值及画布，松手仍保持，Undo 恢复。单独提交的下组 gap 64 px 在浏览器重开后读到                                    |

Doop 基线在一个手柄上悬停或拖动会同时显示五个数值提示，低倍下提示重叠并盖住预览。修复后，六次操作都核对了悬停及拖动时只有当前手柄显示数值。Paper 约 28% 和 29% 的结果只记录当时探测点落成移动或缩放。

### 100% 的 gap 坐标校准

从 `2cf1cc20bf40470d5ba264189943aaaab607bec1` 开始，复用两边已有独立样例的上方组。两端实际浏览器视口均为 1500 × 810 CSS px，DPR 2。Paper 相机矩阵和 Doop stage 的缩放均为 1。Paper 截图为 1500 × 810 像素，Doop 截图为 3000 × 1620 像素。拖距取浏览器收到的 `pointerdown` 和 `pointerup` 的 `clientX/clientY`。

两组都是竖排、起始对齐、高度随内容、宽 348 px、padding 24 px，子项各高 70 px。Paper 右栏显示 Fit 和起始对齐，光标悬停命中粉色间距手柄，命中实测线段为 16 × 1 CSS px。Doop 以 `data-flex-handle="row-gap"` 确认命中。两端均从中心 `(750,405)` 左键起拖，每次六步，每步等待四个渲染帧，四轮不按修饰键。

| 真实结束坐标 | 垂直拖距 | Doop 基线 gap | Paper gap | Doop 修复后 gap |
| ------------ | -------- | ------------- | --------- | --------------- |
| (750,417)    | +12 px   | 16 → 28       | 16 → 40   | 16 → 40         |
| (750,429)    | +24 px   | 16 → 40       | 16 → 64   | 16 → 64         |
| (750,399)    | −6 px    | 16 → 10       | 16 → 4    | 16 → 4          |
| (750,429)    | +24 px   | 16 → 40       | 16 → 64   | 16 → 64         |

在 +24 px 的一轮里，Paper 和 Doop 修复后的上块底边均停在屏幕 Y397，下块顶边从 Y413 到 Y461，gap 中点从 Y405 到 Y429。Doop 基线的下块顶边只到 Y437，中点停在 Y417。短节奏的 Paper 试跑曾读到 56 px，画面中的中点仍在前一步的 Y425。另一次撤销后直接从原坐标起拖命中了画布，移动了容器。两类结果单独留存，校准表采用逐次重新悬停、确认手柄和等待渲染后的记录。

修正限定为实际高度随内容、起始对齐、无换行的纵向 Flex 第一处间距，并核对真实空隙对应 CSS gap。计算保留上块底边，以光标移动后的手柄中心反推出下块顶边。300 px 固定高度样例的 +24 px 仍使 gap 16 → 40，两种拖法均可撤销到 16。Paper 的四次撤销亦恢复到 16，重开仍为初始状态。

生产构建在 100% 和 26.21% 复跑六次长板操作。两档缩放下的两组 gap 均为 16 → 64，顶部 padding 均为 24 → 56，保存、撤销、重做及低倍 padding 重开通过。并发复跑里跨板文字撤销等候超时一次，同构建单独复跑两类选区各通过 8 轮。检查器和画布浏览器回归共通过 116 项，生产构建、TypeScript 与改动范围 Oxlint 均通过。

候选基于联合分支 `0454c0d55cb7bcb66bdfc757efb8d358e83449d1`，复用其布局尺寸读取函数。用独立数据副本构建并复跑，四次坐标复验和固定高度对照结果相同，长板 6 项和相邻画板 16 轮均通过。

校准证据位于 `data.editor-evidence/followup/gap-calibration/`。`paper-settled-pointer-measurements.json` 记录每一步事件、粉色手柄中心和 gap，`paper-gap-screen-edges.json` 记录截图中的子项边缘。`doop-baseline-settled-pointer-measurements.json`、`doop-integrated-pointer-measurements.json` 和 `doop-fixed-integrated-pointer-measurements.json` 记录 Doop 两个边缘、命中、预览、保存和撤销。`paper-pointer-measurements.json` 和 `paper-missed-grip.json` 保留两类采证差异，`pressure-integrated/results.json` 为联合构建的完整复跑。

## 环境、复跑与证据

- Doop 使用隔离个人版、Chromium 158.0.8127.108。Paper 使用本机 0.5.19（构建 `261113wtgdq1unn`），在已获准的「临时研究 · Doop 交接清单 · 20261205」内通过编辑器粘贴建立独立测试页「编辑复验 · 相邻与长板」。对照手势在两个产品的浏览器里完成，实际视口 1500 × 810，DPR 2。原生窗口用于准备测试页。官方文档提供快捷键和 Flex 更新的出处。 [Paper 下载](https://paper.design/downloads) · [Paper 支持](https://paper.design/docs/support) · [Paper 更新记录](https://paper.design/build-log)
- 两边均记录两板间实际 pointerdown 时间戳。Paper 加测一次按键节奏，双击跨板相隔 93 ms，深选相隔 54 ms。Doop 最后一轮完整复跑的深选间隔为 13–18 ms，双击间隔为 14–17 ms。两边可对照目标归属和可见反馈，重复次数、手势节奏、容器布局和低倍比例有差异。
- 截图位于本工作区的 `data.editor-evidence/followup/`。跨板基线见 `baseline-selection/selection-double-failure-0.png` 和 `sequential/results.json`，提示重叠见 `matched/flex-26-bottom-stack-padding-top-preview.png` 和 `flex-tooltip-before/results.json`。修复后的 `final-matched/results.json` 含点击时间戳、节点 ID、拖动前坐标、命中宽度和重开结果，`final-matched/selection-*.png`、`final-matched/flex-*.png` 为 Doop 画面。Paper 图包含 `paper-double-100-edited.png`、`paper-deep-100-edited.png`、`paper-gap-100-scrolled-preview.png`、`paper-padding-top-100-scrolled-preview.png`、`paper-gap-low-scrolled-preview.png` 和 `paper-gap-after-reload.png`，补测节奏见 `paper-pressure-timestamps.txt`。
- Node 26.13.1 的生产构建、TypeScript、改动范围 Oxlint 通过。跨板修复的浏览器回归 6 个文件共 101 项通过，手柄提示另走同一生产构建复跑脚本。原生输入法、双客户端和右侧填满裁切见联合验收分工。

用空白个人版数据目录重跑。使用空闲端口，脚本会自动创建两个合成项目，`CHROME_PATH` 可指定 Chromium。

```sh
bun run build
PORT=54924 DEFAULT_LOCALE=zh-CN DOOP_DATA_DIR="$(mktemp -d)" bun run start:personal
```

```sh
node scripts/bench/paper-editing-pressure.mjs http://127.0.0.1:54924 ./data.editor-evidence/followup/gap-calibration/pressure-integrated
```
