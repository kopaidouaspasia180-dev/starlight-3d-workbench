# 星际思维 3D 工作台 · macOS

桌面端将 Pi 运行时、工作台网关与前端、PlayCanvas 离线编辑器一并装入应用。主进程在本地监听 5197 和 3497，退出应用时一并关闭。应用占用端口时会给出提示，不会结束其他程序。5173 和 3487 仍归原网页版使用。角色页仅对本机 5173 上的独立角色工作室提供 Chrome 入口。

## 运行与安全

- 当前工程的选择保存在用户资源库的 Application Support/Starlight3D/project-next.json。projectRoot 指向 starlight-3d-workbench 目录，素材位于上一级。全新安装默认在文稿目录建立空工程。可通过「工程」菜单切换到现有的可信工作台工程。
- 使用工程的 .env.local 或在「模型设置」中选取配置文件。所需字段为 STARLIGHT_LLM_BASE_URL、STARLIGHT_LLM_MODEL、STARLIGHT_LLM_API_KEY。远程需要 HTTPS，本机 127.0.0.1 或 localhost 可用 HTTP。主进程仅读取三个字段，设置中只记录文件路径。模型状态只表示配置存在。
- 工作台界面使用沙箱，禁止网页使用 Node。每次启动生成随机访问凭证，仅在桌面会话对本机 5197 的请求中注入。PlayCanvas 使用独立来源 3497。每个工程使用独立持久化分区。导入仅合并新会话的可见文字，草稿须通过校验且不得覆盖已有内容，审批必须重新进行。
- 依赖本机 Python 3 校验方案和处理附件。Sculta、ffprobe、Blender 与插件、UE、Charakuru、Tripo 账号按需在本机分别配置。安装包不携带这些程序、模型密钥、工程示例或素材。选择工程前检查其配置文件来源。

## 构建

在 Apple 芯片 Mac 上使用 Node 24、已有的工作台 npm 依赖和已构建的本地 PlayCanvas 编辑器。桌面构建使用项目内已接入场景补丁的 PlayCanvas 版本。编辑器的源文件和原始 dist 保持不变。

在工作台根目录执行以下命令，输出路径使用新的空位置。桌面依赖可以预先准备，也可设置 DESKTOP_TOOLS 指向含固定版本 Electron 和 electron-builder 的 node_modules。构建工具默认不上传产物。

```sh
npm install --prefix desktop
npm run test:agent
npm run lint
node_modules/.bin/tsc -b
node desktop/build.mjs /tmp/starlight-build
# 执行下行测试之前退出桌面应用，释放 5197 和 3497。模拟模型只在回环地址监听。
node desktop/test-host.mjs /tmp/starlight-build
./desktop/package-mac.sh /tmp/starlight-build /tmp/Starlight3D-arm64.dmg
```

使用本机临时签名，未进行 Apple 公证。正式外部分发须单独完成开发者签名和公证，并核对每个外部组件的许可。
