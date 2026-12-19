# 制作方案格式

规划阶段的唯一产物。输入是文字、视频、文档等素材，输出是下游三个阶段可以直接执行的机器可读方案。

| 文件 | 用途 |
| --- | --- |
| `plan.schema.json` | 格式定义 |
| `plan.example.json` | 用车间机床 15 秒样片的真实数据填写的示例 |
| `validate_plan.py` | 校验器，只依赖 Python 标准库 |
| `extract_text.py` | 附件解析器，只依赖 Python 标准库和 macOS 自带工具 |

## 附件怎么进方案

工作台的 `POST /api/plan/attach` 把用户丢进来的文件交给 `extract_text.py`，抽成文字再拼进对话消息，模型才看得到素材内容。

```bash
python3 extract_text.py 某个文件.pdf
```

```json
{"ok": true, "kind": "pdf", "text": "……", "note": ""}
```

读不出内容时 `ok` 为 `false`、`text` 为空，`note` 写明原因，模型收到的也是「没读到内容」，不会假装看过。视频和音频走 ffprobe，只给时长、分辨率、帧率、编码和音轨，画面与声音内容不读——需要看画面才能确定的事实必须进 `openQuestions`。

## 资产和场景实体的关系

资产可以带 `sceneEntityId`，写它在三维场景里的实体 id。场景阶段靠它把动作和镜头落到具体实体上，一个实体只能被一个资产占用。填了它不代表资产已经导入场景，只表示方案声明了对应关系。动作引用的资产没有 `sceneEntityId` 时，校验器会给出警告：这条动作落不到实体上。

## 硬规则

1. **帧区间一律左闭右开** `[start, endExclusive)`。源帧号从输入素材第 0 帧算起，输出帧号从成片第 0 帧算起。
2. **没有证据的内容不能写进方案。** 每个镜头和动作要么带 `evidence`，要么带 `blockedBy` 指向待核实项，两者都没有就是凭空生成，校验器会拒绝。
3. **对标素材不能当事实依据。** `role: benchmark` 的素材只能做风格参考，用来支撑 `confidence: confirmed` 会被拒绝。
4. **待核实项是双向的。** 镜头或动作列了 `blockedBy`，对应的 `openQuestions[].blocks` 里必须有它。
5. **资产状态不能虚报。** `source` 是 `model`、`generate`、`missing` 的资产，`status` 不能是 `ready`。
6. **镜头必须铺满成片。** 所有 `outputRange` 首尾相接，合计等于 `durationSec × fps`。

`confidence: confirmed` 只对已经写出来的内容负责。它和 `blockedBy` 并存表示部分确认：看得见的部分有证据，看不清的部分不做。

## 下游怎么读

- **资产阶段** 读 `assets`，按 `source` 分流：`existing` 直接用，`reuse` 找 `derivedFrom`，`model` 和 `generate` 排队制作，`missing` 需要人补。
- **场景阶段** 读 `shots` 和 `actions`，按 `outputRange` 摆位和对机位，被 `blockedBy` 挡住的部分保留遮挡、不补演。
- **渲染阶段** 读 `target` 和 `render`，用 `acceptanceChecks` 判定是否通过。
- **人** 读 `openQuestions` 和 `assumptions`，这是需要去核实和确认的部分。

## 校验

```bash
python3 validate_plan.py plan.example.json plan.schema.json
```

装了 `jsonschema` 时会额外做一次完整 schema 校验；没装也照常跑结构、引用和帧数检查。退出码 0 表示通过。

加 `--json` 时只输出一行 JSON，供程序读取：

```bash
python3 validate_plan.py plan.example.json plan.schema.json --json
```

```json
{"ok": true, "errors": [], "warnings": []}
```

工作台的「方案」页面和场景时间线都通过开发服务器的 `POST /api/plan/validate` 调这一个校验器，前端不重复实现规则。校验不通过的方案不会铺到时间线上。
