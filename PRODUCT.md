# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

主要用户是项目制作者本人，在桌面版 Google Chrome 中制作车间安全事故三维复现。已确认日常操作以场景编辑优先：PlayCanvas 场景视口应占主要空间，对象检查与本地指令是辅助工作流。

## Product Purpose

用于车间安全事故三维复现，并为后续电影级视频制作组织角色、场景、镜头和渲染流程。当前成功标准是让制作者清楚地区分真实编辑器状态、本机演示状态和尚未接入的能力，并高效完成已支持的操作。

## Positioning

工作台直接嵌入并保留 PlayCanvas Editor、Charakuru 等现有工具的原生界面与服务边界，不重新仿造三维编辑器；外层负责项目上下文、对象状态、可审核场景补丁和后续工具链衔接。

## Operating Context

本机开发环境，工作台、PlayCanvas Editor 和 Charakuru 分别运行于 127.0.0.1:5173、127.0.0.1:3487 和 127.0.0.1:8766。当前是交互原型，使用本地规则解析器生成位置补丁，通过本机 origin 白名单与 PlayCanvas 通信。

## Capabilities and Constraints

- 已具备工作台外壳、PlayCanvas 和 Charakuru iframe 嵌入、Three.js 程序化预览、本地位置补丁、版本与回执校验、本机浏览器临时状态保存。
- 当前 seed 场景没有车间实体；真实 GPT、VRM/FBX 导入、动作关键帧修改、Blender MCP 转发和 UE 渲染链路尚未完成。
- localStorage 只保存本机临时项目状态，不等于 PlayCanvas 工程保存、服务端持久化或多人同步。
- `/api/ai` 只存在于 Vite 开发服务器，静态构建不包含生产后端。
- 本机服务不得直接暴露到局域网或公网。

## Brand Commitments

产品名为“星际思维 3D 工作台”，必须使用用户提供的星际思维 Logo。打开或操作网站时使用外部 Google Chrome。

## Evidence on Hand

- 真实场景清单：`public/data/scene-manifest.json`，包含 13 项清单资产、375 帧、25 FPS。
- 车间导出资产：`../05_Blender工程/Production_Exports/`。
- 待审核角色：`../04_角色与动作素材/Charakuru审核角色.vrm`。
- 用户 Logo：`public/starlight-mark-v3.png`（透明底、无光晕、中央星对位居中，中央星为品牌紫；由 `scripts/make-logo.py` 从原件 `public/starlight-mark-src.png` 生成）。

## Product Principles

- 场景编辑优先，辅助面板不得挤压主要视口。
- 界面只展示真实可达能力，未完成的能力明确标注且不提供虚假成功反馈。
- 保留开源工具原生工作流与许可证边界。
- 补丁必须可审核、可校验、可确认结果，失败不得静默成功。
