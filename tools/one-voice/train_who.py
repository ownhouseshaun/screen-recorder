import sys,glob,os,time,numpy as np,torch,torch.nn as nn,torch.nn.functional as FN; S=sys.argv[1]; MIN=float(sys.argv[2]); OUT=sys.argv[3]; H=int(sys.argv[4]) if len(sys.argv)>4 else 96
sys.path[:0]=[S+'/tv']; from feat import MB,HANN,R; torch.set_num_threads(4)
fs=sorted(glob.glob(S+'/tv/waves/*.npz')); Z=[np.load(f) for f in fs]; near=np.concatenate([z['near'] for z in Z]); far=np.concatenate([z['far'] for z in Z]); spk=np.concatenate([z['spk'] for z in Z]); T=np.concatenate([np.load(f.replace('/waves/','/said/').replace('.npz','.npy')) for f in fs],1)
test=np.concatenate([np.full(len(z['spk']),'test' in f) for f,z in zip(fs,Z)]); print(len(spk),'stretches',len(set(spk)),'speakers',flush=True)
mb=torch.from_numpy(MB); hann=torch.from_numpy(HANN)
def bands(x):
    # x: batch x samples -> batch x frames x 40, dB (as feat.py)
    x=FN.pad(x,(200,400)); f=x.unfold(1,400,160)[:, :(x.shape[1]-600)//160]; return 10*torch.log10(torch.fft.rfft(f*hann,512).abs()**2@mb.T+30)
def seen(d):
    # against how loud it is round that moment (the loudest of 0.8 s to both sides, softly)
    l=torch.log10((10**(d/10)).mean(2)+1)*10; m=FN.max_pool1d(FN.avg_pool1d(l[:,None],9,1,4),161,1,80)[:,0]; return ((d-m[:,:,None])/20).clamp(-3,1)
class Who(nn.Module):
    def __init__(s,h=H,steps=(1,2,3,4)):
        super().__init__(); s.i=nn.Conv1d(40,h,5,padding=2,stride=2); s.d=nn.ModuleList([nn.Conv1d(h,h,7,padding=3*q,dilation=q,groups=h) for q in steps]); s.p=nn.ModuleList([nn.Conv1d(h,h,1) for _ in steps]); s.w=nn.Conv1d(h,1,1); s.o=nn.Linear(2*h,256)
    def frames(s,x):
        y=FN.relu(s.i(x.transpose(1,2)))
        for d,p in zip(s.d,s.p): y=y+FN.relu(p(d(y)))
        return y,s.w(y)[:,0]
    def forward(s,x):
        y,w=s.frames(x); a=torch.softmax(w,1)[:,None]; m=(y*a).sum(2); v=((y**2*a).sum(2)-m**2).clamp_min(1e-4).sqrt(); return FN.normalize(s.o(torch.cat([m,v],1)),dim=1)
def eer(V,sp):
    G=V@V.T; same=sp[:,None]==sp[None]; iu=np.triu_indices(len(sp),1); g=G[iu]; s=same[iu]; th=np.linspace(-.2,1,400); fr=np.array([(g[s]<t).mean() for t in th]); fa=np.array([(g[~s]>=t).mean() for t in th]); k=np.argmin(abs(fr-fa)); return 100*(fr[k]+fa[k])/2,th[k]
if __name__=='__main__':
    net=Who(); print(sum(p.numel() for p in net.parameters()),'numbers'); opt=torch.optim.AdamW(net.parameters(),3e-3,weight_decay=1e-3); rng=np.random.default_rng(1); tr=np.where(~test)[0]; te=np.where(test)[0]; by={}
    for i in tr: by.setdefault(spk[i],[]).append(i)
    names=[s for s in by if len(by[s])>=2]; AT=np.array([20,220,420])*160
    def check():
        net.eval(); q=te[:360]; a=AT[1]; out=[]
        with torch.no_grad():
            for k,src in enumerate((near,far)): out.append(net(seen(bands(torch.from_numpy(src[q][:,a:a+25600].astype(np.float32))))).numpy())
        net.train(); return f'own {eer(out[0],spk[q])[0]:.1f}% teacher {eer(T[0][q][:,1].astype(np.float32),spk[q])[0]:.1f}% | far: own {eer(out[1],spk[q])[0]:.1f}% teacher {eer(T[1][q][:,1].astype(np.float32),spk[q])[0]:.1f}% | like the teacher {(out[0]*T[0][q][:,1]).sum(1).mean():.3f}'
    t0=time.time(); step=0; scale=nn.Parameter(torch.tensor(12.)); opt.add_param_group({'params':[scale]})
    while (fr:=(time.time()-t0)/(MIN*60))<1:
        for g in opt.param_groups: g['lr']=3e-3*min(1,(step+1)/100)*(.5+.5*np.cos(np.pi*fr))+2e-5
        P=rng.choice(len(names),32,replace=False); idx=np.array([rng.choice(by[names[p]],2,replace=False) for p in P]).ravel(); w=rng.integers(0,3,len(idx)); v=(rng.random(len(idx))<.35).astype(int)
        x=np.stack([(far if q else near)[i][AT[k]:AT[k]+25600] for i,k,q in zip(idx,w,v)]).astype(np.float32); tgt=torch.from_numpy(np.stack([T[q][i][k] for i,k,q in zip(idx,w,v)]).astype(np.float32))
        o=far[rng.choice(tr,len(idx))][:,16000:16000+25600].astype(np.float32)*10**(-rng.uniform(8,45,(len(idx),1))/20); nz=rng.standard_normal(x.shape).astype(np.float32)*2000*10**(-rng.uniform(15,60,(len(idx),1))/20); x=(x+o+nz)*10**(rng.uniform(-25,5,(len(idx),1))/20)
        d=bands(torch.from_numpy(x.astype(np.float32))); f=int(rng.integers(100,161)); a=int(rng.integers(0,161-f)); e=net(seen(d)[:,a:a+f]); l1=(1-(e*tgt).sum(1)).mean()
        E=e.reshape(32,2,256); lo=scale*(E[:,0]@E[:,1].T); y=torch.arange(32); l2=(FN.cross_entropy(lo,y)+FN.cross_entropy(lo.T,y))/2; loss=l1+.15*l2; opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(),2.); opt.step(); step+=1
        if step%400==0: print(step,f'{(time.time()-t0)/60:.1f} min',f'{float(l1):.3f} {float(l2):.3f}',check(),flush=True); torch.save(net.state_dict(),OUT)
    print('end',step,check()); torch.save(net.state_dict(),OUT)
