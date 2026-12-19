#!/usr/bin/env python3
"""把用户丢进来的素材抽成能塞进对话的纯文本。

只用 Python 标准库 + macOS 自带工具（osascript / textutil / ffprobe），不装任何第三方包：
  文本类      直接按 UTF-8 / GB18030 解码
  PDF         走系统 Quartz 的 PDFDocument，取出真实文字层
  Word        .docx 用 zipfile 读 word/document.xml；.doc / .rtf 用 textutil
  Excel       .xlsx / .xlsm 用 zipfile 读 sharedStrings + sheet
  PPT         .pptx 用 zipfile 读每页 slide
  视频 / 音频  ffprobe 只取技术参数（时长、分辨率、帧率、编码、音轨）

输出一个 JSON 对象到 stdout：
  {"ok": bool, "kind": str, "text": str, "note": str}

读不出内容时 ok 为 false，text 为空，note 说明原因——宁可告诉用户「没读到」，
也不要让模型以为它看过素材。
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import zipfile

MAX_CHARS = 200_000

TEXT_EXTENSIONS = {
    ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".yaml", ".yml",
    ".srt", ".vtt", ".log", ".xml", ".html", ".htm", ".ini", ".toml",
}

MEDIA_EXTENSIONS = {
    ".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".flv", ".mpg", ".mpeg",
    ".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg",
}


def run(command: list[str], timeout: int = 60) -> subprocess.CompletedProcess:
    return subprocess.run(command, capture_output=True, timeout=timeout)


def clip(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if len(text) > MAX_CHARS:
        return text[:MAX_CHARS]
    return text


# ---------------------------------------------------------------- 文本类

def read_plain(path: str) -> dict:
    with open(path, "rb") as handle:
        raw = handle.read()
    for encoding in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return {"ok": True, "kind": "text", "text": clip(raw.decode(encoding)), "note": ""}
        except UnicodeDecodeError:
            continue
    return {"ok": False, "kind": "text", "text": "", "note": "文件不是可识别的文字编码"}


# ---------------------------------------------------------------- PDF

def read_pdf(path: str) -> dict:
    script = (
        'ObjC.import("Quartz");'
        'var url = $.NSURL.fileURLWithPath(%s);'
        'var doc = $.PDFDocument.alloc.initWithURL(url);'
        'var text = doc ? doc.string : null;'
        'text ? text.js : ""'
    ) % json.dumps(path)
    try:
        done = run(["osascript", "-l", "JavaScript", "-e", script], timeout=90)
    except subprocess.TimeoutExpired:
        return {"ok": False, "kind": "pdf", "text": "", "note": "PDF 解析超时"}
    except FileNotFoundError:
        return {"ok": False, "kind": "pdf", "text": "", "note": "本机没有 osascript，PDF 读不了"}

    output = done.stdout.decode("utf-8", "replace").strip()
    if not output:
        return {"ok": False, "kind": "pdf", "text": "", "note": "PDF 里没有文字层，可能是扫描件或图片拼的"}
    return {"ok": True, "kind": "pdf", "text": clip(output), "note": ""}


# ---------------------------------------------------------------- Word

def xml_text(blob: bytes, paragraph_tag: str, text_tag: str) -> str:
    """从 OOXML 里按段落抽文字，段落之间补换行。"""
    content = blob.decode("utf-8", "replace")
    paragraphs = re.findall(rf"<{paragraph_tag}\b.*?</{paragraph_tag}>", content, re.S)
    if not paragraphs:
        paragraphs = [content]
    lines = []
    for paragraph in paragraphs:
        pieces = re.findall(rf"<{text_tag}\b[^>]*>(.*?)</{text_tag}>", paragraph, re.S)
        line = "".join(pieces)
        line = re.sub(r"<[^>]+>", "", line)
        line = (
            line.replace("&lt;", "<").replace("&gt;", ">")
            .replace("&quot;", '"').replace("&apos;", "'").replace("&amp;", "&")
        )
        if line.strip():
            lines.append(line.strip())
    return "\n".join(lines)


def read_docx(path: str) -> dict:
    try:
        with zipfile.ZipFile(path) as archive:
            blob = archive.read("word/document.xml")
    except (zipfile.BadZipFile, KeyError):
        return {"ok": False, "kind": "word", "text": "", "note": "这不是能识别的 .docx 文件"}
    text = xml_text(blob, "w:p", "w:t")
    if not text.strip():
        return {"ok": False, "kind": "word", "text": "", "note": "文档里没有可读文字"}
    return {"ok": True, "kind": "word", "text": clip(text), "note": ""}


def read_legacy_word(path: str) -> dict:
    if not shutil.which("textutil"):
        return {"ok": False, "kind": "word", "text": "", "note": "本机没有 textutil，旧版 Word 读不了"}
    done = run(["textutil", "-convert", "txt", "-stdout", path])
    text = done.stdout.decode("utf-8", "replace")
    if not text.strip():
        return {"ok": False, "kind": "word", "text": "", "note": "文档里没有可读文字"}
    return {"ok": True, "kind": "word", "text": clip(text), "note": ""}


# ---------------------------------------------------------------- Excel

def read_xlsx(path: str) -> dict:
    try:
        archive = zipfile.ZipFile(path)
    except zipfile.BadZipFile:
        return {"ok": False, "kind": "excel", "text": "", "note": "这不是能识别的 .xlsx 文件"}

    with archive:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in archive.namelist():
            blob = archive.read("xl/sharedStrings.xml").decode("utf-8", "replace")
            for item in re.findall(r"<si\b.*?</si>", blob, re.S):
                pieces = re.findall(r"<t\b[^>]*>(.*?)</t>", item, re.S)
                shared.append(re.sub(r"<[^>]+>", "", "".join(pieces)))

        sheets = sorted(
            name for name in archive.namelist()
            if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", name)
        )
        if not sheets:
            return {"ok": False, "kind": "excel", "text": "", "note": "工作簿里没有工作表"}

        blocks = []
        for index, name in enumerate(sheets, start=1):
            blob = archive.read(name).decode("utf-8", "replace")
            rows = []
            for row in re.findall(r"<row\b.*?</row>", blob, re.S):
                cells = []
                for cell in re.findall(r"<c\b[^>]*>.*?</c>", row, re.S):
                    head = cell.split(">", 1)[0]
                    value = re.search(r"<v>(.*?)</v>", cell, re.S)
                    inline = re.findall(r"<t\b[^>]*>(.*?)</t>", cell, re.S)
                    if 't="s"' in head and value:
                        position = int(value.group(1))
                        cells.append(shared[position] if position < len(shared) else "")
                    elif inline:
                        cells.append("".join(inline))
                    elif value:
                        cells.append(value.group(1))
                    else:
                        cells.append("")
                if any(item.strip() for item in cells):
                    rows.append("\t".join(cells))
            if rows:
                blocks.append(f"## 工作表 {index}\n" + "\n".join(rows))

    if not blocks:
        return {"ok": False, "kind": "excel", "text": "", "note": "工作簿里没有可读数据"}
    return {"ok": True, "kind": "excel", "text": clip("\n\n".join(blocks)), "note": ""}


# ---------------------------------------------------------------- PPT

def read_pptx(path: str) -> dict:
    try:
        archive = zipfile.ZipFile(path)
    except zipfile.BadZipFile:
        return {"ok": False, "kind": "ppt", "text": "", "note": "这不是能识别的 .pptx 文件"}

    with archive:
        slides = sorted(
            (name for name in archive.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)),
            key=lambda name: int(re.search(r"(\d+)", name.split("/")[-1]).group(1)),
        )
        blocks = []
        for index, name in enumerate(slides, start=1):
            text = xml_text(archive.read(name), "a:p", "a:t")
            if text.strip():
                blocks.append(f"## 第 {index} 页\n{text}")

    if not blocks:
        return {"ok": False, "kind": "ppt", "text": "", "note": "演示文稿里没有可读文字"}
    return {"ok": True, "kind": "ppt", "text": clip("\n\n".join(blocks)), "note": ""}


# ---------------------------------------------------------------- 视频 / 音频

def read_media(path: str) -> dict:
    if not shutil.which("ffprobe"):
        return {"ok": False, "kind": "media", "text": "", "note": "本机没有 ffprobe，素材参数读不到"}
    done = run([
        "ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", path,
    ], timeout=90)
    if done.returncode != 0:
        return {"ok": False, "kind": "media", "text": "", "note": "ffprobe 读不出这个文件"}
    try:
        info = json.loads(done.stdout.decode("utf-8", "replace"))
    except json.JSONDecodeError:
        return {"ok": False, "kind": "media", "text": "", "note": "ffprobe 输出无法解析"}

    duration = float(info.get("format", {}).get("duration", 0) or 0)
    lines = []
    for stream in info.get("streams", []):
        if stream.get("codec_type") == "video":
            rate = stream.get("avg_frame_rate", "0/1")
            fps = ""
            if "/" in rate:
                numerator, denominator = rate.split("/", 1)
                try:
                    if float(denominator) != 0:
                        fps = f"{float(numerator) / float(denominator):.2f}".rstrip("0").rstrip(".")
                except ValueError:
                    fps = ""
            lines.append(
                "视频轨：{width}×{height}，{fps} fps，{codec}".format(
                    width=stream.get("width", "?"),
                    height=stream.get("height", "?"),
                    fps=fps or "?",
                    codec=stream.get("codec_name", "?"),
                )
            )
        elif stream.get("codec_type") == "audio":
            lines.append(
                "音频轨：{codec}，{rate} Hz，{channels} 声道".format(
                    codec=stream.get("codec_name", "?"),
                    rate=stream.get("sample_rate", "?"),
                    channels=stream.get("channels", "?"),
                )
            )

    header = f"时长 {duration:.2f} 秒" if duration else "时长未知"
    text = header + ("\n" + "\n".join(lines) if lines else "")
    return {
        "ok": True,
        "kind": "media",
        "text": text,
        "note": "只有技术参数，画面和声音的内容没有被读取",
    }


# ---------------------------------------------------------------- 入口

def extract(path: str) -> dict:
    extension = os.path.splitext(path)[1].lower()
    if extension in TEXT_EXTENSIONS:
        return read_plain(path)
    if extension == ".pdf":
        return read_pdf(path)
    if extension == ".docx":
        return read_docx(path)
    if extension in {".doc", ".rtf", ".rtfd"}:
        return read_legacy_word(path)
    if extension in {".xlsx", ".xlsm"}:
        return read_xlsx(path)
    if extension == ".pptx":
        return read_pptx(path)
    if extension in MEDIA_EXTENSIONS:
        return read_media(path)
    return {"ok": False, "kind": "unknown", "text": "", "note": f"暂不支持 {extension or '无扩展名'} 这种文件"}


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "kind": "unknown", "text": "", "note": "缺少文件路径"}, ensure_ascii=False))
        return 1
    try:
        result = extract(sys.argv[1])
    except Exception as problem:  # 任何意外都要变成一句人话，不能让接口挂掉
        result = {"ok": False, "kind": "unknown", "text": "", "note": f"解析出错：{problem}"}
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
