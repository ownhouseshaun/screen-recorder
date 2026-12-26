# the speech sound at every hundredth of a second, for the same pieces
import sys,glob,json,os,re,numpy as np; S=sys.argv[1]; T=S+'/train'; COP=3
PH=['SIL']+'AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH'.split(); IX={p:i for i,p in enumerate(PH)}
files=sorted(glob.glob(T+'/corpus/*/*.wav')); Z=np.load(T+'/W.npz'); L=Z['len']; NW=Z['nw']; W=Z['w']; wo=np.r_[0,np.cumsum(NW)]; off=np.r_[0,np.cumsum(L)]; lab=np.zeros(off[-1],np.uint8); i=0; bad=0
refs={}
for c in range(COP):
    for f in files:
        if f not in refs:
            spk,name=f.split('/')[-2],f.split('/')[-1][:-4]; j=json.load(open(f'{T}/ref/{spk}/{name}.json')); ws=[w for w in j['tiers']['words']['entries'] if w[2] and w[2]!='<eps>']; ph=j['tiers']['phones']['entries']; refs[f]=None if len(ws)<1 or any(w[2] in('<unk>','spn') for w in ws) else (ws,ph)
        r=refs[f]
        if r is None: continue
        ws,ph=r; assert NW[i]==len(ws),(i,f); o=W[wo[i]][0]-ws[0][0]; assert abs((W[wo[i+1]-1][1]-ws[-1][1])-o)<.02
        for a,b,p in ph:
            q=IX.get(re.sub(r'\d','',p)); 
            if q is None: bad+=p not in('','sil','spn'); continue
            lab[off[i]+int(round((a+o)*100)):off[i]+int(round((b+o)*100))]=q
        i+=1
print(i,'pieces of',len(L),'unknown',bad); np.save(T+'/P.npy',lab); c=np.bincount(lab,minlength=40); print(' '.join(f'{p}:{100*k/len(lab):.1f}' for p,k in zip(PH,c)))
