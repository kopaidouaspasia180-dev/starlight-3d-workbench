**桌面版 1.9.0 Beta 4** · [交接、构建、精修自检及已知限制](docs/beta4/交接.md)

# 星际思维 3D 工作台

这是车间安全视频的本机制作工作台。星尘智能体使用 Pi 1.10.0 管理任务，角色、设备、场景、资产与 UE5 仍使用各自的原生工具或页面。

## 星尘智能体

在方案页直接描述目标，在场景页用「AI 编辑」，其余页面点击右上角「星尘智能体」。示例指令为「先核对资产库，用已有设备编排一条 10 秒的安全培训短片。列出还缺的模型，不要生成文件。」

- `src/useWorkspaceChat.ts` 管理工作台会话。多页面共用当前对话，新对话清空上下文，仍属于同一工程。对话、回执、历史草稿与当前任务编号保存在本机浏览器，提供给模型的是最近 12 条消息和工程摘要。长对话的早期附件可能需要重发。切换会话前先结束或停止当前任务。
- `server/pi-agent.ts` 按任务构造 Pi Agent，注册服务端星尘 flash 网关，串行执行工具。任务最多 12 轮、16 步、240 秒，连续 3 步失败停止。单会话同时 1 项，进程同时最多 4 项。新建 GLB 单次任务最多 4 个。停止不会撤回已发出的编辑命令。
- `server/pi-tools.ts` 注册工程、资产、对标、交付、方案核查、草稿提交、场景位置、设备建模和 Blender 读写工具。选「场景摆位」「Blender 精修」「设备建模」会缩小可调用范围。付费图生模型仍在设备页手动操作。未给智能体发布、付费或 UE 渲染工具。
- `POST /api/pi/runs` 创建任务，`GET /api/pi/runs/{id}` 获取状态。后缀 `/claim` 领取一次场景变更，`/approve` 提交执行决定或应用回执，`/cancel` 停止任务，三者均为 POST。刷新后按编号重连，完成结果最多在内存保留一小时或最近 80 项。服务重启后运行中任务失效，不自动重放。
- `/api/pi/agent`、`/api/plan/chat`、`/api/ai` 和 `/api/sculta/ai` 是兼容入口。旧场景接口仅返回提案。旧 Blender 直接执行接口已停用，返回 410。请求限本机同源 JSON。开发服务不得对外暴露。
- 对话会把必要的对话、附件内容、带时间点的关键帧和调用工具得到的信息送到已配置的模型网关。不要上传不适合发往该网关的数据。Blender 脚本以本机权限运行，任何写入前会展示具体脚本并等待单次批准。代码检查不能替代权限隔离，遇到无法核实的操作请拒绝。
- 使用 `npm run test:agent` 跑隔离测试。测试使用本机模拟模型、真实 Pi 与真实 Python 校验器。建模需要本机 Sculta 支持 `--no-fs`，可用环境变量 `SCULTA_BIN` 指定路径。运行 `npm run lint` 和 `npm run build` 检查前端及编译。

## 当前能力

- 打开就是方案对话页：描述片子或附上素材，模型产出制作方案
- 左侧六个入口：方案、角色、设备、场景、资产库、UE5 成片
- 方案草稿、审核结果、对话记录和当前帧号存本机，刷新后接着做；板块跳转同步地址栏，浏览器前进后退可用
- 资产库扫描工程里的三维模型（Tripo 原始模型、Blender 制作导出、UE 导出），带实时三维预览、三角面和尺寸
- UE5 成片页播放 `07_渲染与成片` 里的成片，并显示 UE5 工程状态和像素流是否接入
- 附件会解析成文字一起进对话：文本、PDF、Word、Excel、PPT 读正文，视频附带有时间点的关键帧，不含声音，读不到会明说
- 对话里可以直接改方案，模型在当前方案上改并把版本号加一
- 方案经人工审核后送到场景；未审核时场景时间线是空的
- 右侧方案面板按板块展示镜头表、资产清单、动作时间轴、待核实、验收点和制作假设
- 模型产出的方案先按 JSON Schema 检查，再由 `plan/validate_plan.py` 做业务校验。错误回传给模型，未通过的方案不进入审核
- 场景时间线由已审核方案生成：镜头轨、按资产分组动作轨、关键标记和验收点，只读
- Three.js 车间场景预览，按需加载，可拖动旋转、滚轮缩放和重置视角
- 主机床、主角、同事和安全帽的对象选择，检查器显示当前镜头、位置、补丁记录和「尚未接入」清单
- 场景摆位在模型调用失败时可回退到本地规则。补丁内容、执行记录和失败原因都会显示
- 局部场景补丁的本地回放状态、版本校验和 PlayCanvas 回执校验
- 本机项目临时保存、恢复和重置
- PlayCanvas Editor 的本地离线编辑器嵌入。视口头部可切换 PlayCanvas 编辑器与程序化预览
- Charakuru 角色工作室嵌入。点击左侧「角色」直接打开本机 Charakuru 的原生角色制作界面
- 从 `public/data/scene-manifest.json` 载入当前车间工程的相机、资产和动作清单
- 使用提供的星际思维 Logo

## 启动

```bash
npm ci
npm run dev -- --host 127.0.0.1 --strictPort
```

工作台需要 Node.js 22 或更新版本。`/api/ai`、`/api/plan`、`/api/plan/validate`、`/api/plan/chat`、`/api/plan/attach`、`/api/assets`、`/api/assets/file`、`/api/film`、`/api/film/file`、`/api/film/preview` 由 Vite 开发中间件提供，静态构建产物不包含生产后端。

资产查询工具以只读方式扫描资产目录。打开资产库页面会同步已完成的角色。设备模型以独立的新文件名落入 `../08_设备模型`，不会替换旧模型。

方案校验会调用本机 `python3` 运行 `plan/validate_plan.py`，附件解析调用 `plan/extract_text.py`，两者都只用标准库，不需要额外依赖。默认读取 `plan/plan.example.json`，可以用环境变量换成同目录下的另一个文件：

```bash
STARLIGHT_PLAN_FILE=plan.v2.json npm run dev -- --host 127.0.0.1 --strictPort
```

方案对话需要一个 OpenAI 兼容接口，默认 `http://127.0.0.1:8091/v1`，对外统一显示为「星尘flash」，全部可用环境变量覆盖，密钥不写进代码：

```bash
STARLIGHT_LLM_BASE_URL=http://127.0.0.1:8091/v1 \
STARLIGHT_LLM_MODEL=swe-2-flash-medium \
STARLIGHT_LLM_API_KEY= \
npm run dev -- --host 127.0.0.1 --strictPort
```

附件会先在开发服务器上解析成文字再进对话，单个文件上限 40 MB，正文超过 8000 字会截断：

| 附件类型 | 解析方式 | 进对话的内容 |
| --- | --- | --- |
| 文本、Markdown、CSV、JSON、SRT 等 | 直接解码 | 完整正文 |
| PDF | 系统 Quartz 的 PDFDocument | 文字层正文；扫描件读不到会明说 |
| Word（.docx / .doc / .rtf） | zipfile 读 XML、textutil | 完整正文 |
| Excel（.xlsx / .xlsm） | zipfile 读共享字符串和工作表 | 按工作表分组的行列文本 |
| PPT（.pptx） | zipfile 读每页 | 按页分组的文字 |
| 视频、音频 | ffprobe | 媒体参数，视频另由浏览器提取最多 12 张带时间标记的关键帧，不解析声音 |

读不出内容的附件会在芯片上标红，并告诉模型「没读到内容」，不会假装读过。解析实现只有 `plan/extract_text.py` 一份，只用 Python 标准库和 macOS 自带工具。

打开 `http://127.0.0.1:5173/`。

## 资产库和成片页

- 资产库用 `GET /api/assets` 扫描模型目录，`GET /api/assets/file?id=<来源>:<文件名>` 取文件。浏览器用 three.js 直接渲染 glb 和 fbx，读不到就显示原因。
- 三角面优先用预览里实测的值，Tripo 的 GLB 另有交付清单里的面数可对照。
- 成片页用 `GET /api/film` 读成片参数和 UE5 工程状态（引擎版本、插件、编辑器是否在跑、本工程是否打开），`GET /api/film/file` 支持 Range 拖动。
- UE5 工程里没有 PixelStreaming 插件，所以现在只能看成片文件，看不到编辑器实时画面。接入步骤列在成片页右侧。

## 开源编辑器底座

`opensource/playcanvas-editor` 是 PlayCanvas Editor 的浅克隆，当前固定在提交 `366fcdb`。它保留原仓库的 MIT 许可证文件，并将编辑器的 Logo 和离线页面标题替换为星际思维品牌。

启动本地 PlayCanvas 编辑器：

```bash
cd opensource/playcanvas-editor
npm ci
npm run dev
```

PlayCanvas 要求 Node.js `>=22.22.0`，默认只监听 `127.0.0.1:3487`。工作台默认从 `http://127.0.0.1:3487/index.html` 加载它。也可以通过 `VITE_PLAYCANVAS_EDITOR_URL` 指向另一份本地构建，该地址的来源必须加入 bridge 白名单。

工作台应用补丁时会通过固定本机 origin 白名单的 `postMessage` 把补丁发送给 PlayCanvas 编辑器。编辑器里的 `starlight-bridge` 会先检查全部操作和目标实体，再统一写入位置并返回结果，缺少目标时不会产生部分修改。当前离线种子场景仍是 PlayCanvas 默认的 Box、Plane、Camera、Light，因此 `worker.main` 等车间实体尚未存在，编辑器会返回缺失目标，工作台仅记录本机坐标并标明未同步。车间 FBX 的导入和实体映射是下一步接入工作。

`opensource/mcp-for-blender` 作为独立 MCP 服务保留，当前固定在提交 `4cae3ff`。主线版本从 2.4.0 起使用 GPL-3.0-or-later，因此工作台只通过 MCP 协议连接，不复制其服务端代码。安装 Blender 插件和服务可以使用：

```bash
uvx mcp-for-blender setup
```

Blender 打开并启用插件后，工作台通过本机 9876 端口直接读取场景、发送已授权脚本并读取回执。插件的场景快照最多列 10 个对象。PlayCanvas 与 Blender 的场景状态相互独立。

## Charakuru 角色工作室

角色页由同源 `/app/` 提供，可用 `VITE_CHARAKURU_URL` 覆盖。保留 Charakuru 的原生角色制作界面。当前仅供本机使用，不将其源码随产品打包分发。

## 下一步接入

车间模型导入与实体映射、UE5 渲染和像素流需另行验证。

当前车间工程的源清单来自 `05_Blender工程/Production_Exports/production_scene.json`。UE 导出清单仍由 `05_Blender工程/UE_Exports/workshop_scene.json` 作为后续渲染阶段输入。

## 服务守护（防掉线）

角色页/场景页的内嵌服务（PlayCanvas 编辑器 3487、含角色工作室的工作台 5173）由守护进程保活：

- `node scripts/supervisor.mjs`：每 10 秒健康检查，服务无响应自动重启，日志在 `logs/supervisor.log`。有单实例锁，重复启动会自动退出。
- LaunchAgent `~/Library/LaunchAgents/com.starlight.workbench.plist`（脚本副本在 `~/.starlight/supervisor.mjs`）：开机登录自动运行、守护进程崩溃由系统拉起。修改 supervisor 后需同步副本：`cp scripts/supervisor.mjs ~/.starlight/supervisor.mjs`。
- 前端兜底：服务短暂中断时，角色页/场景页 iframe 上覆盖「正在自动重连」提示层（`useServiceProbe` 每 4 秒探测），服务恢复后自动重新加载 iframe，不再出现裂图。
