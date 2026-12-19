#!/usr/bin/env python3
"""生成无白底、无光晕的透明品牌标记。

输入：public/starlight-mark-src.png（用户提供的原始位图，白底 + 柔光）
输出：public/starlight-mark-v3.png（RGBA，背景全透明，笔画实心带品牌色）

处理链：
1. 先放大到 4 倍并轻度高斯去噪，压掉原图的噪点；
2. 亮度反推覆盖率 alpha = 255 - luma，去掉白底；
3. 阈值 + 归一化，把原图自带的柔光光晕压成 0，只留笔画；
4. 连通域找出中央四角星，单独染品牌紫；
5. 裁到墨迹包围盒后重新对位（bbox 居中或按中央星对位），画成正方形画布。

依赖：Pillow、numpy
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

# 笔画与中央星配色，与 src/index.css 的 --ink / --brand 保持一致。
INK = (36, 31, 71)      # #241f47
STAR = (106, 85, 232)   # #6a55e8

# 阈值参数：T_HALO 把柔光光晕压成 0，A_SOLID 把最深的笔画拉到满不透明。
T_HALO = 72
A_SOLID = 183
# 覆盖率做 gamma 校正：笔画在 30px 这种小尺寸下才不会糊成灰影。
GAMMA = 0.65

UPSCALE = 4          # 先放大再取阈值，避免小图噪点变成椒盐
DENOISE = 2.0       # 去噪高斯半径（放大后的像素）
CANVAS = 512
FILL = 0.80         # 标记在画布里的占比


def coverage(src: Image.Image) -> np.ndarray:
    """从白底位图反推出笔画覆盖率，0~1。"""
    big = src.convert("RGB").resize((src.width * UPSCALE, src.height * UPSCALE), Image.LANCZOS)
    grey = big.convert("L").filter(ImageFilter.GaussianBlur(DENOISE))
    raw = 255.0 - np.asarray(grey).astype(np.float32)
    return np.clip((raw - T_HALO) / (A_SOLID - T_HALO), 0.0, 1.0)


def star_mask(cov: np.ndarray) -> np.ndarray:
    """中央四角星：强墨迹连通域中，质心最靠近整体质心的那一块。"""
    strong = cov > 0.85
    h, w = strong.shape
    seen = np.zeros_like(strong)
    ys, xs = np.nonzero(strong)
    total_cx, total_cy = xs.mean(), ys.mean()
    best: tuple[float, list[tuple[int, int]]] | None = None
    best_score = 1e18
    for sy, sx in zip(ys, xs):
        if seen[sy, sx]:
            continue
        stack = [(sy, sx)]
        seen[sy, sx] = True
        cells: list[tuple[int, int]] = []
        while stack:
            y, x = stack.pop()
            cells.append((y, x))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and strong[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
        cy = sum(c[0] for c in cells) / len(cells)
        cx = sum(c[1] for c in cells) / len(cells)
        # 面积要大（排除零星噪点），质心要靠中心（排除弧线上的端点圆点）
        if len(cells) < 120:
            continue
        score = (cx - total_cx) ** 2 + (cy - total_cy) ** 2
        if score < best_score:
            best_score = score
            best = (score, cells)
    star = np.zeros_like(strong)
    if best is None:
        return star
    for y, x in best[1]:
        star[y, x] = True
    grown = Image.fromarray((star * 255).astype("uint8"), "L").filter(ImageFilter.MaxFilter(7))
    return np.asarray(grown) > 127


def build(src_path: Path, out_path: Path, align: str) -> None:
    src = Image.open(src_path).convert("RGB")
    cov_raw = coverage(src)
    star = star_mask(cov_raw)
    cov = np.power(cov_raw, GAMMA)

    mask = Image.fromarray((cov * 255).astype("uint8"), "L")
    star_img = Image.fromarray((star * 255).astype("uint8"), "L")

    ys, xs = np.nonzero(cov > 0.12)
    box = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
    mark = mask.crop(box)
    star_crop = star_img.crop(box)

    scale = (CANVAS * FILL) / max(mark.width, mark.height)
    tw = max(1, round(mark.width * scale))
    th = max(1, round(mark.height * scale))
    mark = mark.resize((tw, th), Image.LANCZOS)
    star_crop = star_crop.resize((tw, th), Image.LANCZOS)

    canvas = Image.new("L", (CANVAS, CANVAS), 0)
    star_canvas = Image.new("L", (CANVAS, CANVAS), 0)

    if align == "star":
        ay = np.asarray(star_crop) > 127
        if ay.any():
            ssy, ssx = np.nonzero(ay)
            anchor_x, anchor_y = float(ssx.mean()), float(ssy.mean())
        else:
            anchor_x, anchor_y = tw / 2, th / 2
    else:
        anchor_x, anchor_y = tw / 2, th / 2
    off_x = round(CANVAS / 2 - anchor_x)
    off_y = round(CANVAS / 2 - anchor_y)
    canvas.paste(mark, (off_x, off_y))
    star_canvas.paste(star_crop, (off_x, off_y))

    ink_layer = Image.new("RGBA", (CANVAS, CANVAS), INK + (255,))
    ink_layer.putalpha(canvas)
    star_layer = Image.new("RGBA", (CANVAS, CANVAS), STAR + (255,))
    star_layer.putalpha(Image.fromarray(
        np.minimum(np.asarray(canvas), np.asarray(star_canvas)), "L"))
    out = Image.alpha_composite(ink_layer, star_layer)

    # 边缘再柔化一点，避免硬边在浅底上显出锯齿
    out.putalpha(out.getchannel("A").filter(ImageFilter.GaussianBlur(0.5)))
    out.save(out_path)
    print(f"wrote {out_path} ({out_path.stat().st_size} bytes, {CANVAS}x{CANVAS})")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="public/starlight-mark-src.png")
    ap.add_argument("--out", default="public/starlight-mark-v3.png")
    ap.add_argument("--align", choices=["bbox", "star"], default="bbox")
    args = ap.parse_args()
    build(Path(args.src), Path(args.out), args.align)


if __name__ == "__main__":
    main()
