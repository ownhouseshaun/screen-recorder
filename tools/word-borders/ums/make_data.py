# the lessons for the network that hears the sounds, better: an "um" is a sound of its own, a TV is really a TV, and there are recordings in which hardly anything is said
import sys,glob,json,os,re,numpy as np; S=sys.argv[1]; COP=int(sys.argv[2]); sys.path.insert(0,S); import fe; from fe import *; from multiprocessing import Pool
T=S+'/train'; PH=['SIL']+'AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH'.split()+['UM']; IX={p:i for i,p in enumerate(PH)}
UM={'um','uh','er','erm','uhm'}; MAYBE={'hmm','mm','hm'}
def levels(F):
    # how loud the speaking is: also when there is only a word here and there
    n=len(F); fl=np.empty_like(F); top=np.empty_like(F)
    for a in range(0,n,100): w=np.sort(F[max(0,a-400):a+500:3],axis=0); k=len(w); fl[a:a+100]=w[int(k*.08)]; top[a:a+100]=np.maximum(w[min(k-1,int(k*.95))],w[min(k-1,int(k*.99))]-8)
    return fl,top
fe.levels=levels
def feats(x): F=bands(x); fl,top=levels(F); return np.concatenate([np.clip((F-top)/20,-2.5,.5),np.clip((F-fl)/15,-1,3)],1).astype(np.float32)
files=sorted(glob.glob(T+'/corpus/*/*.wav')); spk=sorted({f.split('/')[-2] for f in files}); SP={s:i for i,s in enumerate(spk)}; tv=None
def one(a):
    global tv
    k,f=a; s,name=f.split('/')[-2],f.split('/')[-1][:-4]; p=f'{T}/ref/{s}/{name}.json'
    if not os.path.exists(p): return None
    j=json.load(open(p))['tiers']; W=[w for w in j['words']['entries'] if w[2] and w[2]!='<eps>']
    if len(W)<1 or any(w[2] in('<unk>','spn') for w in W): return None
    if tv is None: tv=np.load(S+'/tv/waves/train.360_0011.npz')['far']
    x=rd(f); rng=np.random.default_rng(k+5); q=np.concatenate([tv[int(i)] for i in rng.integers(0,len(tv),5)]).astype(np.float32)
    lone=rng.random()<.15; pre,post=[int((rng.uniform(2.5,6) if lone else rng.uniform(.1,.8))*R) for _ in range(2)]; y=np.concatenate([np.zeros(pre,np.float32),x,np.zeros(post,np.float32)]); y=worse(y,rng,np.resize(q,max(len(q),len(y)+10)),1); F=feats(y); n=len(F); o=pre/R; L=np.zeros(n,np.uint8)
    for u,v,ph in j['phones']['entries']:
        i=IX.get(re.sub(r'\d','',ph))
        if i is not None: L[int(round((u+o)*100)):int(round((v+o)*100))]=i
    for u,v,w in W:
        if w in UM or w in MAYBE: z=slice(int(round((u+o)*100)),int(round((v+o)*100))); L[z]=np.where(L[z]>0,40 if w in UM else 255,L[z])
    return F.astype(np.float16),L,SP[s]
if __name__=='__main__':
    jobs=[(c*100000+i,f) for c in range(COP) for i,f in enumerate(files)]
    with Pool(4) as p: r=[z for z in p.imap(one,jobs,32) if z]
    np.save(T+'/F3.npy',np.concatenate([a for a,_,_ in r])); np.save(T+'/P3.npy',np.concatenate([b for _,b,_ in r])); np.savez(T+'/W3.npz',len=np.array([len(a) for a,_,_ in r]),spk=np.array([c for _,_,c in r]),names=np.array(spk)); P=np.concatenate([b for _,b,_ in r]); print(len(r),'pieces',len(P)//6000,'minutes; "um"',f'{100*(P==40).mean():.2f}% of the time')
