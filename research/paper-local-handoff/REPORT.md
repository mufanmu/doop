# Doop 个人本地画布：从开工到第二次交接

**建议先验收一条完整路径：新电脑免账号打开画布 → 外部 Agent 经本机 MCP 分步编辑 → 人能定位每一步 → 重开后继续。** 把这条路径列为 144 的首个验收门槛。接下来做整项目的可恢复备份，再做能交给开发者的离线包。现有 Doop 已有画布、组件、主题、版本和分段渲染，投入应集中在本地身份、持久化边界和交接质量。

**排期依据。** 第一，本机安装 Paper Desktop 仍会遇到账户和服务配额。本次能用编辑器创建文件、手工导出，MCP 新建文件却被周额度拦下。第二，Paper 的价值在可见的逐组设计及可编辑结构。官方演示的同一张画板先出现色板，再增加其他内容。Doop 主分支已经能广播真实分段，值得复用。第三，实测 Paper 的 React 导出在 375 px 视口仍占 640 px，两枚按钮都变成了 `div`。第二次交付要把可复用设计数据、断点与手写行为分别交清。[Paper 更新记录](https://paper.design/build-log) · [官方演示出处](https://paper.design/blog/a-real-space-to-design-in-the-age-of-agents) · [本轮浏览器测量](evidence/measurements.json)

调研日 **2026-12-05（上海）**。会话运行记录 `turn_context` 显示 `gpt-6.2-astra / ultra`。范围为个人本地编辑器，人在外部 Codex 等客户端发指令，Doop 显示目标、过程和结果。143 的内嵌直连仍有可复用验证。以下排期以外部本机 MCP 为主入口。

## 哪些已经可以作为开发基线

| 现场状态 | 证据与范围 | 排期处理 |
|---|---|---|
| 本机主分支已有 | `main` 与本地 `origin/main` 同指 `ad8bde0`。画布、图层、四个右侧标签、英文和巴西葡语、HTML/CSS 渲染、原型、记忆、组件、变量和主题、既有 MCP 与 CLI 均可查。桌面壳默认连接服务；服务自托管可用 PGlite。 | 从主分支拿编辑与存储核心。保留既有云模式的权限边界。 |
| 143 分支已验收 | 本次研究 checkout 的产品基线与 `mufanmu/codex-canvas-direct` 均为 `e81f8f4`，比本地主分支多 1 个提交。Orca Item 143 为 done，事件 e1599–e1600 记录 macOS 窗口中同线程追问、回写、重载、409、停止、CLI 异常后恢复，隔离 MCP 清单为空。往次 86 项 Vitest、88 项 Rust 通过。 | 提取选区范围、版本前置条件、断线后的测试用例。既有入口是登录过的画布 → stdio Codex App Server → 原生工具 → 同源 HTTP；此证据不能验收外部 MCP。 |
| 144 开发中 | Item 144 在 e1607 改为免登录个人桌面、本机 MCP、可见执行和四标签。19:20 上海时间只读复核，状态为 in_progress、末事件 e1607，分支 HEAD 仍为 e81f8f4。现场分支 `mufanmu/canvas-floating-zh-gradient` 从 `e81f8f4` 开发。可见 `src/components/ActivityDock.tsx:143,214` 底部左侧与拖动尺寸、`shared/locales.ts:3` 加 zh-CN、`src/components/GradientFill.tsx:27` 及 `src/lib/gradientFill.ts:9` 的多层背景处理；`server/localPersonal.ts:19,35` 已出现回环配置与本地 owner 恢复逻辑。 | 浮窗、简中、线性/径向渐变、免登录和外部 Agent 都以该任务的同一桌面构建验收。四标签按新语义展示 Agent 活动、历史评论、历史修改、记忆。 |
| 未知 | 本轮只读查看 144 工作区及回执。最终提交、合入、旧数据迁移成功率、干净机器离线首启和两个真实外部 Agent 的冲突行为均需现场验收。本地主分支指针不代表所有远端发布版本。 | 开发中条目不重复立项，不计作完成；用下文 M1–M3 验收门槛跟进。 |

复查入口为 `git show e81f8f4 --stat`、`git branch --contains e81f8f4`、`orca bot item show 143 --json`、`orca bot item show 144 --json`。当前轮在临时目录展开 `git archive e81f8f4`，离线依赖缓存装好后，以 Node 26.13.1 运行 8 个既有测试文件，**107/107 通过**。涉及有条件写入、idle stream、画板历史、选择键、tokens 面板、剪贴板解析及 MCP OAuth 路径。登录、桌面视觉与新 144 改动没有包含在这 107 项中。[测试记录](evidence/doop-tests.txt)

## 使用流程与优先级矩阵

证据强度按结论逐项写明。**实测**指本轮亲自操作或运行；**记录**指固定提交、已有验收或官方发行记录；**文档**指官方支持说明；**演示**指经过剪辑的官方视频；**规划**只给方向。P0 是本地开工与恢复的必要条件，P1 直接影响日常编辑或交接，P2 可以随使用量决定。

| 使用者要做的事 | Paper 能力与证据 | Doop 当前基础 | 下一笔投入 |
|---|---|---|---|
| 在本机打开项目 | 实测 Desktop 新建得到 app.paper.design 文件 URL；本机 CLI 以 stdio 启动 MCP。服务方列 MongoDB 主库、R2 对象存储、WorkOS 身份会话。 | `server/db/index.ts:30` 选择 PG 或磁盘 PGlite；`desktop/README.md:12` 壳选择服务；144 正在接个人身份。 | **P0** 本地启动器打包页面、服务及数据库迁移，无需公网或注册，显示当前项目路径。[Paper 基础设施](https://paper.design/legal/subprocessors) |
| 平移、缩放、找到对象 | 文档：Space 临时抓手、H 常驻，适合全部/选区、回到 100%、吸附网格、按 Option 量距，方向键 1 px、Shift 大步默认 8 px；9 月优化大文件平移。未测 Paper 帧率。 | `README.md:145,179` 有框选、吸附、8%–1600%、选区适配；`ad8bde0` 优化图层合成。 | **P1** 先测大文件手感与命中，减少浮窗挡住选区的情况；记录机型、层数、缩放锚点与延迟。[快捷键](https://paper.design/docs/support) · [更新记录](https://paper.design/build-log) |
| 管理页、画板和层 | 文档/实测：文件 → 页及分隔符 → 画板 → 子层；Cmd 点击深选、Enter/Esc 上下层、Tab 循环兄弟、锁定和隐藏。样例粘贴后有可编辑 Frame 与属性。 | `src/components/LayersPanel.tsx`、`tests/selectionKeys.test.ts`、`README.md:172` 已有页面、frame 和 HTML 元素树。 | **P1** 保留页面/画板/元素稳定 ID；左侧树、右侧属性、Agent 指向与撤销必须指同一节点。[支持文档](https://paper.design/docs/support) |
| 设计自适应排版 | 文档：Flex 包裹、gap/padding 手柄、wrap、resize constraints、fit/fill；Grid 为 planned。采样页在断点如何重排，单个画板宽度不足以说明。 | `README.md:157` 元素级 Flex 属性及真实 HTML；浏览器能渲染媒体查询，是否有完整视觉断点工作流未知。 | **P1** 保存 fluid/fixed、min/max、parent 与显式断点；同一画板切换宽度并比对源码和预览。[更新记录](https://paper.design/build-log) · [路线图](https://paper.design/roadmap) |
| 排中文、管理字库 | 10 月发布字级富文本；支持本地字体优先、字体度量、CJK 保词。实测导出写了苹方家族、粗细、行高，未随 JSX 携带字节或许可证。 | `desktop/README.md:188` 的本机选字体会走所选实例的上传路径；有授权提示、单次读取和大小/集合限制。主分支界面语言清单只列 en、pt-BR，中文内容与界面语言独立。 | **P0** 字体清单、许可与缺字回退；**P1** 简中界面和富文本输入法、字重与换行回归。[更新记录](https://paper.design/build-log) · [Paper Mono 字体许可](https://github.com/paper-design/paper-mono/blob/391e8031bd46736d3bf3c3426bf34785fa94077b/readme.md#license) |
| 改填充、图片与矢量 | 更新记录：多填充、渐变画布手柄及吸附；图像粘贴、上传、图片导出；可导入 SVG，P 绘路径、Enter 改锚点、填充和描边；布尔等仍规划。实测线性渐变与两条 SVG path 进入 React。 | 主分支能显示 CSS 渐变，已有填充、图片、SVG 和路径编辑；144 在做可视线性/径向编辑器。PNG/JPG/PDF 是视觉输出。 | **P1** 先保住色标、角度、径向中心和多层顺序；保存→重开→导出对比。高级矢量、Shader、视频 **P2**。[矢量文档](https://paper.design/docs/svg) · [更新记录](https://paper.design/build-log) |
| 建组件、变量、模式 | 本轮原生 Theme 菜单有 11 类，含文档清单没列的 Opacity。新建 Radius 可独立复制成 CSS。跨文件复制 token 各自更新；模式和 theme classes 在 token 文档路线图；带 props/slots 的组件 coming soon、使用代码组件 in progress。 | `shared/components.ts:2,29,49,72` 有母件、实例、prop、slot、代码路径/名称/用法；`shared/designTokens.ts:21,66` 有 11 类、别名、主题覆盖，Token 编辑器有 mode 值。 | **P1** 直接导出已有语义与实例覆盖，保留引用和模式，不用从导出像素反推组件。[Tokens](https://paper.design/docs/tokens) · [路线图](https://paper.design/roadmap) |
| 说明状态和交互 | 源页含两种状态，Snapshot 捕获了当时的视觉差异。原生导出实测无点击语义；Paper 是否有可交付完整转场图、状态机与事件绑定，本轮未知。 | `shared/prototype.ts:23,96,457` 有 click/hover/press/key/delay 与动作、转场；可指定起始画板；`README.md:290` 有播放。 | **P1** 随包给出触发器、目标、状态与键盘行为；服务调用由业务代码实现。[捕获指南](https://paper.design/snapshot-extension) |
| 让外部 Agent 动手 | 本机 Desktop 暴露 MCP，11 月另有 remote MCP；可以查看树、样式、JSX、读写层或 token、导出和处理评论。官方有插件配置，伙伴 WebMCP 示例需许可、origin 和 auth；未见官方编辑器内核源码。 | `server/mcp.ts:327,605,2147,2457` 有工具/访问检查；`server/actions.ts:2131` 的分段与一次性回放不同；143 的直连另有入口。 | **P0** 外部客户端接项目、本地身份、显示真实目标、进度/中断/同画板冲突。通用插件市场与云 Agent **P2**。[MCP 文档](https://paper.design/docs/mcp) · [官方插件源码](https://github.com/paper-design/agent-plugins/blob/e4635c6e9357b8e5361fbabadbe9287f5c31acff/plugins/paper-desktop/README.md) · [伙伴示例源码](https://github.com/paper-design/webmcp-agent-example/tree/8f27785f135a00e575b68bbd49a990ad6845d7a4) |
| 留批注、回忆决策、回退 | 8 月发布评论，可定位、解决、搜索、筛选；撤销重做、复制文件和 Archive 有记录。持久版本恢复点、分支合并、项目级 Agent 长期记忆和无损跨机恢复属未知。 | 主分支已有四标签和画板历史；`server/store.ts:1403` 会合成并固定 Memory 参考；`tests/frameVersions.server.test.ts:57,97` 验证替换和恢复。 | **P0** 整项目快照；**P1** 将改动、可重放评论、决策和 Agent 运行按对象定位。多人指针、团队权限 **P2**。[更新记录](https://paper.design/build-log) |
| 捕获生产界面，再交开发 | Snapshot 扩展抓当前 DOM 视觉。选区可从右键或导出面板复制 React CSS / Tailwind；SVG、PDF、PNG、视频另走视觉输出。两次 React 剪贴板产物、SSR 和浏览器实测见下文。 | Chrome 捕获前缀与粘贴解析 `src/lib/webCapture.ts:6,59`；Live app sync 脱脚本/输入，默认约 15 分钟冻结；已有 ready/pull/expand/tokens/diff。Figma/Canva/PSD 互通的开源与云端边界见 README。 | **P1** 交付带语义和行为的包、固定版本、资产清单、第二次更新差异。生产源码自动反向合并后置。[快捷键](https://paper.design/docs/support) · [Snapshot 指南](https://paper.design/snapshot-extension) |

## 代理生成时，人实际能看到什么

在 Paper 的官方发布短片中逐秒抽帧。**00:16** 左侧是外部 Claude Code，右侧出现带轮廓的空画板；**00:17** 同一画板顶部出现标题和第一排色块；**00:19** 下方已有新的行；**00:20–21** 镜头展示排版区及文字；**00:22** 转到完整画板与开发环境并列。片长约 64 秒，剪辑与镜头缩放均可见，这几个时间点用于复查出现顺序，不能推算生成耗时。画板轮廓的具体含义也不能单靠视频断定。[官方博文及嵌入视频](https://paper.design/blog/a-real-space-to-design-in-the-age-of-agents) · [播放 00:16–00:22](https://video.twimg.com/amplify_video/2026346707639021568/vid/avc1/1180x720/wrIK3zoBDZt7QVer.mp4#t=16,22)

![Paper 官方演示，同一画板在 16、17、19 秒时的变化](evidence/agent-steps.jpg)

**本机接口提供了另一类证据。** 0.5.19 自带的 `get_guide(paper-mcp-instructions)` 要求按视觉组逐次写入与截图检查；`finish_working_on_nodes` 的工具说明将 working indicator 定位到 artboard，可解除指定画板或本次全部标记，建议并发时指定目标。6 月发行记录有减少 Agent 动画的选项。实测本机建文件写入被 MCP 周额度拒绝，本轮无法观测真正运行时的首次高亮、单次调用内部涂绘、精确颜色/动效时长、中断后的消退或两代理争用同一对象的视觉结果。这些没有纳入 Paper 已验收行为。[官方 MCP 连接文档](https://paper.design/docs/mcp) · [本机工具与配额记录](evidence/field-notes.md) · [更新记录](https://paper.design/build-log)

| 时机 | 建议 Doop 的呈现和可观测条件 |
|---|---|
| 外部客户端连上、只读上下文 | 左下 Agent 活动显示连接者、项目、只读/写入状态。只读查询可以定位查询对象；没有目标或未开始写入时不占画板。 |
| 创建或修改 | 服务接受第一个操作后画板占位有真实 ID 和几何；若编辑已有层，在该层画边框，画板名旁标识执行者。离屏目标给页名/画板名及「定位」；默认维持人的视口。 |
| 多次写入 | 每次落库后发布带 `runId, opId, seq, pageId, frameId, nodeId?, rev` 的变更与目标矩形；先看到标题才能看到后续行，新数据覆盖同一次预览。减少动态效果时仍保留静态边框和文字。 |
| 完成、取消、断线 | 完成必须持久化最终 revision，再撤该运行的标记；取消/断线保留最后已提交步骤并可一键回到起点。超时标为中断，重连从最后 seq 继续；晚到的结束事件不能清除新运行标记。 |
| 并发、人插手 | 不同画板分别显示各自执行者和目标；同画板基于版本串行写，冲突展示双方差异并保留已保存编辑。只读状态不抢占。禁动效或缩小时仍能从标签定位。 |

**Doop 复用点。** 主分支 `append_frame_html(start/done)` 逐段广播；一次性 `set_frame_html` 的打字回放有单独 80 ms tick、2.5–5 s 窗口。现存 streams 以 frameId 索引，闲置阈值 30 s。前端已有画板 `frame:streaming` 徽记、presence 人名和状态轮播。保留这些渲染和事件基础，补每次运行的所有权、已提交版本与元素范围；单次写入的回放只能标成展示效果。仓库 demo 是脚本回放，真实外部客户端必须另验。查 `server/actions.ts:2131,2171,2187,2375,2895`、`server/mcp.ts:2147`、`src/components/LivePresence.tsx:12`、`server/demo.ts:6`。

## 双向交接实测

**运行环境与对象。** macOS、Paper Desktop 0.5.19，官方 Snapshot 0.4.13（商店标注 2026-10-29），Chrome for Testing 159.0.8154.6 临时浏览器配置，仅加载官方扩展。测试页是本轮自建的合成「交接清单」，没有引用用户素材或业务仓库。官方另有可现场选取的播放器卡片，本轮使用中文样例以检验断点、事件和组件。新建文件留在本机已登录账户的 Paper 团队空间，名为「临时研究 · Doop 交接清单 · 20261205」，保留以便复核；没有邀请、分享或发布。两个原始 JSX 注释内保留该样例的文件出处。[官方 Snapshot 实操页](https://paper.design/snapshot-extension) · [Chrome 商店版本](https://chromewebstore.google.com/detail/paper-snapshot/lidfahaahiogmnlccifabccgplofocck) · [研究输入](evidence/source.html)

1. 只对研究目录开 `127.0.0.1` 静态服务。源页用 `TaskRow(label,done)` 生成两个真正的 button，带 SVG、`aria-pressed` 与点击切换。CSS 以 `--accent` 和 `--gap` 定义颜色间距，`max-width:520px` 切成纵向；本地系统字体栈。宽屏为 800 px，捕获 main 的宽度 640 px。
2. 新浏览器配置加载 Chrome 商店发行的扩展，触发其正常工具栏动作并点选 main 边缘；取其输出的 `text/html`，将相同内容送入 Paper 原生粘贴。输出约 15.6k 字符、最外层 `x-paper-html`，有 button、h1、SVG/path 与内联计算结果，未带源函数、`aria-pressed`、断点或命名变量。两种状态以所见文字和背景被保留。[原始剪贴板 HTML](evidence/snapshot.html)
3. 通过 Desktop Dashboard → New file 创建专用空文件，粘贴。属性面板给出 **640 × 206**、24 px 内边距和 12 px 圆角，画布可选择与改属性。选中整张画板，⌥R 提示 Copied as React，保存原文 v1。把圆角改成 20、回车后再 ⌥R，保存 v2。两个文件只差根节点一处圆角样式。Theme 页在捕获后显示 No tokens；另手建 `radius-handoff=20`，右键 Copy 得到独立 CSS。该原生 Token 是单独实验，未绑定到两份原始导出。[原始 v1](evidence/paper-v1.jsx) · [原始 v2](evidence/paper-v2.jsx) · [原生 Token 剪贴板](evidence/paper-token.css)
4. 临时工程安装 React/React DOM 19.2.0，用 Bun 加载原始 JSX，以 `renderToStaticMarkup(createElement(View))` 生成 HTML，加文档、viewport 和零 body margin。打开后能显示两个状态、两个 SVG 和渐变。原始 JSX 是组件片段；HTML 包装、离线复验脚本以及后述手写工程均由研究者提供。[可打开的 v2 静态渲染](evidence/rendered-v2.html)
5. 在全新 Chromium context 设 offline，使用 file URL 打开源页和两份静态输出，测 375、520、521、800 宽及 800 宽的 2 倍视口缩放。记录根宽、方向、gap、SVG 数、按钮数与点击结果。两版导出的 JSX 内都无事件，静态 SSR 只用于检测呈现；点击能力同时核对了原始 JSX。另在临时副本应用 v1→v2→v1，仅更新经审阅的根圆角映射；每次实际点击并校验手写 JS SHA-256。全程测试页面 HTTP(S) 请求数为 0。[测量 JSON](evidence/measurements.json) · [复验脚本](evidence/verify_handoff.py)

| 检查 | 源页面 | Paper 选区复制的工程材料 |
|---|---|---|
| 尺寸 / 布局 | 800 宽时主区 640 × 205.25；375 宽时 327 × 284.5，按内边距换行 | 根 640 × 206，padding 24，组间 gap 12，行内 Flex 仍有用。375 宽时根仍 640，横向溢出。 |
| 断点 / 缩放 | 520 为列、521 为行；800 宽放大 2 倍保持行 | 四个宽度始终为行；视口放大改变可视尺度，无新的断点信息。 |
| 中文 / 字体 / 素材 | 两行文字、系统中英文字体栈、两个 20 px 手写 SVG，无外部文件 | 中文内容、部分家族/字重、两条 path 和线性渐变保留；无字库字节、许可清单。渲染还依赖目标环境字体。 |
| 组件 / 交互 / 无障碍 | 一个 TaskRow 函数、两个 button、两个初始状态与点击逻辑 | 重复两棵 div，标题也成 div。实测 button 数 0、点击未切换；不存在原函数、props、键盘规则或状态流转说明。 |
| 变量 / 二次更新 | 样式可通过变量统一修改；手写实现有可测试行为 | 捕获路径将色值写实，独立 Theme 复制可交付命名变量。v2 的原始差异是 12→20；设计程序没有自动与开发仓库合并。 |

![原始网页在 375 px 视口中切换为两行](evidence/source-375.png)

![同一视口中的 Paper 原始 JSX 渲染，右侧被固定宽度画板截去](evidence/paper-375.png)

**开发者可直接采用的交接摘录。** 以本例说明交付包应增加哪些数据。下面的接口和状态契约是研究者从源页与设计意图整理的；Paper 提供了上述原始 JSX、几何和可单独复制的 Token。

```text
组件 TaskRow(label, done)       对应开发文件 developer/TaskRow.js
标题 交接清单                   28 px / 1.5，保留一级标题语义
容器 max 640，左右内边距 24     两项 gap 12；≤520 单列，>520 双列
实例 A 字号核对 / 待交接        实例 B 图标归档 / 已完成
交互 click / Enter / Space     原生 button 切换 aria-pressed，文字随状态更新
图标 20 × 20                   内联 SVG，装饰图标不读屏
字体 PingFang SC → 系统回退     不随包分发商业或系统字库
本次设计变更 根圆角 12 → 20     业务事件处理函数由开发者维护
```

打开 [开发者示例](evidence/developer/index.html) 即可操作。手写入口、`TaskRow.js`、生成样式独立。每次更换圆角后 JS 散列都为 `4676f9e2…77d85`，点击测试通过；回滚后生成 CSS 哈希恢复到第一次。单字段映射验证了该职责划分，未测试任意业务应用的自动代码合并。要重跑，请在已装 Python Playwright 和 Chromium 的机器从本目录执行 `python evidence/verify_handoff.py`；使用已有浏览器可通过 `CHROME_PATH` 指定。直接阅读静态产物不需 Python、包管理器或 npm。

## 文件、本地性与未知项

| 对象 | Paper 已核验的边界 | Doop 个人版决定 |
|---|---|---|
| 文件与身份 | 新文件在当前团队、带网页地址；官方列主库和身份服务。Dashboard 的 Recents、Files、Archive 与本地 MCP 可用。新空白浏览器配置离线访问 Web 出现 ERR_INTERNET_DISCONNECTED。登录态 Desktop 的断网首启、缓存写回可靠性、私人无账号编辑均未实测。 | 个人模式独立本地身份，不要求邮箱、服务账号或连接模型即可编辑。固定项目路径并令桌面、MCP、备份使用相同项目标识；旧目录有多个 owner 时提供选择和原样回退。[支持文档](https://paper.design/docs/support) · [服务商清单](https://paper.design/legal/subprocessors) |
| 媒体 | HTML 粘贴文档说明 img 与 CSS background-image 涉及上传；Snapshot 本机图片需要开发服务允许特定来源的 CORS。路径、私网图片和离线跨机不能假定随文件同行。样例仅用了无网络依赖的内联 SVG。 | 本地导入复制字节、计算内容哈希。远程素材显式标注 linked/embedded/missing，打包时列缺失，能合法嵌入的转为相对路径。导入来源 URL 作为元数据，不当恢复依据。[HTML 粘贴](https://paper.design/docs/paste/html) · [本机图片](https://paper.design/docs/support/snapshot-local-images) |
| 字体 | Paper 可优先本地可用字体，另有 Google 字体路径；Paper Mono 官方源码带 OFL。本例的系统字体只有名称。某个专用字体的分享权、跨机补齐以及云缓存范围未知。 | 每字族记录 family、PostScript 名、字重/可变轴、散列、来源、许可及回退。用户选择本机引用或许可允许的内嵌；换机辨认同名字族的不同版本，缺字提示可见。[字体源码与许可](https://github.com/paper-design/paper-mono/blob/391e8031bd46736d3bf3c3426bf34785fa94077b/OFL.txt) · [更新记录](https://paper.design/build-log) |
| 版本 / 跨机 | 有撤销重做、短时掉线处理、文件复制、不同设备通过 Web/远程 Agent 访问的产品说明。离线恢复档、持久版本保留周期、断网冲突算法、跨机无损包未知。2025-02-25 融资文中 offline/branching 属愿景。 | 备份必须可由一台无凭据、无原机缓存的电脑恢复。单画板历史供设计回滚；全项目快照同时覆盖组件、主题、资源、评论与记忆。[早期愿景](https://paper.design/blog/seed) · [发行记录](https://paper.design/build-log) |
| 代理与费用 | 本机配置是 Paper CLI 的 `mcp` 子命令；2026-11 另发 remote MCP，可在笔记本关闭时工作。2026-12-05 定价页 Free 100 次 MCP 调用/周、每图 25 MB；Pro 100 万次/周、每图 100 MB。此处影响的是可否反复调试，实际报错提示七天后重置。 | 本地编辑与 MCP 工具调用独立于商业账户。外部客户端若选择云端模型仍有它自己的认证、费用和网络条件；断网验收用本地可运行客户端或确定性 MCP client，联网再验真实 Codex 等客户端。[官方定价](https://paper.design/pricing) · [连接说明](https://paper.design/docs/mcp) |
| 源码与插件 | 官方 agent-plugins 是连接配置与工作流示例；WebMCP 示例嵌入 app.paper.design，文档要求允许 origin 和 auth。Shaders 是可独立依赖的开源渲染库。此次查看的官方仓库未提供可直接自托管整套 Paper 编辑器的实现。 | 复用 Doop 开源内核；样式渲染可按需要单独选用开源库。通用脚本引擎、remote MCP、云 CDN 分发列 P2。[插件源码](https://github.com/paper-design/agent-plugins/tree/e4635c6e9357b8e5361fbabadbe9287f5c31acff) · [WebMCP 示例](https://github.com/paper-design/webmcp-agent-example/tree/8f27785f135a00e575b68bbd49a990ad6845d7a4) · [Shaders](https://github.com/paper-design/shaders/tree/0b37965274993bdc37217cdb70bbbed6360a3b40) |

**资料之间有版本差。** 粘贴 HTML 文档仍有早期富文本限制，2026-10 更新明确新增原生富文本及 Snapshot 格式保留；不可据此推定原始 HTML 的任意样式表都能被导入。路线图将整体主题、原生 Tailwind、矢量工具标为建设中，同时发布日志和界面已经确认其中部分功能。截图和视频仅用来核实可见现象；本轮对代码语义、断点、传输与权限的判断分别来自产物、源码或测量。[粘贴文档](https://paper.design/docs/paste/html) · [更新记录](https://paper.design/build-log) · [路线图](https://paper.design/roadmap)

## 本地架构与交付边界

**工作项目、备份和开发包分别可识别。** 工作项目建议是 OS 应用数据目录下可选择的项目根；PGlite 和 Doop 现有结构作为写入正本，不另造一套可同时写的 canvas JSON。工程中的稳定 ID 索引页面、画板和元素，组件短引用、实例覆盖、token alias、主题、交互、坐标、层级、评论锚点和版本都进入同一次一致性边界。旧画板缺少 ID 时一次迁移、保留来源映射和迁移前恢复点。支持 schemaVersion 与 readerMinVersion，过新只读。

**无损备份。** 近期沿用 `data/pg` 加 `data/assets` 的本地存储，处理仍在写入的 journal/任务，停止并等待 PGlite 退出后复制，或实现经过一致性验证的数据库快照。仅拷贝活库文件夹可能不完整。若旧实例用了 S3/R2，先收全项目实际引用的对象并校验；缺失或无权分发时分别生成「无法无损备份」或「开发包受限」清单。项目备份包含 schema/Doop 版本、所有可恢复对象与引用、字体策略、文件大小和 SHA-256；不可携带登录凭据、外部 Agent 秘钥。先写临时目录并校验，再原子替换清单；失败保留上一份。恢复先到全新路径，检查资源、历史引用和兼容性，再切换。整项目备份与开发包采用不同扩展/标记，避免误当可回写正本。主分支依据为 `server/db/index.ts:38`、`server/storage.ts:6`、`README.md:124`。

**外部 Agent 最小接口。** 推荐优先用本机 stdio 启动小适配器，同用户访问项目服务；若先沿用 144 的 loopback HTTP MCP，则把授权绑定当前 OS 用户、指定项目和连接客户端，使用本机凭证/握手，校验 Host/Origin，不把无账号变成任意本地网页可写。沿用 `buildMcpServer` 的 canvas 权限和写入服务。首版至少支持列项目/页面/画板、读当前选区与稳定节点、读版本化源 HTML 及必要 token/素材元数据、创建画板、按目标提交 patch 或完整段、结束/中断和查最后结果。命名尽量沿用既有 `get_canvas`、`get_frame`、`create_frame`、`append_frame_html` 等；只为缺口增加契约。每次写入带 project、run/op ID、目标和期望版本；重传只产生一次变更。结果返回提交版本、变化的节点和可定位几何，同一事件驱动画布与历史。冲突保留用户新版与 Agent 草案，允许重新读取后应用或另存画板。权限最小到项目/选区，UI 始终可撤销访问。

**面向开发的包。** 复用 Doop 已有两种表示。CLI `pull` 的源文件有 `<doop-use>`、组件 HTML/CSS/JSON；`pull --ready --expand` 取已签认画板及独立渲染 HTML，expanded 产物拒绝 push。Token 可拉取 JSON/CSS/Tailwind；`ComponentCode` 能存路径、组件名和用法。以标记 ready 的冻结 revision 为起点，包里分 `source/`（设计引用与元数据）、`preview/`（展开 HTML、断点和状态）、`assets/`、`fonts/`、`handoff.json`（revision、稳定 ID、源到代码映射、事件、许可证/缺失项）、`changes.json`（与上次交接按对象和属性比较）。代码注入/远程库/字体都要纳入依赖闭包。HTML 自包含不能仅凭能打开来判定。工程师在断网机器打开 preview 并查清单即可工作。参考 `shared/components.ts:49`、`shared/frameCompose.ts:174`、`docs/cli.md:94,108,124,146,225`。

**生产代码的所有权。** 设计侧掌握布局、风格、命名变量、组件实例和声明式原型；生成目录可从固定版本重建；业务仓库掌握真实组件、状态管理、权限、路由、无障碍和测试。映射到已有组件时生成建议 diff 供开发审阅；手编逻辑位于约定的独立路径。开发若改了已生成文件，先比较上次生成基线，两边均改则输出冲突并保留两份，禁止自动覆盖。反向入口支持捕获当前视图为新草案，也可受控导入有身份的 token 或组件映射；默认不从运行时 DOM 推导源码、合并行为或更新已有设计。每次发布记录前一包、hash 与映射，回滚可分别回到设计原版和最后接收的工程交付版。

## 建议排期与验收门槛

复杂度为相对估计，M1/M2/M3 各自可以验收。优先让新建项目在外部 Agent 未连接时也能完成全部手工编辑。

| 阶段 / 依赖 | 负责人应看到的操作与通过条件 | 收益 / 复杂度 |
|---|---|---|
| **M1 免账号本机工作区 + 可见 MCP 写入**。复用 144 与 143 有条件写入的测试思路 | 全新 OS 用户、无 Doop 凭据，桌面打开空项目；无外网仍能建页、框选中文、改渐变、保存、杀进程后重开。用外部真实 Agent 从本机 MCP 依次建板、添标题、改已有子层；录屏与事件日志逐步对齐，界面标执行者与目标。再用本地测试客户端断网复跑。中途断开后屏幕只留最后已提交内容；同板双写被拒一次，异板互不清标。旧项目从备份副本打开，对象数、ID、媒体散列和三张抽样画板可比。 | 去除启动阻力，证实产品主入口；**高**。将左下四标签、简中、渐变的基本操作纳入同构建冒烟。 |
| **M2 无损迁移与开发者首包**。依赖 M1 的稳定 ID、revision 和可恢复写入 | A 机准备两页、多状态、组件覆盖、模式、图片与授权字体，造一条评论、记忆和历史。打备份和 ready 交付包。B 机全新用户、无 cookie/字库缓存、禁止外网，预装离线分发的运行时，复制包后验证哈希；恢复应用后仍能编辑母件、切模式、找历史；双击开发预览，375/520/521/800 四宽和两种状态均可读，找出组件 API、交互和原始资产。缺媒体/不可嵌入字体要指明项目和替代效果；损坏一个 blob/清单，拒绝替换现有项目。 | 第一次交给另一台机器；**中高**。完整项目恢复与只读开发包分别验收。 |
| **M3 重复交接与回滚**。依赖 M2 的清单和冻结版本 | 工程师先加点击与业务测试，设计端改一个 token、一个实例、一个断点；再交包，diff 精确指出三个对象及受影响页面。清洁导出同版本应逐字节一致；手写文件 hash 不变、点击/键盘测试继续通过。双方改同个生成区域须报告冲突；回到 v1 后截图、行为、资产 hash 与 v1 基线复现，设计回退本身另成历史。 | 可维护交付、降低覆盖风险；**中**。 |
| **P1 并行改善日常编辑**。选区与对象 ID 稳定后 | 固定测试机装 20 个画板、每板 100 层及嵌套长文本。以 100%、缩放适配和深层选取测 pan/zoom、缩放中心、Shift 多选、拖跨父层、锁层、细调、撤销/重做、IME 组合输入；录输入到下一帧时延和掉帧率。建议以 P95 输入至反馈≤50 ms 为首个试验门槛，记录刷新率与设备后再定目标。渐变多色标、径向、透明度、位图加渐变叠层经过重开及导出保持。 | 直接改善手感；**中**。性能数字是 Doop 提案。 |
| **P2 观察后决定** | 多人光标/团队权限、跨团队实时库、云端关机运行、实时生产仓库双向同步、全功能布尔矢量、视频/特效等在个人本地路径稳定后评估。若真实用户反复需要某项，再单列复验。 | 单人首版收益较低；复杂度多为**高**。 |

**首轮验收回执应交什么。** 一个离线可开工的本地桌面包、匿名首启到重开的录屏、一段外部 Agent 真实多步操作的事件与分步画面（含一次中断和两个目标）、旧数据恢复报告。把“可安装”“能连 MCP”“一次展示成功”拆成各自可重跑的断言。M2 与 M3 复用本文中文画面作为固定夹具，并另测真实媒体及经过许可的字体。

## 复现、证据与适用范围

- Paper 侧：Dashboard 新建临时文件 → 在 800 px 浏览器运行 [源页](evidence/source.html) → 开启官方扩展、点主卡片留白以选中 main → 粘贴 → 选择最外画板 ⌥R → 改根圆角再复制。对应 [Snapshot 原文](evidence/snapshot.html)、[第一次导出](evidence/paper-v1.jsx)、[第二次导出](evidence/paper-v2.jsx)。此流程未改系统网络，未上传用户素材。
- 浏览器侧：`rendered-v1.html`、`rendered-v2.html` 是真实 JSX 的 SSR 包装；`developer/` 是手工维护策略示例。重新生成静态页只需 React/React DOM 19.2.0 与可加载 JSX 的 Bun；`verify_handoff.py` 在临时目录重放更新/回滚。官方画布没有参与这个离线执行阶段。[浏览器测量](evidence/measurements.json) · [MIME 和工具版本等复现记录](evidence/field-notes.md)
- Doop 侧：源证据行以 `e81f8f4` 为准，144 特例单列。独立副本运行测试后未写入产品、现有设计稿或业务仓库。研究次序截至当日，未对 Paper 编辑器的云端数据库、付费额度恢复、冷启动离线保存或跨机恢复做黑盒证明；也未实际在第二台物理机器恢复 Doop。后两项列为发布验收条件。[本轮测试记录](evidence/doop-tests.txt)

