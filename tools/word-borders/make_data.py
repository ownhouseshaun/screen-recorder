import sys,glob,json,os,numpy as np; S=sys.argv[1]; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from features import *; from multiprocessing import Pool
T=S+'/train'; COP=int(sys.argv[2])
UM={'um','uh','hmm','mm','er','erm'}
files=sorted(glob.glob(T+'/corpus/*/*.wav')); talks=[f for f in files if '/lib_' in f or '/dis_' in f]
def one(a):
    k,f=a; spk,name=f.split('/')[-2],f.split('/')[-1][:-4]; p=f'{T}/ref/{spk}/{name}.json'
    if not os.path.exists(p): return None
    x=rd(f); W=[w for w in json.load(open(p))['tiers']['words']['entries'] if w[2] and w[2]!='<eps>']
    if len(W)<1 or any(w[2] in('<unk>','spn') for w in W): return None
    rng=np.random.default_rng(k); q=rd(talks[int(rng.integers(len(talks)))]) if k>=0 else None
    # quiet round it, so that beginnings and ends out of silence are learnt too
    pre,post=[int(rng.uniform(.1,.8)*R) for _ in range(2)]; y=np.concatenate([np.zeros(pre,np.float32),x,np.zeros(post,np.float32)]); y=worse(y,rng,np.resize(q,max(len(q),len(y)+10)),1); F=feats(y); n=len(F); o=pre/R
    S0=np.array([[w[0]+o,w[1]+o,w[2] in UM] for w in W],np.float32); return F.astype(np.float16),S0
if __name__=='__main__':
    jobs=[(c*100000+i,f) for c in range(COP) for i,f in enumerate(files)]
    with Pool(4) as p: r=[z for z in p.imap(one,jobs,32) if z]
    L=[len(a) for a,_ in r]; print(len(r),'pieces',round(sum(L)/6000),'minutes'); np.save(T+'/F.npy',np.concatenate([a for a,_ in r])); np.savez(T+'/W.npz',len=np.array(L),nw=np.array([len(b) for _,b in r]),w=np.concatenate([b for _,b in r]))
