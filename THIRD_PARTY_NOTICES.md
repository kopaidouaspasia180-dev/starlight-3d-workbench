# 第三方开源组件

## PlayCanvas Editor

- 仓库：https://github.com/playcanvas/editor
- 固定提交：`366fcdbac355d3c03b1bb76bca9adf19c9dce517`
- 许可证：MIT
- 本地代码：`opensource/playcanvas-editor`
- 保留原仓库 `LICENSE` 文件。工作台只替换了离线页面标题、图标和左侧工具栏 Logo。

## MCP for Blender

- 仓库：https://github.com/ahujasid/mcp-for-blender
- 固定提交：`4cae3ff6fd797c89a04a954a27f837d7dbcebc78`
- 当前主线许可证：GPL-3.0-or-later
- 本地代码：`opensource/mcp-for-blender`
- 该项目作为独立 MCP 服务运行，工作台通过 MCP 协议接入，不把其服务端代码打包进前端。

## Pi

工作台 Node 侧直接使用 [earendil-works/pi](https://github.com/earendil-works/pi) 的 `@earendil-works/pi-agent-core`、`@earendil-works/pi-ai` 与 `@earendil-works/pi-schema`，均固定为 1.10.0，采用 MIT 许可证。发布时须保留上游版权及许可声明。
