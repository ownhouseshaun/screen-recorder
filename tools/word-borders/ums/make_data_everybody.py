# the lessons from everybody in the meetings (without the six who are kept for the test)
import sys,json,glob,os,numpy as np; S=sys.argv[1]; COP=int(sys.argv[2]); sys.path.insert(0,S); from make_data import *; OUT={'FEE087','FEO072','MEE089','MIE080','MIO077','MIO100'}
def one(a):
    global tv; import make_data
    f,c=a; M=json.load(open(f+'.json')); X=np.fromfile(f+'.pcm','<i2'); B=np.fromfile(f+'.lab',np.uint8); at=la=0; r=[]; rng=np.random.default_rng(abs(hash(os.path.basename(f)))%10**8+c); tv=np.load(S+'/tv/waves/train.360_00%02d.npz'%(12+c))['far']
    for m in M:
        x=X[at:at+m['n']].astype(np.float32); n=m['n']//160; l=B[la:la+n]; at+=m['n']; la+=n
        if len(l)<100 or l[0]==254 or m['spk'] in OUT: continue
        q=np.concatenate([tv[int(i)] for i in rng.integers(0,len(tv),4)]).astype(np.float32); lone=rng.random()<.12; pre,post=[int((rng.uniform(2.5,6) if lone else rng.uniform(.1,.8))*100)*160 for _ in range(2)]
        y=np.concatenate([np.zeros(pre,np.float32),x[:n*160],np.zeros(post,np.float32)]); y=worse(y,rng,np.resize(q,max(len(q),len(y)+10)),1); F=feats(y); L=np.zeros(len(F),np.uint8); L[pre//160:pre//160+n]=l; r.append((F.astype(np.float16),L,m['spk']))
    return r
if __name__=='__main__':
    J=[(f[:-5],c) for c in range(COP) for f in sorted(glob.glob(S+'/am/w/*.json')) if os.path.exists(f[:-5]+'.lab')]
    with Pool(4) as p: r=[z for q in p.imap(one,J) for z in q]
    np.save(T+'/F4.npy',np.concatenate([a for a,_,_ in r])); P=np.concatenate([b for _,b,_ in r]); np.save(T+'/P4.npy',P); np.savez(T+'/W4.npz',len=np.array([len(a) for a,_,_ in r])); print(len(r),'pieces of',len({c for _,_,c in r}),'people',len(P)//6000,'minutes; "um"',f'{100*(P==40).mean():.2f}% of the time')
