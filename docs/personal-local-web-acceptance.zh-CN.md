# Doop 本机网页版验收

12 月 6 日上海时间 08:30 先验收本机网页版。打开 [Doop 首页](http://127.0.0.1:14980/) 或 [交接清单中文样例](http://127.0.0.1:14980/c/UBzUM3EhCS)。样例由干净数据目录从三页项目备份恢复，可直接打开编辑。

## 普通用户启动和恢复

验收机桌面的「Doop 12月6日验收 → 网页版」提供首页、样例和「启动或恢复Doop网页版.command」。也可从本工作区运行管理入口。`start` 会复用已启动的本次网页进程。

```zsh
preview="$PWD/data.paper-web-acceptance"
version=$(<"$preview/active-sha")
"$preview/releases/$version/node" "$preview/manage.mjs" status
"$preview/releases/$version/node" "$preview/manage.mjs" start
```

需要重启时，把最后的 `start` 换成 `restart`。启动程序以当前用户运行已打包的 Node 和生产版 `scripts/start-personal.mjs`，固定监听 `127.0.0.1:14980`。浏览器窗口或原桌面试用版退出后，网页进程可继续运行。

版本目录为 `data.paper-web-acceptance/releases/<完整提交>`。`active-sha` 记录当前构建，`workspace` 单独保存项目和授权，`logs/service.log` 可检查启动或保存状态。准备新版后，先用恢复入口的 `stop` 有序退出后台，再替换 `active-sha` 并运行 `start`。相同端口和数据目录保留现有项目直链。

## 人工验收

1. 打开中文样例，从左侧切换三页。选中工作版的标题或矩形，在右栏修改一个属性，撤销后重新打开项目。
2. 返回首页按 ⌘K 搜索「交接清单」。按 Enter 打开结果，按 Esc 收起。用不会匹配的内容查看空结果。
3. 在已恢复的项目中打开任意画板，通过左下「外部 Agent」查看本机连接。按画板 ID 指定目标，让独立客户端分开保存标题和断点，最后结束工作。确认目标动画出现并收起、旁边画板不受影响。
4. 查看线性和径向渐变、Shader 图库及属性，再查看潮汐记录样包里的母件、实例、插槽、局部覆盖和原生 HTML。网页版证据和离线样包见桌面「网页版 → 验收说明.md」。

当前是阶段试用。网页操作、隔离 Chromium 回归、离线接收和已保存的 macOS 桌面取证按实测构建记录。完整的 Paper 对照与最终产品级验收沿用 [个人版产品规范](personal-local-product-requirements.zh-CN.md)。
