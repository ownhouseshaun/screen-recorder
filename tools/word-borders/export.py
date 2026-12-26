# Writes the network down for the app: src/shared/sounds/weights.ts. usage: export.py <phones.pt> <P.npy> <width> <out.ts>
import sys, base64, numpy as np, torch
f, p, width, out = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
d = torch.load(f); parts = [d['i.weight'], d['i.bias']]
n = len([k for k in d if k.startswith('d.') and k.endswith('weight')])
for l in range(n): parts += [d[f'd.{l}.weight'], d[f'd.{l}.bias']]
for l in range(n): parts += [d[f'p.{l}.weight'], d[f'p.{l}.bias']]
parts += [d['o.weight'], d['o.bias']]
q = []; scales = []
for x in parts:
    x = x.numpy().astype(np.float64).ravel(); s = np.abs(x).max() / 32767 or 1.0; q.append(np.round(x / s).astype('<i2')); scales.append(float('%.8g' % s))
usual = np.log(np.bincount(np.load(p), minlength=40) / len(np.load(p)) + 1e-4)
data = base64.b64encode(np.concatenate(q).tobytes()).decode()
with open(out, 'w') as o:
    o.write('/** The numbers of the network that hears the speech sounds. Made by tools/word-borders/export.py; not to be changed by hand. */\nexport const WEIGHTS = {\n')
    o.write(f'  width: {width},\n  steps: [1, 1, 2, 3],\n  /** How often each sound is there in speech (logarithms). */\n  usual: [{", ".join("%.4f" % v for v in usual)}],\n  scales: [{", ".join("%.8g" % v for v in scales)}],\n')
    o.write(f"  data: '{data}'\n}}\n")
print(sum(len(x) for x in q), 'numbers')
