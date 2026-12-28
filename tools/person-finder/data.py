# pictures the way a webcam gives them, with what is the person in them
import json, os, random, numpy as np, cv2
cv2.setNumThreads(0); W, H = 384, 224
D = os.path.dirname(os.path.abspath(__file__)) + '/oi/'
def good_people():
    out = []; rot = set(json.load(open(D + 'rotated.json')))
    near = json.load(open(D + 'near.json')) if os.path.exists(D + 'near.json') else []
    for p in json.load(open(D + 'pick.json'))['people'] + near:
        f = D + f"lab/{p['i']}.png"
        if p['i'] in rot or not os.path.exists(f) or not os.path.exists(D + f"img/{p['i']}.jpg"): continue
        out.append(p)
    return out
def check(p):
    a = cv2.imread(D + f"lab/{p['i']}.png", 0)
    if a is None: return None
    h, w = a.shape; m = np.zeros_like(a)
    for x0, x1, y0, y1 in p['b']:
        cv2.rectangle(m, (int((x0 - .04) * w), int((y0 - .04) * h)), (int((x1 + .04) * w), int((y1 + .04) * h)), 1, -1)
    t = a.sum() / 255.0
    if t < 0.05 * w * h: return None
    inside = (a * m).sum() / 255.0; box = sum((b[1] - b[0]) * (b[3] - b[2]) for b in p['b']) * w * h
    sure = ((a < 25) | (a > 230)).mean()
    return (inside / t > 0.94 and t / box > 0.3 and sure > 0.93)
def even(x):
    # the light evened out: as bright as a normal picture, whatever the evening is like (the app does the same: see even() in src/shared/cutout.ts)
    l = x @ np.array([.3, .6, .1], np.float32); hi = np.sort(l[::4, ::4].ravel()); hi = hi[int(len(hi) * .97)]; k = min(4., max(.8, .85 / max(hi, .05))); m = float(np.minimum(l * k, 1).mean())
    return np.clip(x * k, 0, 1) ** min(1.3, max(.45, np.log(.42) / np.log(min(.98, max(m, .02)))))
SEATS = json.load(open(D + 'seats.json')) if os.path.exists(D + 'seats.json') else {}
def rooms():
    return [i for _, i in json.load(open(D + 'pick.json'))['rooms'] if os.path.exists(D + f'raw/{i}.jpg')]
def smear(r):
    n = int(r.uniform(5, 34)); k = np.zeros((n, n), np.float32); a = r.uniform(0, np.pi); c = (n - 1) / 2
    cv2.line(k, (int(round(c - np.cos(a) * c)), int(round(c - np.sin(a) * c))), (int(round(c + np.cos(a) * c)), int(round(c + np.sin(a) * c))), 1, 1); return k / k.sum()
def webcam(x, r):
    # x: 0..1 float RGB
    if r.random() < .8: x = np.clip(x, 0, 1) ** r.uniform(.65, 1.7)
    if r.random() < .3: x = np.clip(x, 0, 1) ** r.uniform(1.1, 1.8) * r.uniform(.12, .5)  # an evening with one lamp
    if r.random() < .8: x = x * np.array([r.uniform(.82, 1.18), r.uniform(.9, 1.1), r.uniform(.82, 1.18)], np.float32)
    if r.random() < .6: x = (x - .5) * r.uniform(.6, 1.25) + .5 + r.uniform(-.16, .12)
    if r.random() < .25: g = x.mean(2, keepdims=True); x = g + (x - g) * r.uniform(.1, 1.5)
    if r.random() < .35: k = r.uniform(.35, .9); x = cv2.resize(cv2.resize(x, None, fx=k, fy=k, interpolation=cv2.INTER_AREA), (x.shape[1], x.shape[0]))
    if r.random() < .25: x = cv2.GaussianBlur(x, (0, 0), r.uniform(.4, 1.5))
    if r.random() < .7:
        s = r.uniform(.005, .11) * (1 if r.random() < .5 else .5) * min(1, .25 + 1.6 * float(x.mean())); n = np.random.default_rng(r.randrange(1 << 30)).standard_normal(x.shape, np.float32)
        if r.random() < .6: n = cv2.GaussianBlur(n, (0, 0), r.uniform(.4, 1.3)); n /= n.std() + 1e-6
        g = n.mean(2, keepdims=True); n = g * 1.4 + (n - g) * r.uniform(.2, 1); x = x + n * s * (1.25 - np.clip(x, 0, 1) * .7)
    x = (np.clip(x, 0, 1) * 255).astype(np.uint8)
    if r.random() < .6: x = cv2.imdecode(cv2.imencode('.jpg', x[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, r.randint(22 if x.mean() > 40 else 55, 92)])[1], 1)[:, :, ::-1]
    return (even(x.astype(np.float32) / 255) * 255).astype(np.uint8)
def window(h, w, p, r):
    # the piece of the picture a webcam would show: mostly head, shoulders, hands
    b = max(p['b'], key=lambda b: (b[1] - b[0]) * (b[3] - b[2])); bx0, bx1, by0, by1 = b[0] * w, b[1] * w, b[2] * h, b[3] * h; bh, bw = by1 - by0, bx1 - bx0
    asp = r.choice([16 / 9, 16 / 9, 4 / 3, 1.5]); ch = min(h, max(bh * r.uniform(.45, 1.15), 120)); cw = min(w, ch * asp); ch = min(ch, cw / asp)
    cx = (bx0 + bx1) / 2 + r.uniform(-.35, .35) * cw; y0 = by0 - r.uniform(-.05, .3) * ch
    x0 = int(np.clip(cx - cw / 2, 0, w - cw)); y0 = int(np.clip(y0, 0, h - ch)); return x0, y0, int(cw), int(ch)
class Pictures:
    def __init__(s, people, rm, size=(W, H)): s.p, s.r, s.size = people, rm, size; s.seat = [i for i in rm if i in SEATS]
    def room(s, r):
        for _ in range(9):
            i = r.choice(s.seat) if s.seat and r.random() < .55 else r.choice(s.r); b = cv2.imread(D + f'raw/{i}.jpg', cv2.IMREAD_REDUCED_COLOR_2)
            if b is None or min(b.shape[:2]) < 100: continue
            h, w = b.shape[:2]; k = r.uniform(.45, 1); cw = int(min(w, h * 16 / 9) * k); ch = int(cw * 9 / 16); ch = min(ch, h); x = r.randint(0, w - cw); y = r.randint(0, h - ch)
            if i in SEATS and r.random() < .85:
                # somebody sits on it: the couch or the chair is right behind them
                q = r.choice(SEATS[i]); cw = int(min(w, h * 16 / 9, max(80, (q[1] - q[0]) * w * r.uniform(.8, 2.2)))); ch = min(h, int(cw * 9 / 16)); x = int(np.clip((q[0] + q[1]) / 2 * w - cw * r.uniform(.3, .7), 0, w - cw)); y = int(np.clip(q[2] * h - ch * r.uniform(.1, .6), 0, h - ch))
            b = cv2.resize(b[y:y + ch, x:x + cw, ::-1], s.size, interpolation=cv2.INTER_AREA).astype(np.float32) / 255
            return cv2.GaussianBlur(b, (0, 0), r.uniform(.6, 3)) if r.random() < .35 else b
    def one(s, r):
        W, H = s.size; kind = r.random()
        if kind < .06: return webcam(s.room(r), r), np.zeros((H, W), np.uint8)
        p = r.choice(s.p); i = cv2.imread(D + f"img/{p['i']}.jpg")[:, :, ::-1]; a = cv2.imread(D + f"lab/{p['i']}.png", 0); h, w = a.shape; x, y, cw, ch = (0, 0, w, h) if 'c' in p else window(h, w, p, r)
        i = cv2.resize(i[y:y + ch, x:x + cw], (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255; a = cv2.resize(a[y:y + ch, x:x + cw], (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
        if kind < .5:
            if r.random() < .15: k = smear(r); i = cv2.filter2D(i, -1, k); a = cv2.filter2D(a, -1, k)
        else:
            b = s.room(r); k = r.uniform(.55, 1.12) if r.random() < .75 else r.uniform(1.1, 1.7); dx = r.uniform(-.28, .28) * W; L, R = (a[:, 0] > .5).mean() > .08, (a[:, -1] > .5).mean() > .08
            if L and R: k = max(k, 1.)
            tx = r.uniform(W * (1 - k), 0) if L and R else 0 if L else W * (1 - k) if R else W * (1 - k) / 2 + dx  # (whoever is cut off by the edge of the photo is cut off by the edge here too)
            M = np.float32([[k, 0, tx], [0, k, H * (1 - k)]])
            f = cv2.warpAffine(i * a[..., None], M, (W, H), flags=cv2.INTER_LINEAR); a = cv2.warpAffine(a, M, (W, H), flags=cv2.INTER_LINEAR)
            m = f.sum() / (a.sum() * 3 + 1); g = r.uniform(.6, 1.5) * (b.mean() + .1) / (m + .1); f = np.clip(f * np.clip(g, .4, 1.9), 0, 1.2)
            if r.random() < .35:
                # a part that moves fast (a hand, an arm) is smeared, and the room shines through
                k = smear(r); ff, aa = cv2.filter2D(f, -1, k), cv2.filter2D(a, -1, k)
                if r.random() < .7:
                    cx, cy, rad = r.uniform(0, W), r.uniform(.2, 1) * H, r.uniform(.15, .4) * W; yy, xx = np.mgrid[0:H, 0:W]; q = np.clip(1.6 - np.hypot(xx - cx, yy - cy) / rad, 0, 1).astype(np.float32)
                    f = ff * q[..., None] + f * (1 - q[..., None]); a = aa * q + a * (1 - q)
                else: f, a = ff, aa
            i = f + b * (1 - a[..., None])
        if r.random() < .5: i, a = i[:, ::-1], a[:, ::-1]
        return webcam(np.ascontiguousarray(i), r), (np.ascontiguousarray(np.clip(a, 0, 1)) * 255).astype(np.uint8)
if __name__ == '__main__':
    import time
    ps = [p for p in good_people()]; ok = [p for p in ps if check(p)]; print(len(ps), 'marked;', len(ok), 'good')
    d = Pictures(ok, rooms()); r = random.Random(5); t = time.time(); xs = [d.one(r) for _ in range(35)]; print(round((time.time() - t) / 35 * 1000), 'ms each')
    rows = [np.hstack([np.vstack([x, np.repeat(a[..., None], 3, 2)]) for x, a in xs[k * 7:k * 7 + 7]]) for k in range(5)]; cv2.imwrite('samples.png', cv2.resize(np.vstack(rows), None, fx=.62, fy=.62, interpolation=cv2.INTER_AREA)[:, :, ::-1])
