#!/usr/bin/env python3
"""校验制作方案（plan.schema.json 约定的格式）。

用法：
    python3 validate_plan.py plan.example.json [plan.schema.json]
    python3 validate_plan.py plan.example.json [plan.schema.json] --json

只依赖标准库。装了 jsonschema 时会额外做一次完整 schema 校验。
退出码：0 通过，1 有错误。
加 --json 时只输出一行 JSON：{"ok": bool, "errors": [...], "warnings": [...]}，供工作台等程序读取。
"""

import json
import sys

errors: list[str] = []
warnings: list[str] = []


def err(message: str) -> None:
    errors.append(message)


def warn(message: str) -> None:
    warnings.append(message)


def check_range(value, where: str):
    if not isinstance(value, dict):
        err(f"{where}：帧区间必须是对象")
        return None
    start, end = value.get("start"), value.get("endExclusive")
    if not isinstance(start, int) or not isinstance(end, int):
        err(f"{where}：start 和 endExclusive 必须是整数")
        return None
    if start < 0 or end <= start:
        err(f"{where}：必须满足 0 <= start < endExclusive，实际是 [{start}, {end})")
        return None
    return (start, end)


def unique(items, kind: str) -> set:
    seen = set()
    for item in items:
        item_id = item.get("id")
        if not isinstance(item_id, str) or not item_id:
            err(f"{kind} 里有条目缺少 id")
            continue
        if item_id in seen:
            err(f"{kind} 里 id 重复：{item_id}")
        seen.add(item_id)
    return seen


def check_evidence_holder(item, kind: str, input_roles: dict) -> None:
    item_id = item.get("id")
    evidence = item.get("evidence") or []
    blocked_by = item.get("blockedBy") or []
    if not evidence and not blocked_by:
        err(f"{kind} {item_id}：既没有证据也没有待核实项，等于凭空生成")
    for entry in evidence:
        input_id = entry.get("inputId")
        if input_id not in input_roles:
            err(f"{kind} {item_id}：证据引用了不存在的素材 {input_id}")
            continue
        if input_roles[input_id] == "benchmark" and item.get("confidence") == "confirmed":
            err(f"{kind} {item_id}：对标素材 {input_id} 不能作为已确认事实的证据")


def main() -> int:
    args = [item for item in sys.argv[1:] if item != "--json"]
    as_json = "--json" in sys.argv[1:]
    if not args:
        print(__doc__)
        return 1

    try:
        with open(args[0], encoding="utf-8") as handle:
            plan = json.load(handle)
    except (OSError, json.JSONDecodeError) as problem:
        err(f"无法读取方案文件：{problem}")
        return report(as_json)

    if not isinstance(plan, dict):
        err("方案顶层必须是对象")
        return report(as_json)

    if len(args) > 1:
        try:
            import jsonschema  # type: ignore

            with open(args[1], encoding="utf-8") as handle:
                schema = json.load(handle)
            for issue in jsonschema.Draft202012Validator(schema).iter_errors(plan):
                err(f"schema：{issue.message}")
        except ImportError:
            warn("没有安装 jsonschema，跳过完整 schema 校验")
        except (OSError, json.JSONDecodeError) as problem:
            err(f"无法读取 schema 文件：{problem}")

    for key in ("schemaVersion", "planId", "revision", "inputs", "target", "shots", "assets", "actions", "openQuestions", "acceptanceChecks"):
        if key not in plan:
            err(f"缺少顶层字段 {key}")
    if errors:
        return report(as_json)

    inputs = plan["inputs"]
    input_roles = {item["id"]: item.get("role") for item in inputs if "id" in item}
    unique(inputs, "inputs")

    target = plan["target"]
    fps = target.get("fps")
    duration = target.get("durationSec")
    total_frames = None
    if isinstance(fps, (int, float)) and isinstance(duration, (int, float)) and fps > 0 and duration > 0:
        total_frames = round(duration * fps)
        if abs(duration * fps - total_frames) > 1e-6:
            err(f"target：{duration} 秒 × {fps} fps 不是整数帧")
    else:
        err("target：fps 和 durationSec 必须是正数")

    shots = plan["shots"]
    shot_ids = unique(shots, "shots")
    orders = [shot.get("order") for shot in shots]
    if len(set(orders)) != len(orders):
        err("shots：order 有重复")

    shot_output_ranges = []
    for shot in shots:
        shot_id = shot.get("id")
        output_range = check_range(shot.get("outputRange"), f"shot {shot_id}.outputRange")
        if output_range:
            shot_output_ranges.append((output_range, shot_id))
        source_range = shot.get("sourceRange")
        if source_range is not None:
            checked = check_range(source_range, f"shot {shot_id}.sourceRange")
            if checked and output_range and (checked[1] - checked[0]) != (output_range[1] - output_range[0]):
                err(f"shot {shot_id}：源区间和输出区间帧数不一致")
            source_input = shot.get("sourceInputId")
            if source_input not in input_roles:
                err(f"shot {shot_id}：sourceInputId 指向不存在的素材 {source_input}")
        check_evidence_holder(shot, "shot", input_roles)

    if shot_output_ranges and total_frames:
        shot_output_ranges.sort()
        cursor = 0
        for (start, end), shot_id in shot_output_ranges:
            if start != cursor:
                err(f"shot {shot_id}：输出区间应从第 {cursor} 帧开始，实际是 {start}")
            cursor = end
        if cursor != total_frames:
            err(f"shots 合计 {cursor} 帧，target 要求 {total_frames} 帧")

    assets = plan["assets"]
    asset_ids = unique(assets, "assets")
    entity_owners: dict[str, str] = {}
    for asset in assets:
        asset_id = asset.get("id")
        source = asset.get("source")
        if source == "reuse":
            derived = asset.get("derivedFrom")
            if derived not in asset_ids:
                err(f"asset {asset_id}：derivedFrom 指向不存在的资产 {derived}")
            elif derived == asset_id:
                err(f"asset {asset_id}：不能复用自己")
        if source == "existing" and not asset.get("path"):
            err(f"asset {asset_id}：source 为 existing 时必须给 path")
        if source == "missing" and asset.get("status") != "missing":
            err(f"asset {asset_id}：source 为 missing 时 status 必须是 missing")
        if asset.get("status") == "ready" and source in ("model", "generate", "missing"):
            err(f"asset {asset_id}：还没做出来的资产不能标记为 ready")
        entity_id = asset.get("sceneEntityId")
        if entity_id is not None:
            if not isinstance(entity_id, str) or not entity_id:
                err(f"asset {asset_id}：sceneEntityId 必须是非空字符串")
            elif entity_id in entity_owners:
                err(f"asset {asset_id}：sceneEntityId {entity_id} 已被资产 {entity_owners[entity_id]} 占用")
            else:
                entity_owners[entity_id] = asset_id
            if asset.get("kind") not in ("character", "object", "environment"):
                warn(f"asset {asset_id}：kind 为 {asset.get('kind')} 的资产通常不对应场景实体")

    actions = plan["actions"]
    unique(actions, "actions")
    assets_by_id = {asset.get("id"): asset for asset in assets}
    for action in actions:
        action_id = action.get("id")
        if action.get("assetId") not in asset_ids:
            err(f"action {action_id}：assetId 指向不存在的资产 {action.get('assetId')}")
        elif not assets_by_id[action["assetId"]].get("sceneEntityId"):
            warn(f"action {action_id}：资产 {action['assetId']} 没有 sceneEntityId，动作无法落到场景实体")
        source_range = action.get("sourceRange")
        checked_source = None
        if source_range is not None:
            checked_source = check_range(source_range, f"action {action_id}.sourceRange")
        output_range = action.get("outputRange")
        if output_range is not None:
            checked_output = check_range(output_range, f"action {action_id}.outputRange")
            if checked_source and checked_output and (checked_source[1] - checked_source[0]) != (checked_output[1] - checked_output[0]):
                err(f"action {action_id}：源区间和输出区间帧数不一致")
            if checked_output and total_frames and checked_output[1] > total_frames:
                err(f"action {action_id}：输出区间超出成片总帧数 {total_frames}")
        for mark in action.get("keyMarks") or []:
            frame = mark.get("sourceFrame")
            if not isinstance(frame, int):
                err(f"action {action_id}：keyMarks 的 sourceFrame 必须是整数")
            elif checked_source and not (checked_source[0] <= frame < checked_source[1]):
                err(f"action {action_id}：关键标记帧 {frame} 不在源区间 [{checked_source[0]}, {checked_source[1]}) 内")
        check_evidence_holder(action, "action", input_roles)

    questions = plan["openQuestions"]
    question_ids = unique(questions, "openQuestions")
    known_targets = shot_ids | asset_ids | {action.get("id") for action in actions}
    declared_blocks: dict[str, set] = {}
    for question in questions:
        question_id = question.get("id")
        blocks = set(question.get("blocks") or [])
        declared_blocks[question_id] = blocks
        for target_id in blocks:
            if target_id not in known_targets:
                err(f"openQuestion {question_id}：blocks 指向不存在的条目 {target_id}")

    for kind, items in (("shot", shots), ("action", actions)):
        for item in items:
            for question_id in item.get("blockedBy") or []:
                if question_id not in question_ids:
                    err(f"{kind} {item.get('id')}：blockedBy 指向不存在的待核实项 {question_id}")
                elif item.get("id") not in declared_blocks[question_id]:
                    err(f"{kind} {item.get('id')}：列了 blockedBy {question_id}，但该待核实项的 blocks 里没有它")

    unique(plan["acceptanceChecks"], "acceptanceChecks")
    for check in plan["acceptanceChecks"]:
        output_frame = check.get("outputFrame")
        if isinstance(output_frame, int) and total_frames and output_frame >= total_frames:
            err(f"acceptanceCheck {check.get('id')}：outputFrame {output_frame} 超出成片总帧数")

    return report(as_json)


def report(as_json: bool = False) -> int:
    if as_json:
        print(json.dumps({"ok": not errors, "errors": errors, "warnings": warnings}, ensure_ascii=False))
        return 1 if errors else 0
    for message in warnings:
        print(f"警告：{message}")
    for message in errors:
        print(f"错误：{message}")
    if errors:
        print(f"\n未通过：{len(errors)} 个错误，{len(warnings)} 个警告")
        return 1
    print(f"通过：0 个错误，{len(warnings)} 个警告")
    return 0


if __name__ == "__main__":
    sys.exit(main())
