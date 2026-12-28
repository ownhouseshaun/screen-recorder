# learn.py <name> <steps> <batch> [start from]
import sys, os, time, random, math, copy, torch, numpy as np, torch.nn.functional as F
from net import Person; import data
name, steps, B = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); start = sys.argv[4] if len(sys.argv) > 4 else None; TH = int(os.environ.get('TH', 3)); LD = int(os.environ.get('LD', 2)); LR = float(os.environ.get('LR', 2e-3)); torch.set_num_threads(TH); torch.manual_seed(1)
SIZES = [(384, 224), (384, 224), (256, 160)]
class Feed(torch.utils.data.IterableDataset):
    def __iter__(s):
        w = torch.utils.data.get_worker_info(); r = random.Random(time.time_ns() ^ (w.id * 7919)); seen = {}; rm = data.rooms(); n = 0; pics = None
        while True:
            if n % 60 == 0:
                for p in data.good_people():
                    if p['i'] not in seen and hash(p['i']) % 97 != 5: seen[p['i']] = data.check(p)
                ok = [p for p in data.good_people() if seen.get(p['i'])]; pics = data.Pictures(ok, rm)
            pics.size = SIZES[r.randrange(3)]; n += 1; b = []
            while len(b) < B:
                try: b.append(pics.one(r))
                except Exception: pass
            yield torch.from_numpy(np.stack([x for x, _ in b])).permute(0, 3, 1, 2), torch.from_numpy(np.stack([a for _, a in b]))[:, None]
def grad(t): return t[..., :, 1:] - t[..., :, :-1], t[..., 1:, :] - t[..., :-1, :]
def loss(o, c, y):
    p = torch.sigmoid(o); e = F.max_pool2d(y, 9, 1, 4) - (-F.max_pool2d(-y, 9, 1, 4)); w = 1 + 3 * e
    l = (F.binary_cross_entropy_with_logits(o, y, reduction='none') * w).mean() + (torch.abs(p - y) * w).mean() * 2
    for a, b in zip(grad(p), grad(y)): l = l + torch.abs(a - b).mean() * 6
    q, z = p, y
    for _ in range(3): q, z = F.avg_pool2d(q, 2), F.avg_pool2d(z, 2); l = l + torch.abs(q - z).mean()
    yc = F.interpolate(y, c.shape[2:], mode='area'); return l + F.binary_cross_entropy_with_logits(c, yc) * .4
m = Person(); 
if start: m.load_state_dict(torch.load(start)['ema'])
m = m.to(memory_format=torch.channels_last).train(); ema = copy.deepcopy(m).eval()
eye = [p for n, p in m.named_parameters() if n.startswith('eye')]; rest = [p for n, p in m.named_parameters() if not n.startswith('eye')]
opt = torch.optim.AdamW([dict(params=eye, lr=LR * .25), dict(params=rest, lr=LR)], weight_decay=.01, betas=(.9, .98)); base = [g['lr'] for g in opt.param_groups]
it = iter(torch.utils.data.DataLoader(Feed(), batch_size=None, num_workers=LD, prefetch_factor=6)); t0 = time.time(); run = 0; k0 = time.time()
for k in range(1, steps + 1):
    f = min(1, k / 200) * (.02 + .98 * .5 * (1 + math.cos(math.pi * k / steps)))
    for g, b in zip(opt.param_groups, base): g['lr'] = b * f
    x, y = next(it); x = x.float().div_(255).to(memory_format=torch.channels_last); y = y.float().div_(255)
    with torch.autocast('cpu', dtype=torch.bfloat16): o, c = m(x, True)
    l = loss(o.float(), c.float(), y); opt.zero_grad(set_to_none=True); l.backward(); torch.nn.utils.clip_grad_norm_(m.parameters(), 2.); opt.step(); run += l.item()
    d = min(.998, (1 + k) / (10 + k))
    with torch.no_grad():
        for a, b in zip(ema.state_dict().values(), m.state_dict().values()): a.lerp_(b, 1 - d) if a.dtype.is_floating_point else a.copy_(b)
    if k == 10: t0 = time.time()
    if k in (10, 30, 60) or k % 100 == 0: print(k, f'loss {run / (k if k < 100 else 100 if k > 100 else 100):.3f}', f'{(time.time() - t0) / max(1, k - 10):.2f} s a step', flush=True); run = 0 if k % 100 == 0 else run
    if k % 500 == 0 or k == steps: torch.save(dict(ema=ema.state_dict(), m=m.state_dict(), k=k), f'{name}.pt.new'); os.replace(f'{name}.pt.new', f'{name}.pt')
