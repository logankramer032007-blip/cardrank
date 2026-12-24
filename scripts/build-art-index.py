"""Builds the artwork index used for on-device recognition.
usage: python build-art-index.py <data-dir> [--full]
Every reference image is reduced to a 64x88 patch, then to 128 numbers. The projection is learned (LDA):
it keeps what separates cards and suppresses what changes between photos (light, blur, small misalignment,
glare). Only these numbers are published, never the images."""
import sys, json, asyncio, os, base64, time
import numpy as np, cv2, aiohttp
from features import features, augment, PW, PH
D = sys.argv[1]; FULL = '--full' in sys.argv; DIM = 128; Q = 300.0; MODEL = 2  # raise when features or augmentation change
UA = {'User-Agent': 'CardRank/2.0'}
cat = json.load(open(f'{D}/catalog.json')); sets = cat['sets']
rows = [(f"{sets[c[0]][0]}-{c[1]}", c) for c in cat['cards']]
meta_f, bin_f = f'{D}/art.json', f'{D}/art.bin'
old = json.load(open(meta_f)) if os.path.exists(meta_f) and not FULL else None
if old and old.get('model', 1) != MODEL: old = None; FULL = True
have = set(old['ids']) if old else set()
todo = [r for r in rows if r[0] not in have]

def decode(b):
    im = cv2.imdecode(np.frombuffer(b, np.uint8), cv2.IMREAD_UNCHANGED)
    if im is None or im.ndim < 2: return None
    if im.ndim == 2: im = cv2.cvtColor(im, cv2.COLOR_GRAY2BGR)
    if im.shape[2] == 4:
        a = im[:, :, 3:].astype(np.float32) / 255; im = (im[:, :, :3] * a + 96 * (1 - a)).astype(np.uint8)
    return im

async def fetch_all(todo):
    out = {}; src = {}
    sem = asyncio.Semaphore(10)
    async with aiohttp.ClientSession(headers=UA, timeout=aiohttp.ClientTimeout(total=40)) as s:
        try:
            async with s.get('https://assets.tcgdex.net/datas.json') as r: avail = (await r.json(content_type=None)).get('en', {})
        except Exception as e: print('datas.json', e); avail = None
        async def grab(url):
            for i in range(3):
                try:
                    async with s.get(url) as r:
                        if r.status in (403, 404): return None
                        if r.status == 200: return decode(await r.read())
                except Exception: pass
                await asyncio.sleep(1.5 * 2 ** i)
        async def one(id, c):
            async with sem:
                st = sets[c[0]]; im = None
                if avail is None or str(c[1]) in (avail.get(st[2], {}).get(st[0], {}) or {}):
                    im = await grab(f'https://assets.tcgdex.net/en/{st[2]}/{st[0]}/{c[1]}/low.webp')
                    if im is not None: src[id] = 1
                if im is None:
                    t = next((v[1] for v in c[5] if v[1]), 0)
                    if t:
                        im = await grab(f'https://tcgplayer-cdn.tcgplayer.com/product/{t}_200w.jpg')
                        if im is not None: src[id] = 2
                if im is not None and im.shape[0] > im.shape[1] * 1.1: out[id] = cv2.resize(im, (180, 252), interpolation=cv2.INTER_AREA)
        t0 = time.time()
        for i in range(0, len(todo), 1000):
            await asyncio.gather(*[one(*r) for r in todo[i:i + 1000]])
            print(i + 1000, 'done', len(out), 'images', round(time.time() - t0), 's', flush=True)
    return out, src

imgs, src = asyncio.run(fetch_all(todo)) if todo else ({}, {})
ids = [r[0] for r in rows if r[0] in imgs]
patch = lambda im: cv2.resize(im, (PW, PH), interpolation=cv2.INTER_AREA)
X = np.stack([features(patch(imgs[i])) for i in ids]) if ids else np.zeros((0, 1), np.float32)
if FULL or not old:
    assert len(ids) > 15000, f'only {len(ids)} images'
    rng = np.random.default_rng(7); pick = rng.choice(len(ids), 5000, replace=False)
    diff = []
    for j in pick:
        for _ in range(5): diff.append(features(patch(augment(imgs[ids[j]], rng))) - X[j])
    diff = np.array(diff); mean = X.mean(0)
    Sw = np.cov(diff.T) + np.outer(diff.mean(0), diff.mean(0)); Sb = np.cov((X - mean).T)
    n = len(mean); Sw += np.eye(n) * np.trace(Sw) / n * .08
    L = np.linalg.cholesky(Sw); Li = np.linalg.inv(L)
    w, V = np.linalg.eigh(Li @ Sb @ Li.T); V = V[:, ::-1][:, :DIM]
    P = (V.T @ Li).astype(np.float32); P /= np.abs(P).max()
    sc = np.abs(P).max(1, keepdims=True); P16 = np.round(P / sc * 32767).astype('<i2'); W = P16 * (sc / 32767)
else:
    mean = np.frombuffer(base64.b64decode(old['mean']), '<f4'); sc = np.array(old['scale'], np.float32)[:, None]
    P16 = np.frombuffer(base64.b64decode(old['proj']), '<i2').reshape(DIM, -1); W = P16 * (sc / 32767)

def embed(F):
    E = (F - mean) @ W.T; return E / np.linalg.norm(E, axis=1, keepdims=True)
E = embed(X) if len(ids) else np.zeros((0, DIM))
B = np.clip(np.round(E * Q), -127, 127).astype(np.int8)
new_src = ''.join(str(src[i]) for i in ids)
if old:
    B = np.concatenate([np.fromfile(bin_f, np.int8).reshape(-1, DIM), B]); all_ids = old['ids'] + ids; srcs = old['src'] + new_src; report = old.get('selfTest')
else:
    all_ids = ids; srcs = new_src
    rng = np.random.default_rng(11); q = rng.choice(len(ids), 2000, replace=False)
    T = embed(np.stack([features(patch(augment(imgs[ids[j]], rng))) for j in q])); S = T @ E.T
    names = {r[0]: r[1][2] for r in rows}; top = S.argmax(1); best = S.max(1)
    ok = top == q; nm = np.array([names[ids[a]] == names[ids[b]] for a, b in zip(top, q)])
    report = dict(queries=len(q), kind='synthetic distortion of reference images', exactPrint=round(float(ok.mean()), 4), sameName=round(float(nm.mean()), 4),
                  simCorrect=[round(float(x), 3) for x in np.percentile(best[ok], [1, 5, 50])], simWrong=[round(float(x), 3) for x in np.percentile(best[~nm], [50, 95])] if (~nm).any() else [])
    r2 = E[rng.permutation(len(ids))[:3000]]; G = r2 @ r2.T; np.fill_diagonal(G, -1); report['nearestOther'] = [round(float(x), 3) for x in np.percentile(G.max(1), [50, 95])]
B.tofile(bin_f)
json.dump(dict(v=1, model=MODEL, dim=DIM, pw=PW, ph=PH, n=len(all_ids), ids=all_ids, src=srcs, mean=base64.b64encode(np.asarray(mean, '<f4').tobytes()).decode(),
               scale=[float(x) for x in sc[:, 0]], proj=base64.b64encode(P16.tobytes()).decode(), selfTest=report), open(meta_f, 'w'), separators=(',', ':'))
print(len(all_ids), 'cards indexed; added', len(ids), json.dumps(report))
