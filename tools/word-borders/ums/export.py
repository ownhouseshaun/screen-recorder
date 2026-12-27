# the numbers for the app, from the new training
import sys,base64,numpy as np,torch; f,p,out=sys.argv[1:4]; d=torch.load(f,weights_only=True); n=len([k for k in d if k.startswith('d.') and k.endswith('weight')]); W=d['i.weight'].shape[0]
parts=[d['i.weight'],d['i.bias']]+[x for l in range(n) for x in(d[f'd.{l}.weight'],d[f'd.{l}.bias'])]+[x for l in range(n) for x in(d[f'p.{l}.weight'],d[f'p.{l}.bias'])]+[d['o.weight'],d['o.bias']]; q=[];sc=[]
for x in parts: x=x.numpy().astype(np.float64).ravel(); s=np.abs(x).max()/32767 or 1.; q.append(np.round(x/s).astype('<i2')); sc.append(float('%.8g'%s))
P=np.load(p); P=P[P<200]; u=np.log(np.bincount(P,minlength=41)/len(P)+1e-4); data=base64.b64encode(np.concatenate(q).tobytes()).decode()
open(out,'w').write('/** The numbers of the network that hears the speech sounds. Made by tools/word-borders/export.py; not to be changed by hand. */\nexport const WEIGHTS = {\n'+f'  width: {W},\n  steps: [1, 1, 2, 3, 5, 8],\n  /** How often each sound is there in speech (logarithms). */\n  usual: [{", ".join("%.4f"%v for v in u)}],\n  scales: [{", ".join("%.8g"%v for v in sc)}],\n'+f"  data: '{data}'\n}}\n"); print(sum(map(len,q)),'numbers')
