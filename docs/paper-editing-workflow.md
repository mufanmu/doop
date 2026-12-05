# Paper 操作对照与个人版复验

编辑工作区从 `mufanmu/local-dec6-acceptance` 的 `9fa35b659436ea30c920a689155fd122905cb4ce` 开始。2026-12-05 查到的 Paper Desktop 下载版本为 **0.5.19**，本机应用包同为 0.5.19，构建号 `261113wtgdq1unn`。服务端界面可能独立更新。 [Paper 下载](https://paper.design/downloads)

## 证据范围

- **本轮亲测**是在个人版生产构建上，通过独立 Chromium 配置操作，编辑器视口为 1440 × 900，DPR 1。服务只监听回环，项目、MCP 临时密钥、CLI 配置和恢复目录均独立。未解锁系统或更改已有 Paper、Doop 项目及账户。
- **同源离线对照**复用 `paper-local-handoff-research/research/paper-local-handoff/REPORT.md` 的「交接清单」。Paper 的原生 0.5.19 用 Snapshot 导入并复制 React，本轮读取留存导出。Doop 导入同一源页的初始 DOM 及 CSS，再导出预览。在同一个离线 Chromium 逐次打开两份产物，初始文案均为「字号核对／待交接」与「图标归档／已完成」，视口宽 375、520、521、800，高 600，DPR 1。375 px 时，Paper 留存产物宽 640 px 且为横排，Doop 为 327 px 且为纵排，两份都显示两条 SVG 路径。保留 CSS 的 Doop 路径具有两个原生按钮的语义，原始网页的脚本交互未进入测试产物。导入方式有区别，此项验证仅比较相同初始状态的导出结果。
- **已有 Paper 浏览器实测**在 `/Users/yangfan/.orca/bots/doop/data/paper-ego-reference-seeKAH` 和 `/Users/yangfan/.orca/bots/doop/data/paper-properties-9MYNig`，含 1703 × 1126、DPR 2 的独立界面截图。空白 Scratchpad 选 Frame 会立即出现预设，点击 Phone 仅展开设备名与宽高，切回 Move 恢复 Page/MCP。另一批浏览器截图包含矩形、多选、文字和 Flex 属性。两批均记为浏览器证据。
- **官方证据**包含快捷键文档，以及更新记录中的 Flex 拖拽间距、渐变画布把手、布局约束和 MCP 分组修改。Paper 原生同屏手势、渐变吸附细节和外部实时写入受锁屏与旧调研配额限制，本轮未同场实测。 [Paper 支持](https://paper.design/docs/support) · [Paper 更新记录](https://paper.design/build-log) · [官方 Agent 演示](https://paper.design/blog/a-real-space-to-design-in-the-age-of-agents)

## 工作流与缺口

| 操作                       | Paper 证据                                                                                                          | Doop 基线与本轮结果                                                                                                                                                                                                                                                             | 仍要复验或补齐                                                                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 开画板和选预设             | 浏览器证实 F 打开预设、分类展开、V 回到普通检查器。官方记载 F 和 ⇧F。                                               | 基线已有 F 拖建，合成工作流实测 640 × 320。本轮补 ⇧F 包住选中的独立形状，核对撤销/重做前后几何和源 HTML。沿用已有历史，删除后重建的画板壳使用新 ID。预设共用 `placeFramePreset(name, width, height): Promise<void>`。                                                           | 分类、设备行实际创建和工具栏选中态由界面组接入后联合复验。                                                                                                                                                                               |
| 文字、形状、进入与退出层级 | 官方记载 T、R、Cmd 深选、Enter、Esc 和 ⇧Esc。                                                                       | 基线有绘制、Tab 遍历和 IME 暂存。本轮可用 Enter 打开选中的文字或路径编辑器，Esc 退父级、⇧Esc 清选，⇧Enter 仍可退一级。实测中文输入、R 矩形、O 圆形、⇧连续点击保留三个兄弟选区。                                                                                                 | 系统级中文输入法在 Doop 原生壳未亲测。现有浏览器组合事件测试通过。双击快速跨不同画板仍待压力复验。                                                                                                                                       |
| 导入 SVG 后深选            | 官方记录原生矢量能力及 SVG 导入。Paper 同源双路径样例未测。                                                         | 从 File 的放置图片文件入口导入本仓 `tests/fixtures/paper-editing/multi-path.svg`。普通点击先选导入组，双击和 Cmd 点击得到同一个左路径 ID，Cmd 点击右侧得到另一 ID。方向键只移动右侧 1 px，撤销恢复原始 HTML，重开保留对象 ID、路径、填充、描边和梯度定义。源 SVG SHA-256 一致。 | 属性组独立验证子路径填充、描边。复杂 `mask`、`pattern`、CSS 选择器与重复导入的组合待联合复验。                                                                                                                                           |
| Wrap in Flex 与间距        | 官方更新与 Paper 浏览器右栏显示 Wrap in flex、⇧A，官方演示可拖间距及内边距。                                        | 基线已有 ⇧A 分组和属性面板。本轮给单选 Flex 容器加主轴 gap 与四边 padding 手柄。拖时预览，松手一次保存，Esc 可取消，键盘可按方向微调。中文卡片实测 ⇧A、拖 gap、拖 padding、撤销重做。普通流容器转 Flex 时父级与子项边距同批提交。                                               | 跨行复制间距、旋转或透视对象、按 `space-*` 分布的容器仍使用检查器。需要补长画板中的触控和更低倍缩放。                                                                                                                                    |
| 布局约束与适配             | Paper 浏览器见宽高选项和 Flex 参数。更新记录描述约束与换行。                                                        | 基线有固定、适应、填充、Flex 和 HTML 编辑。本样例在 HTML 标签设置 `max-width: 520px`，画布真实拖东侧手柄由 640 缩到 375，卡片横排变纵排。撤销恢复 640。离线包四宽均检查卡片边界。                                                                                               | 自定义断点用 HTML/CSS 输入。本轮复现 640 宽容器内绝对定位 `left:42px` 的图层选择「宽度模式 → 填满」后右边到 682 px，内容被父层截掉 42 px，撤销能恢复。已交右栏组。样例显式声明两边边距。可视化固定边、混合约束与原生适配节奏待同屏复验。 |
| 画布拖渐变                 | 官方记录线性和径向在画布编辑。原生精确吸附未同场实测。                                                              | 基线只有属性弹层。本轮检查器填充行切出画布端点与色标。径向拖中心。实测线性两层背景、CSS 变量、拖动预览、Esc 取消、角度缩放、一次撤销/重做及重开。卡片自身也拖动了新添线性渐变。                                                                                                 | 目前覆盖可解析的 CSS 线性及部分径向。锥形、重复或多段范围色标、径向半径与方向、渐变颜色直接从画布取色未覆盖。                                                                                                                            |
| 原生变量、母件和实例       | 原生研究可建并复制 Radius Token。官方路线图有组件 props、slots 和代码连接计划。Paper 同样例的实例同步与解除未实测。 | Doop 已有原生组件与变量。画布实测创建颜色变量并绑定矩形，建母件、暴露 slot、插入两个实例，实例甲覆盖 `title` 与 `task-status`，实例乙继承。编辑母件、解除甲、撤销及重开均保留正确关系。本轮修复压缩源码误写隐式 slot，旧显式覆盖继续生效。                                      | 同时覆盖样式、嵌套 slot、历史版本和本地恢复后继续编辑的组合还需联合回归。                                                                                                                                                                |
| 让外部 Agent 修改          | 官方演示分组写入并标记活动画板。旧原生研究遇 MCP 建文件额度限制。                                                   | 个人版约束是 Agent 从外部 MCP 改画布。实测 Cmd+/ 打开外部连接面板，`/` 使用同一入口。脚本经真正的外部 HTTP MCP 会话依次提交两次改动，浏览器等画布文字出现并确认 `mcp-progress` 正在播放，结束工具清掉会话的活动标记。实例乙接收母件变化，甲保有自己的覆盖。                     | 本次用独立 SDK 客户端发确定性调用。真实模型对话、跨机连接、两客户端争同一画板、丢线续作未纳入同一工作流。                                                                                                                                |
| 保存、Dock 和项目备份      | Paper 原生账户及恢复的更多行为见已有研究。                                                                          | 用户定制覆盖免 Doop 账号、默认中文、本机持久化、左下四标签拖宽和拖高。Dock 由 352 × 448 改为 412 × 492，重开后保持。合成项目走实际备份下载与独立新数据目录恢复，读取母件与实例覆盖。                                                                                            | 联合版本需再查账户入口全部隐藏、设置重开和原生壳重启。资产、字体、损坏文件、冲突路线另有现有备份回归。                                                                                                                                   |
| 导出及交开发               | 原生 Paper 的 React CSS/Tailwind 复制和上述 Snapshot 两轮复验。官方文档另有图像/矢量导出。                          | 基线已有交接 CLI。本轮从两个已签认的实例画板导出，母件另附组件定义和代码路径映射。核对 `<doop-use>`、显式 `<template slot>`、颜色变量、中文文案及导出校验。离线测 375、520、521、800，卡片使用实际断点并检查横纵边界。                                                          | 普通 SVG/PNG/PDF 导出的组合、第二次包对手编工程的应用/冲突均由既有各自测试覆盖，本卡未重复验证。                                                                                                                                         |

## 联调与重跑

依次合入 `cffd30e3bf570e8eb8b010b9fc4e6b16d0807a7a`（渐变、预设入口）、`eee667f076dd4e21be955bcd00d3f096a74a2726`（原生组件 slot）、`7efd3590b58e1b0c28864b8f4f092cb4459a39e7`（Flex、键鼠、SVG）、`22dde95d27724fb28f40cece63ad4e017290748d`（快速多选和斜向色标）以及本复验提交。外壳组在设备行点击时调用 `placeFramePreset`。调用沿用当前视图与页面、原生保存和撤销，并在创建后选中画板及退出 Frame 工具。

以 Node 26.13.1 构建。在两个终端分别运行个人版。端口均需空闲，恢复目录需全新。

```sh
bun run build
PORT=54894 DEFAULT_LOCALE=zh-CN DOOP_DATA_DIR="$(mktemp -d)" bun run start:personal
PORT=54895 DEFAULT_LOCALE=zh-CN DOOP_DATA_DIR="$(mktemp -d)" bun run start:personal
```

在另一个终端运行。可用 `CHROME_PATH` 指定本机 Chromium。每次运行均创建合成项目。单跑备份下载时可省略最后一个地址，测试恢复时使用独立空目录，因为备份保留原项目、画板、组件和对象 ID。

```sh
node scripts/bench/paper-editing-workflow.mjs http://127.0.0.1:54894 ./data.editor-evidence/acceptance http://127.0.0.1:54895
node scripts/bench/paper-editing-svg.mjs http://127.0.0.1:54894 ./data.editor-evidence/svg-after
```

同源对照需要既有研究的 `evidence` 目录，包含 `source.html` 和 `rendered-v2.html`。

```sh
node scripts/bench/paper-handoff-compare.mjs http://127.0.0.1:54894 /path/to/paper-local-handoff/evidence ./data.editor-evidence/same-card
```

- `data.editor-evidence/baseline/` 保存基线在普通及 20 画板 × 100 图层的 Chromium 选择、移动、适配与 IME 结果。`first-candidate/` 有首批线性和径向证据。
- `data.editor-evidence/acceptance/results.json` 记录组件、画板、备份恢复、交付包路径、修订散列和四宽测量。`drawn-layout.png`、`resized-artboard-375.png`、`drawn-card-gradient.png`、`component-after-reopen.png`、`mcp-step-1.png` / `mcp-step-2.png`、`preview-*.png` 和 `framed-selection.png` 分别定位可见过程。隔离脚本会撤销 MCP 测试密钥。
- `data.editor-evidence/svg-after/svg-results.json` 记录两条路径、双击与修饰点击实际选区和源文件散列。`svg-path-selected.png` 显示右路径和选中行。
- `data.editor-evidence/same-card/results.json` 和 `doop-*.png` / `paper-*.png` 记录同源初始状态的四宽离线复验。Paper 图来自原生导出的 JSX 在浏览器中的渲染。
- `data.editor-evidence/fill-constraint/` 保留绝对定位填满溢出和撤销测量。`restart-readback.json` 记录个人服务完整停启前后的组件元数据与四张画板源 HTML SHA-256 复核。
- Node 26.13.1 的生产构建、TypeScript 和本轮修改范围的 Oxlint 通过。11 个单元/服务端测试文件共 151 项通过，7 个浏览器测试文件共 111 项通过。此前并发组合跑出现一次 group 点击等待超时，按文件复跑和最终串行浏览器组均通过。

联合验收优先同视口重复人手 F、选预设、V 和 SVG 属性回归，然后检查视觉约束与纵横断点、跨行 Flex、渐变连拖。最后在获准使用的原生窗口复核中文输入法、MCP 双客户端动画和完整重启。以上单卡复验证明事务与导出覆盖到所列路径，其余 Paper 行为依各项证据与缺口单独验收。
