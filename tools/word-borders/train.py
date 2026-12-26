import sys,time,numpy as np,torch,torch.nn as nn,torch.nn.functional as FN; S=sys.argv[1]; T=S+'/train'; MIN=float(sys.argv[2]); H=int(sys.argv[3]) if len(sys.argv)>3 else 64; torch.set_num_threads(4); torch.manual_seed(1); rng=np.random.default_rng(1)
F=np.load(T+'/F.npy'); P=np.load(T+'/P.npy').astype(np.int64); Z=np.load(T+'/W.npz'); L=Z['len']; off=np.r_[0,np.cumsum(L)]; half=len(L)//4
class Net(nn.Module):
    def __init__(s,h=H):
        super().__init__(); s.i=nn.Conv1d(40,h,3,padding=1); s.d=nn.ModuleList([nn.Conv1d(h,h,7,padding=3*d,dilation=d,groups=h) for d in (1,1,2,3)]); s.p=nn.ModuleList([nn.Conv1d(h,h,1) for _ in range(4)]); s.o=nn.Conv1d(h,40,1)
    def forward(s,x):
        x=FN.relu(s.i(x))
        for d,p in zip(s.d,s.p): x=x+FN.relu(p(d(x)))
        return s.o(x)
if __name__=='__main__':
    net=Net(); print(sum(p.numel() for p in net.parameters()),'numbers'); opt=torch.optim.AdamW(net.parameters(),4e-3,weight_decay=1e-4); cnt=np.bincount(P,minlength=40)/len(P); w=torch.tensor((cnt+1e-4)**-.35,dtype=torch.float32); w=w/(w*torch.tensor(cnt,dtype=torch.float32)).sum(); SEQ=300
    # held back: every 12th of the pieces, in all their versions
    val={i for i in range(len(L)) if (i%half)%12==0}; order=np.array([i for i in range(len(L)) if i not in val]); v=np.array(sorted(val))
    def batch(ps,g):
        X=np.zeros((len(ps),SEQ,40),np.float32); Y=np.full((len(ps),SEQ),-100,np.int64)
        for k,i in enumerate(ps): m=L[i]; s=int(g.integers(0,max(1,m-SEQ+1))); e=min(m,s+SEQ); X[k,:e-s]=F[off[i]+s:off[i]+e]; Y[k,:e-s]=P[off[i]+s:off[i]+e]
        return torch.from_numpy(X).transpose(1,2),torch.from_numpy(Y)
    def check():
        net.eval(); g=np.random.default_rng(3); a=[0,0,0,0]
        with torch.no_grad():
            for q in range(0,min(len(v),700),70): X,Y=batch(v[q:q+70],g); o=net(X).argmax(1); m=Y>=0; sp=Y>0; a[0]+=int((o==Y)[m].sum()); a[1]+=int(m.sum()); a[2]+=int((o==Y)[sp].sum()); a[3]+=int(sp.sum())
        net.train(); return f'right: all {100*a[0]/a[1]:.1f}%, sounds {100*a[2]/a[3]:.1f}%'
    t0=time.time(); step=0
    while True:
        fr=(time.time()-t0)/(MIN*60)
        if fr>=1: break
        for gq in opt.param_groups: gq['lr']=4e-3*min(1,(step+1)/150)*(.5+.5*np.cos(np.pi*fr))+2e-5
        X,Y=batch(rng.choice(order,48,replace=False),rng); lo=FN.cross_entropy(net(X),Y,weight=w); opt.zero_grad(); lo.backward(); nn.utils.clip_grad_norm_(net.parameters(),2.); opt.step(); step+=1
        if step%500==0: print(step,f'{(time.time()-t0)/60:.1f} min',f'{float(lo):.3f}',check(),flush=True)
    print('end',step,check()); torch.save(net.state_dict(),T+'/phones.pt')
