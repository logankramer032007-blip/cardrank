"""Shared patch features. js/vision.js implements the same maths."""
import numpy as np, cv2
PW, PH = 64, 88
def features(p):  # p: 88x64 BGR uint8
    p = p.astype(np.float32); b, g, r = p[..., 0], p[..., 1], p[..., 2]
    y = .299 * r + .587 * g + .114 * b
    Y = y.reshape(22, 4, 16, 4).mean((1, 3)); m = Y.mean(); s = Y.std() + 8
    c1 = (r - g).reshape(11, 8, 8, 8).mean((1, 3)); c2 = ((r + g) / 2 - b).reshape(11, 8, 8, 8).mean((1, 3))
    k = 1.5 / (m + 24)
    return np.concatenate([((Y - m) / s).ravel(), (c1 * k).ravel(), (c2 * k).ravel()]).astype(np.float32)
def augment(im, rng, level=1.0):
    h, w = im.shape[:2]
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]]); j = rng.normal(0, .016 * level, (4, 2)) * [w, h] + rng.normal(0, .010 * level, 2) * [w, h]
    M = cv2.getPerspectiveTransform(np.float32(src + j), src)
    o = cv2.warpPerspective(im, M, (w, h), borderMode=cv2.BORDER_CONSTANT, borderValue=tuple(int(x) for x in rng.integers(10, 220, 3)))
    k = rng.uniform(0, 2.2 * level); o = cv2.GaussianBlur(o, (0, 0), k) if k > .3 else o
    f = o.astype(np.float32) / 255
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); a = rng.uniform(0, 6.28); t = (np.cos(a) * (xx / w - .5) + np.sin(a) * (yy / h - .5))
    f = f ** rng.uniform(.7, 1.45) * rng.uniform(.55, 1.25) * (1 + t * rng.uniform(0, .6) * level)[..., None] * rng.uniform(.82, 1.18, 3).astype(np.float32)
    if rng.random() < .45:  # foil: colour bands and streaks over the picture, over everything else, or over the whole card
        art = (yy > .115 * h) & (yy < .505 * h) & (xx > .085 * w) & (xx < .915 * w); kind = rng.integers(4); z = (~art if kind < 2 else art if kind == 2 else art | True).astype(np.float32)
        v = (xx * np.cos(a + 1) + yy * np.sin(a + 1)) / rng.uniform(40, 220) * 6.28 + rng.uniform(0, 6.28); d = ((xx - rng.uniform(0, w)) * np.cos(a) + (yy - rng.uniform(0, h)) * np.sin(a)) / rng.uniform(12, 60)
        c = np.stack([.5 + .5 * np.sin(v + o) for o in rng.permutation([0, 2.1, 4.2])], 2) * rng.uniform(.2, .8) + np.exp(-d ** 2)[..., None] * rng.uniform(.2, .9)
        f = f + (1 - np.clip(f, 0, 1) * .6) * np.clip(c, 0, 1) * (z * rng.uniform(.3, 1.1))[..., None]
    if rng.random() < .5:
        cx, cy, r1, r2 = rng.uniform(0, w), rng.uniform(0, h), rng.uniform(.08, .35) * w, rng.uniform(.05, .3) * h
        g = np.exp(-(((xx - cx) / r1) ** 2 + ((yy - cy) / r2) ** 2)); f = f + (1 - f) * (g * rng.uniform(.3, .95))[..., None]
    f = f * (1 - rng.uniform(0, .15)) + rng.uniform(0, .15)  # sleeve haze
    f += rng.normal(0, .02, f.shape)
    return np.clip(f * 255, 0, 255).astype(np.uint8)
