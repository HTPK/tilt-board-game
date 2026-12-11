# -*- coding: utf-8 -*-
"""Measure hole / obstacle / board positions from mock.png (pixel units)."""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

root = Path(__file__).resolve().parent.parent
img = np.asarray(Image.open(root / "mock.png").convert("RGB")).astype(int)
H, W, _ = img.shape
r, g, b = img[..., 0], img[..., 1], img[..., 2]

# board = pure white area
white = (r > 250) & (g > 250) & (b > 250)
lab, n = ndimage.label(white)
sizes = ndimage.sum(white, lab, range(1, n + 1))
board_lab = int(np.argmax(sizes)) + 1
ys, xs = np.where(lab == board_lab)
board = dict(x0=int(xs.min()), x1=int(xs.max()), y0=int(ys.min()), y1=int(ys.max()))

masks = {
    "A": (r > 230) & (g > 200) & (b < 80),                      # yellow
    "B": (r > 200) & (g > 140) & (g < 200) & (b > 220),         # purple
    "C": (r < 130) & (g > 200) & (b > 200),                     # cyan
    "D": (r < 160) & (g > 190) & (b < 120),                     # green
    "X": (r > 230) & (g < 90) & (b < 90),                       # red obstacle
}
out = {"image": [W, H], "board": board, "items": []}
for name, m in masks.items():
    m = ndimage.binary_closing(m, iterations=2)
    m = ndimage.binary_fill_holes(m)
    lab, n = ndimage.label(m)
    for i in range(1, n + 1):
        yy, xx = np.where(lab == i)
        area = len(yy)
        if area < 60:
            continue
        w = int(xx.max() - xx.min() + 1)
        h = int(yy.max() - yy.min() + 1)
        out["items"].append(dict(
            kind=name, cx=round(float(xx.mean()), 1), cy=round(float(yy.mean()), 1),
            w=w, h=h, area=area, d_area=round(2 * (area / np.pi) ** 0.5, 1)))

json.dump(out, sys.stdout, indent=1)
(root / "tools" / "mock_measure.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
