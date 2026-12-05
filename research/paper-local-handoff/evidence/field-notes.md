# 现场记录 · 2026-12-05，UTC+8

## 环境与文件

- 研究与测试仓库基线 `e81f8f4f4255da2f6fd08df94eba63a49d987628`；本地主分支 `ad8bde03065d423ef29362469a7d09f12762cd72`。只读比对工作区，不拉取、不合并产品分支。
- 在本次 Codex 运行记录的 `turn_context` 读取 `model=gpt-6.2-astra, effort=ultra`。Orca worker-show 回执本身只显示 state、activity、workspace。
- Paper 版本通过 `defaults read /Applications/Paper.app/Contents/Info.plist CFBundleShortVersionString` 获得 0.5.19。本机 MCP 注册的可执行程序位于用户目录的 `.paper/bin/paper`，参数是 `mcp`。研究报告只用合成测试数据。
- 19:05 左右，Paper MCP 返回的限制提示为 “Weekly MCP limit reached. It resets in 7 days.”。随后从原生 Dashboard → New file 建立专用文件，通过原生 UI 完成所有写入。原生文件内没有用户素材。打开报告和附件无需该账户。
- 本机实际读到的工具说明把 `finish_working_on_nodes` 标为结束工作并清除所编辑画板的指示器，可指定一组画板；内置指南建议每次写一个视觉组。工具成功连接和读取指南不足以证明本轮多步生成成功。画板上的生成顺序证据来自发布短片。

## 官方示例与来源定位

- [官方 Snapshot 练习卡](https://paper.design/snapshot-extension) 可用于验证养成的操作顺序。研究版改用具备源代码、断点和行为断言的中文卡片。
- [官方媒体出处](https://paper.design/blog/a-real-space-to-design-in-the-age-of-agents)，取文中 2026-02-24 发布演示嵌入的 1180 × 720 MP4。抽取 16、17、19 s 三帧等比缩小，分别标记原始时间。视频受剪辑影响，无法从画面证明哪些效果由网络、选择或工具调用触发。
- [本机图片跨域要求](https://paper.design/docs/support/snapshot-local-images)仅作为边界证据；本轮没有为既有项目或操作系统修改网络配置。原生文件可以从原始 JSX 顶部的文件路径复查。
- [公开源码目录](https://github.com/paper-design)现场 pin：agent-plugins e4635c6e、webmcp-agent-example 8f27785f、shaders 0b379652、paper-mono 391e8031。Paper Mono 的 OFL 与字体打包证明仅适用于该字体。

## 捕获和反向读取

1. 在报告目录运行 `python3 -m http.server 18439 --bind 127.0.0.1`。用新的 Chromium profile 打开 `/evidence/source.html`，视口 800 × 600。
2. 临时配置用 Chrome Web Store 的 Paper Snapshot 0.4.13（ID lidfahaahiogmnlccifabccgplofocck）。只载于测试浏览器。测试驱动触发工具栏 action，聚焦源标签，在主容器留白处选取 main。先置前源标签是必要的；初次安装的欢迎标签可取得焦点。等候扩展写剪贴板，得到 `text/html`，15,584 个字符。原文为 [snapshot.html](snapshot.html)。该文件用于检查，不等同于独立生产页面。
3. 把上述同一 HTML MIME 放到本机剪贴板，原生 Paper 新文件中 ⌘V。UI 显示 Frame、W 640 / H 206、padding 24、radius 12；⌥R 提示 Copied as React。改根圆角为 20，再复制。两次 JSX 用 `diff -u paper-v1.jsx paper-v2.jsx` 对比，仅根圆角一行改值，差异不包含时间戳更新（两次同日）。两版的文件链接均为新建文件本身。
4. 单独检查 Theme 标签，Snapshot 后显示 No tokens。原生菜单支持 Color、Opacity、Radius、Spacing、Container、Breakpoint、Font family、Font weight、Font size、Line height、Letter spacing。新建 radius-handoff，值 20，右键 Copy，得到 [CSS](paper-token.css)。此次未测把该原生 token 绑定到对象之后的 JSX。照片下载、付费视频导出、Figma 保真未实测。
5. 原生 JSX 本身没有业务点击代码。用 Bun 加载 JSX，以 React DOM 19.2.0 生成 [静态页 v1](rendered-v1.html) 与 [静态页 v2](rendered-v2.html)。HTML 头部和 body margin 是研究包装。可复现的 SSR 核心如下，View 取对应实际 JSX 的默认导出。

```js
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import View from './paper-v2.jsx'
const body = renderToStaticMarkup(createElement(View))
```

6. 使用 [verify_handoff.py](verify_handoff.py) 开新离线 context。先比较源页与两份静态页，后在临时副本从根 JSX 中读圆角，更新唯一的生成 CSS。按 v1、v2、v1 运行，比较手写 JS 哈希、点击结果及 CSS 回滚哈希。这个映射是评审过的单属性示例，无法通用于任意 JSX。页面缩放测试通过 `Emulation.setPageScaleFactor(2)` 实施，属于类似捏合的可视视口放大。无关于 Paper 编辑器缩放延迟的推断。
7. 另以空白 Chromium context 尝试在线访问 Paper Web，该次 5s 等待内没读到 body；离线空白 context 打开同网站失败。只证明冷 Web 页面导航条件。详情见 [Web 探测结果](paper-web-check.json)。
8. 仓库既有测试使用临时 `git archive` 副本，测试回执见 [doop-tests.txt](doop-tests.txt)。本轮没有改产品、启动真实用户业务服务、修改系统代理或测第二台物理电脑。真实设计资料未被复制入证据。

## 附件索引

| 文件 | 所属方与复查方法 |
|---|---|
| source.html / source-wide.png / source-375.png | 研究输入与原始页面截图；点击两行可验证状态。 |
| snapshot.html | Paper Snapshot 的原始剪贴板，搜索 button、SVG、linear-gradient，再查 @media、TaskRow。 |
| paper-v1.jsx / paper-v2.jsx | Paper 原生 Copy as React；搜索 width、gap、fontFamily 和 path，对比变更。 |
| paper-token.css | 原生 Theme 单项复制，单独于 JSX。 |
| rendered-v1.html / rendered-v2.html / paper-375.png | 研究者的真实 JSX 静态包装及 375 px 呈现。 |
| developer/index.html、TaskRow.js、generated.css | 研究者的可运行开发样例；CSS 可替换，JS 由开发方维护。 |
| verify_handoff.py / measurements.json | 复验输入及结果，含 v1→v2→v1、HTTP 请求、组件和视口断言。 |
| agent-steps.jpg | 官方发布视频三帧摘录（非本机录屏）。 |
| doop-tests.txt / paper-web-check.json | 本轮 Doop 回归与隔离浏览器启动探测。 |

