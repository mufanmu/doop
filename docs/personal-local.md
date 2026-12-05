# Doop 个人本地版

个人本地版打开后直接进入画布列表。画布、评论、修改历史和记忆保存在本机的数据目录。macOS 客户端和浏览器可以打开同一工作区。

## 启动

### macOS 本地试用包

在 macOS 使用 `.node-version` 指定的独立 Node 发行版和桌面 Chromium 构建工具链。在仓库根目录执行 `bun install --frozen-lockfile`，然后运行 `node desktop/scripts/build-personal.mjs`。构建会生成经本机签名校验的 `desktop/src-tauri-chromium/target/debug/bundle/macos/Doop 个人试用版.app`。将它复制到个人「应用程序」文件夹，再双击打开。构建生成当前 Mac 架构的包。[桌面构建说明](../desktop/README.md#chromium-shell-the-macos-app)

应用启动内置服务，地址为 `http://127.0.0.1:14960`。工作区位于 `~/Library/Application Support/design.doop.desktop.personal-trial/workspace`。退出应用时服务保存正在提交的修改、关闭数据库并释放端口。应用启动需要该端口空闲。

首页的「恢复项目备份」可以打开 `.doop-backup` 样例。在画板右侧「开发」批准画板后，从「外部 Agent → 连接设置」创建本机密钥并下载交接 CLI。可用应用内置的 `Contents/Resources/personal-service/node` 运行该 CLI。 [交接命令](cli.md#developer-handoff) · [项目备份](project-backups.md)

### 从源码运行或连接独立服务

在仓库根目录安装依赖并构建一次，再启动本地服务。

```sh
bun install --frozen-lockfile
bun run build
bun run start:personal
```

在浏览器打开 `http://127.0.0.1:14700`。服务仅监听本机。默认数据目录是仓库下的 `data.personal`。可通过 `PORT`、`DOOP_DATA_DIR` 和 `DEFAULT_LOCALE` 指定其他端口、数据目录及初始语言。设备上已选的语言优先。

macOS 可用同一仓库的 Chromium 桌面客户端。按桌面构建说明配置工具链后，在 `desktop/src-tauri-chromium` 构建，下列配置生成独立的 **Doop Personal Local.app**。

```sh
DOOP_PERSONAL_DESKTOP=1 DOOP_DEV_URL=http://127.0.0.1:14700 \
  DOOP_APP_URL=http://127.0.0.1:14700 \
  tauri build --debug --bundles app --config tauri.personal.conf.json
```

先启动本地服务，再打开 `target/debug/bundle/macos/Doop Personal Local.app`。已有桌面客户端和个人版使用各自的应用标识与浏览器存储。构建其他端口时，将两个 URL 环境变量及构建配置中的 URL 改为同一个本机地址。 [桌面构建说明](../desktop/README.md)

## 连接外部 Agent

打开画布左下角的 **外部 Agent → 连接设置**，创建一枚连接密钥。一个客户端使用一枚密钥，关闭客户端后可在这里撤销。Doop 只负责画布，模型和账户在外部客户端设置。

将下列 MCP 配置加入 Codex 的 `config.toml`。

```toml
[mcp_servers.doop]
url = "http://127.0.0.1:14700/mcp"
bearer_token_env_var = "DOOP_MCP_TOKEN"
```

设置 `DOOP_MCP_TOKEN` 为刚创建的密钥，再从该环境启动 Codex。想独立试用时，可通过 `CODEX_HOME` 指向新的配置目录，按 Codex 提示完成客户端自己的登录。通用客户端使用 Streamable HTTP，在 `Authorization` 请求头中发送 `Bearer <密钥>`，并保留初始化返回的 MCP 会话 ID。连接设置会提供可复制的客户端配置。 [Codex MCP 配置](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)

把画布地址或画板 ID 交给 Agent。让它按可观察的步骤提交更改，检查每步结果，再对完成的画板调用 `finish_working_on_frames`。画板标记来自实际的 MCP 编辑，断连或停止时清理，已保存的步骤可以继续查看。客户端没有保持事件流时，停止活动的标记会在短暂等待后自动收起。

## 恢复旧工作区

1. 正常停止旧服务，备份完整的旧数据目录，包含 `pg`、`assets` 以及存在时的 `store.json`。保留这份备份用于恢复。
2. 再复制一份用于个人版，用 `DOOP_DATA_DIR` 指向这份副本启动服务。确定只有一个旧所有者时，个人版保留其 ID 及原画布归属。早于账户系统且没有身份线索的个人设计也可恢复。
3. 多账户目录需要确认要恢复的旧所有者。可在旧版中使用本人的原登录状态访问 `/api/auth/get-session`，记下 `user.id`。首次打开新的副本前，把它设为 `DOOP_LOCAL_OWNER_ID`。多人归属不明的旧记录保留在副本中。继续使用旧服务时，恢复步骤 1 的备份。

托管在旧 Doop 里的图片和字体需要随数据一起复制。使用第三方地址的素材要在可访问时另行保存成本地文件。

## 编辑和验证

- 在画布左下方切换 **外部 Agent、评论、修改历史、记忆**。拖顶部、右侧或右上角，分别调整高度、宽度或两者。
- 打开 **设置 → 通用 → 语言** 选择 **简体中文**。重启后沿用此设备的选择。
- 选中画板或有背景填充的元素，从 **填充** 打开渐变。调整线性角度或径向中心，新增、删除或拖动色标，并设置颜色和透明度。一次拖动在松开后保存，也可以一次撤销。渐变可与图片背景共存。

渐变编辑器使用 Colorshot 0.2.0。 [Colorshot](https://orshot.com/open-source/colorshot) · [MIT 许可](../public/third-party/colorshot-LICENSE.txt)
