# 本地制作版开发与回归检查

从 workbench-next 根目录执行。此入口打包单案例的 Apple 芯片 Mac 应用，使用 desktop 的 Electron、electron-builder、esbuild 和本机 Blender、Swift 工具链。运行时只读取包内的制作资源和用户在文稿目录中创建或导入的项目文件。不要把整个开发目录或开发机用户目录放进安装包。

```sh
node --test scripts/*.test.mjs
node desktop/local/build.mjs "$NEW_OUTPUT"
```

NEW_OUTPUT 应指向尚未创建的目录。构建会执行签名验证，并在临时文稿目录内对打包完成的应用执行一次空白启动检查。测试版只使用本机签名。正式分发前还需核对素材许可、Apple 签名和公证，以及另一台 Mac 上的安装与输出。

## 复验

APP 指向生成的 .app。STILL 为工作台试渲 JPG，MOVIE 为实测 MP4。下面三种启动检查通过时会分别输出 empty、image、video。用解包目录启动 Electron 无法检查 ASAR 文件权限。

```sh
node desktop/local/check-bundle.mjs "$APP" "$STILL" "$MOVIE"
```

以下命令会在独立测试目录内执行完整制作。PROJECT_A、PROJECT_B 和 UNPACKED 应各用新路径。两次制作都禁止通过 JavaScript fetch 联网。Blender 分支使用内置人物，UE 分支使用已授权的兼容人物和静态设备 GLB。在资源有限的机器上依次运行。

```sh
desktop/node_modules/.bin/asar extract "$APP/Contents/Resources/app.asar" "$UNPACKED"
node desktop/local/check-local.mjs "$UNPACKED/engine.mjs" "$APP/Contents/Resources/motion" "$PROJECT_A"
node desktop/local/accept.mjs "$UNPACKED/engine.mjs" "$APP/Contents/Resources/motion" "$PROJECT_B" "$PERSON" "$DEVICE"
```

在应用内用同一组模型连续试渲两次，分别改变近处工人头部和一只手腕。点击近处工人特写的「与上一版对比」，确认两张图左右顺序、同帧切换和当前参数均正确。切回总览，检查版本载入和重开保存，再检查全片播放。制作任务的 qc.json 用于核对帧数、音画、曝光与分镜。它无法替代对动作观感、事故事实和安全示范的人工复核。

## 自由创作 1.8

应用首次打开自由创作，案例另设入口。构建时读取 motion/library/rigid-take.blend，scene_pack.py 提取独立人物及示例视图。普通自由项目不读案例时间轴。开发机需有 Three.js 0.187、Blender 5.3、macOS SDK 和 Swift。Pose.swift 和 Foreground.swift 使用 Apple Vision 本地处理，沙盒内命令行运行可能出现 Vision Code 9。发布前须在实际签名及权限配置下复测。

- film-engine.mjs 负责项目目录、视频转码、资源校验、受限路径和 MP4 编码。避免直接从页面接收任意路径，preload.cjs 仅对本机用户选择的 File 取路径。
- free.mjs 连接 GLTFLoader、OrbitControls、TransformControls 与 AnimationMixer。film-track.mjs 对位置、比例做线性插值，对四元数做球面插值。模型文件与节点顺序必须保持稳定。
- retarget.mjs 根据二维躯干中心和比例跟随点击的人物，用局部旋转驱动内置骨骼。模型交叉、缺关节、视角歧义或连续缺失时，禁止把动作草稿当作已验证动捕。纯色背景导出用于检查，原片背景会保留原始人物。
- 自由项目每次导出写入独立目录。快照依赖同项目下的素材。通用项目暂不使用旧版的接触检查、场景自动搭建和 UE 路径。回归命令为 node --test scripts/free-film.test.mjs scripts/motion-studio.test.mjs。两项旧版 Blender 回归用 RUN_LIFT_MCP=1 RUN_LIFT_DETAIL=1 单独启用。
