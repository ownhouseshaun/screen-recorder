import sys,time,numpy as np,torch,torch.nn as nn,torch.nn.functional as FN; S=sys.argv[1]; T=S+'/train'; MIN=float(sys.argv[2]); H=int(sys.argv[3]); OUT=sys.argv[4]; ALL=len(sys.argv)>5; torch.set_num_threads(3); STEPS=(1,1,2,3,5,8); K=41
F3=np.load(T+'/F3.npy',mmap_mode='r'); F4=np.load(T+'/F4.npy',mmap_mode='r'); N3=len(F3); P=np.concatenate([np.load(T+'/P3.npy'),np.load(T+'/P4.npy')]).astype(np.int64); P[P>200]=-100; Z=np.load(T+'/W3.npz'); L=np.r_[Z['len'],np.load(T+'/W4.npz')['len']]; off=np.r_[0,np.cumsum(L)]; spk=np.r_[Z['spk'],np.full(len(L)-len(Z['len']),999)]; names=list(Z['names'])
class Both:
    def __getitem__(s,q): return F3[q] if q.stop<=N3 else F4[q.start-N3:q.stop-N3]
F=Both()
class Net(nn.Module):
    def __init__(s,h=H):
        super().__init__(); s.i=nn.Conv1d(40,h,3,padding=1); s.d=nn.ModuleList([nn.Conv1d(h,h,7,padding=3*d,dilation=d,groups=h) for d in STEPS]); s.p=nn.ModuleList([nn.Conv1d(h,h,1) for _ in STEPS]); s.o=nn.Conv1d(h,K,1)
    def forward(s,x):
        x=FN.relu(s.i(x))
        for d,p in zip(s.d,s.p): x=x+FN.relu(p(d(x)))
        return s.o(x)
if __name__=='__main__':
    ami=[i for i,n in enumerate(names) if n.startswith('ami_')]; out={ami[k] for k in range(len(ami)) if k%4==1}; print('never heard:',' '.join(names[i] for i in sorted(out)))
    net=Net(); print(sum(p.numel() for p in net.parameters()),'numbers'); opt=torch.optim.AdamW(net.parameters(),4e-3,weight_decay=1e-4); q=P[P>=0]; cnt=np.bincount(q,minlength=K)/len(q); w=torch.tensor((cnt+1e-4)**-.3,dtype=torch.float32); w/=(w*torch.tensor(cnt,dtype=torch.float32)).sum(); SEQ=500; rng=np.random.default_rng(1)
    held=np.isin(spk,sorted(out)); order=np.where(~held | ALL)[0]; v=np.where(held)[0]; v=v[:len(v)//3]
    # (pieces with an "um" come up more often)
    ums=np.array([ (P[off[i]:off[i+1]]==40).any() for i in order]); pr=np.where(ums,1.5,1.)*np.where(order>=len(Z['len']),1.5,1.); pr/=pr.sum()
    def batch(ps,g):
        X=np.zeros((len(ps),SEQ,40),np.float32); Y=np.full((len(ps),SEQ),-100,np.int64)
        for k,i in enumerate(ps): m=L[i]; s=int(g.integers(0,max(1,m-SEQ+1))); e=min(m,s+SEQ); X[k,:e-s]=F[off[i]+s:off[i]+e]; Y[k,:e-s]=P[off[i]+s:off[i]+e]
        return torch.from_numpy(X).transpose(1,2),torch.from_numpy(Y)
    def check():
        net.eval(); g=np.random.default_rng(3); a=np.zeros(8)
        with torch.no_grad():
            for q in range(0,min(len(v),840),70): X,Y=batch(v[q:q+70],g); o=net(X).argmax(1); m=Y>=0; sp=(Y>0); u=Y==40; a+=[int((o==Y)[m].sum()),int(m.sum()),int((o==Y)[sp].sum()),int(sp.sum()),int(((o==40)&u).sum()),int(u.sum()),int(((o==40)&m).sum()),0]
        net.train(); return f'right: all {100*a[0]/a[1]:.1f}%, sounds {100*a[2]/a[3]:.1f}% | "um": found {100*a[4]/a[5]:.1f}%, right {100*a[4]/max(1,a[6]):.1f}%'
    t0=time.time(); step=0
    while (fr:=(time.time()-t0)/(MIN*60))<1:
        for gq in opt.param_groups: gq['lr']=4e-3*min(1,(step+1)/150)*(.5+.5*np.cos(np.pi*fr))+2e-5
        X,Y=batch(rng.choice(order,48,replace=False,p=pr),rng); lo=FN.cross_entropy(net(X),Y,weight=w); opt.zero_grad(); lo.backward(); nn.utils.clip_grad_norm_(net.parameters(),2.); opt.step(); step+=1
        if step%500==0: print(step,f'{(time.time()-t0)/60:.1f} min',f'{float(lo):.3f}',check(),flush=True); torch.save(net.state_dict(),OUT)
    print('end',step,check()); torch.save(net.state_dict(),OUT)
