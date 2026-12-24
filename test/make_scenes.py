"""Composes test photos from reference card images with known answers.
usage: python make_scenes.py <image-dir> <out-dir> [seed]   (images named <cardId>.png)
These are SYNTHETIC scenes. They exercise layout, perspective, glare, sleeves, blur and noise, but they are not real photographs."""
import sys, os, json, glob, numpy as np, cv2
src, out, seed = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 1
os.makedirs(out, exist_ok=True); rng = np.random.default_rng(seed)
files = sorted(glob.glob(src + '/*.png')); CW, CH = 315, 440
def card(f):
    im = cv2.resize(cv2.imread(f), (CW, CH), interpolation=cv2.INTER_AREA); m = np.zeros((CH, CW), np.uint8); r = 14
    cv2.rectangle(m, (r, 0), (CW - r, CH), 255, -1); cv2.rectangle(m, (0, r), (CW, CH - r), 255, -1)
    for x in (r, CW - r - 1):
        for y in (r, CH - r - 1): cv2.circle(m, (x, y), r, 255, -1)
    return im, m
def foil(im, kind, k):
    """Simulated foil: rainbow bands, a repeating stamp pattern and a bright streak. 'reverse' covers all but the picture and border, 'holo' only the picture."""
    H, W = im.shape[:2]; f = im.astype(np.float32) / 255; yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    art = np.zeros((H, W), np.float32); art[int(.115 * H):int(.505 * H), int(.085 * W):int(.915 * W)] = 1; inner = np.zeros((H, W), np.float32); inner[int(.03 * H):int(.97 * H), int(.04 * W):int(.96 * W)] = 1
    m = cv2.GaussianBlur(art if kind == 'holo' else inner * (1 - art), (0, 0), 1)
    a, per, ph = rng.uniform(0, 3.14), rng.uniform(90, 330), rng.uniform(0, 6.28); u = (xx * np.cos(a) + yy * np.sin(a)) / per * 6.28 + ph + .5 * np.sin(yy / 47 + ph)
    rb = np.stack([.5 + .5 * np.sin(u + o) for o in (0, 2.1, 4.2)], 2)
    q = rng.integers(16, 34); cell = np.hypot((xx % q) - q / 2, (yy % q) - q / 2); st = [np.exp(-((cell - q * .33) / 1.6) ** 2), (np.sin((xx + yy) / q * 6.28) > .4).astype(np.float32), cv2.GaussianBlur((rng.random((H, W)) > .985).astype(np.float32), (0, 0), 1.2) * 6][rng.integers(3)]
    b = rng.uniform(0, 3.14); d = (xx - W * rng.random()) * np.cos(b) + (yy - H * rng.random()) * np.sin(b); streak = np.exp(-(d / rng.uniform(25, 90)) ** 2)
    shine = np.clip(rb * (.35 + .65 * st[..., None]) * .75 + streak[..., None] * .8, 0, 1); al = (m * k)[..., None]
    return np.clip((f * np.clip(1 - .35 * al, 0, 1) + (1 - f * .6) * np.clip(shine * al, 0, 1)) * 255, 0, 255).astype(np.uint8)
def background(kind, H, W):
    if kind == 'binder': b = np.full((H, W, 3), 26, np.float32)
    elif kind == 'white': b = np.full((H, W, 3), 214, np.float32)
    elif kind == 'wood':
        y = np.linspace(0, 60, H)[:, None]; g = np.sin(y + 2 * np.sin(np.linspace(0, 4, W))[None]) * 14; b = np.stack([70 + g, 105 + g, 150 + g], 2).astype(np.float32)
    else:
        n = cv2.resize(rng.normal(0, 1, (H // 24, W // 24, 3)).astype(np.float32), (W, H)); b = np.array([90, 80, 70]) + n * 28
    b += cv2.GaussianBlur(rng.normal(0, 1, (H, W, 1)).astype(np.float32), (0, 0), 1.2)[..., None] * 9
    return np.clip(b, 0, 255).astype(np.uint8)
def scene(rows, cols, bg='binder', gap=(16, 16), jitter=0, rot=0, persp=.0, light=1.0, glare=0, blur=.6, maxdim=2400, flip=False, sleeve=True, q=88, drop=0, spin=0, shiny=None, power=(.55, 1)):
    n = rows * cols; pick = rng.choice(len(files), n, replace=False); m = 70
    W, H = cols * CW + (cols - 1) * gap[0] + 2 * m + 2 * jitter, rows * CH + (rows - 1) * gap[1] + 2 * m + 2 * jitter; im = background(bg, H, W); truth = []
    for k in range(n):
        if drop and rng.random() < drop: continue
        r, c = divmod(k, cols); a, mask = card(files[pick[k]]); fk = None
        if shiny: fk = shiny if shiny != 'mixed' else [None, 'reverse', 'holo'][rng.integers(3)]; a = foil(a, fk, rng.uniform(*power)) if fk else a
        x = m + jitter + c * (CW + gap[0]) + rng.integers(-jitter, jitter + 1); y = m + jitter + r * (CH + gap[1]) + rng.integers(-jitter, jitter + 1)
        ang = rng.uniform(-rot, rot) + (180 if flip and rng.random() < .3 else 0) + (90 if spin and rng.random() < spin else 0)
        M = cv2.getRotationMatrix2D((CW / 2, CH / 2), ang, 1); M[:, 2] += [x, y]
        if sleeve and bg == 'binder':  # pocket seam and film
            cv2.rectangle(im, (x - 7, y - 7), (x + CW + 7, y + CH + 7), (62, 62, 62), 2)
        warp = cv2.warpAffine(a, M, (W, H), flags=cv2.INTER_AREA); wm = cv2.warpAffine(mask, M, (W, H))[..., None] / 255.; im = (im * (1 - wm) + warp * wm).astype(np.uint8)
        pts = np.float32([[0, 0], [CW, 0], [CW, CH], [0, CH]]); truth.append(dict(foil=fk, id=os.path.basename(files[pick[k]])[:-4], quad=(pts @ M[:, :2].T + M[:, 2])))
    j = rng.uniform(-persp, persp, (4, 2)) * [W, H]; s = np.float32([[0, 0], [W, 0], [W, H], [0, H]]); d = s + np.float32(j); d -= d.min(0); nw, nh = np.ceil(d.max(0)).astype(int)
    P = cv2.getPerspectiveTransform(s, np.float32(d)); im = cv2.warpPerspective(im, P, (int(nw), int(nh)), borderMode=cv2.BORDER_REPLICATE)
    f = im.astype(np.float32) / 255; h, w = f.shape[:2]; yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); f *= (light * (1 - .35 * ((xx / w - rng.random()) ** 2 + (yy / h - rng.random()) ** 2)))[..., None] * rng.uniform(.9, 1.1, 3).astype(np.float32)
    if sleeve: f = f * .93 + .035
    for _ in range(glare):
        cx, cy, a = rng.uniform(0, w), rng.uniform(0, h), rng.uniform(0, 3.14); u, v = (xx - cx) * np.cos(a) + (yy - cy) * np.sin(a), -(xx - cx) * np.sin(a) + (yy - cy) * np.cos(a)
        g = np.exp(-(u / (w * rng.uniform(.06, .22))) ** 2 - (v / (h * rng.uniform(.01, .035))) ** 2); f += (1 - f) * g[..., None] * rng.uniform(.5, .95)
    sc = min(1, maxdim / max(h, w)); f = cv2.resize(f, (round(w * sc), round(h * sc)), interpolation=cv2.INTER_AREA); f = cv2.GaussianBlur(f, (0, 0), blur); f += rng.normal(0, .012 + .02 * (light < .6), f.shape)
    im = cv2.imdecode(cv2.imencode('.jpg', np.clip(f * 255, 0, 255).astype(np.uint8), [1, q])[1], 1)
    for t in truth: t['quad'] = (cv2.perspectiveTransform(np.float32(t['quad'])[None], P)[0] * sc).round(1).tolist()
    return im, truth
S = {
 '1 card, table': dict(rows=1, cols=1, bg='wood', rot=8, persp=.04), '3 cards, table': dict(rows=1, cols=3, bg='white', gap=(50, 40), jitter=12, rot=6, persp=.03),
 '6 cards, table': dict(rows=2, cols=3, bg='wood', gap=(40, 40), jitter=12, rot=7, persp=.04), '4-pocket page': dict(rows=2, cols=2, persp=.03),
 '9-pocket page': dict(rows=3, cols=3, persp=.03, glare=1), '9-pocket, heavy glare': dict(rows=3, cols=3, persp=.04, glare=5), '9-pocket, low light': dict(rows=3, cols=3, persp=.03, light=.42, blur=1.2),
 '9-pocket, 1200px photo': dict(rows=3, cols=3, persp=.03, glare=1, maxdim=1200, q=75), '9-pocket, empty pockets': dict(rows=3, cols=3, persp=.03, glare=1, drop=.3),
 '12-pocket page': dict(rows=3, cols=4, persp=.03, glare=2), '16 cards, touching': dict(rows=4, cols=4, bg='cloth', gap=(3, 3), rot=.6, persp=.03), '20 cards, messy table': dict(rows=4, cols=5, bg='cloth', gap=(45, 45), jitter=16, rot=9, persp=.04, glare=1),
 '30 cards, table': dict(rows=5, cols=6, bg='white', gap=(24, 24), jitter=6, rot=2, persp=.02), 'reverse holo page': dict(rows=3, cols=3, persp=.03, glare=1, shiny='reverse'), 'reverse holos on a table': dict(rows=2, cols=4, bg='wood', gap=(40, 40), jitter=10, rot=6, persp=.03, shiny='reverse'), 'reverse holos, harsh light': dict(rows=3, cols=3, persp=.04, glare=4, shiny='reverse', power=(1.3, 2)), 'mixed regular, holo, reverse': dict(rows=3, cols=4, persp=.03, glare=2, shiny='mixed'),
 '6 cards, some upside down or sideways': dict(rows=2, cols=3, bg='wood', gap=(150, 60), rot=5, flip=True, spin=.3, persp=.03)}
man = []; reps = int(os.environ.get('REPS', 3))
for name, kw in S.items():
    for r in range(reps):
        im, t = scene(**kw); fn = f'{len(man)}.rgba'; cv2.cvtColor(im, cv2.COLOR_BGR2RGBA).tofile(f'{out}/{fn}'); man.append(dict(name=name, file=fn, w=im.shape[1], h=im.shape[0], truth=t))
        if os.environ.get('PREVIEW') and r == 0: cv2.imwrite(f'{out}/{len(man) - 1}.jpg', im)
json.dump(man, open(f'{out}/scenes.json', 'w')); print(len(man), 'scenes,', sum(len(m['truth']) for m in man), 'cards')
