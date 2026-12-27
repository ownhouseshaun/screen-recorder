# The second network, better: it sees the fine tones (64 lines of 31 Hz up to 2 kHz, 32 bands above), looks at neighbouring tones and moments together (the
# same way at every height), then at everything along the time, and says for every line and band how much is the person's, and whether they speak.
import sys,time; MY=(float(sys.argv[2]),sys.argv[3]); START=sys.argv[4] if len(sys.argv)>4 else ''; S=sys.argv[1]; sys.argv=[sys.argv[0],S,'0','x']; sys.path[:0]=[S+'/tv']
from train_e import *
src=open(S+'/tv/train_m.py').read(); exec(src[src.index('who=Who()'):src.index('STEPS=(')]); exec(src[src.index('def music'):src.index('def example')]); MIN,OUT=MY
LOW=64; HI=32; NF=LOW+HI
def upper():
    # 32 bands from line 64 (2 kHz) to 7.8 kHz, on the mel scale
    m=lambda f:2595*np.log10(1+f/700); im=lambda q:700*(10**(q/2595)-1); e=im(np.linspace(m(1970),m(7800),HI+2)); fr=np.arange(257)*R/512; F=np.zeros((HI,257),np.float32)
    for i in range(HI): F[i]=np.clip(np.minimum((fr-e[i])/(e[i+1]-e[i]),(e[i+2]-fr)/(e[i+2]-e[i+1])),0,None)
    return torch.from_numpy(F/F.sum(1,keepdims=True))
UP=upper()
def fine(x):
    # -> power of the 96 lines and bands, and the 40 bands (dB) for the other network
    x=FN.pad(x,(200,400)); f=x.unfold(1,400,160)[:, :(x.shape[1]-600)//160]; P=torch.fft.rfft(f*hann,512).abs()**2; return torch.cat([P[...,:LOW],P@UP.T],-1),10*torch.log10(P@mb.T+30)
class Both(nn.Module):
    # neighbouring tones and moments, each channel for itself, and then all channels together; half as many tones come out
    def __init__(s,i,o): super().__init__(); s.d=nn.Conv2d(i,i,(5,3),padding=(2,1),stride=(2,1),groups=i); s.p=nn.Conv2d(i,o,1)
    def forward(s,x): return FN.relu(s.p(s.d(x)))
class Net(nn.Module):
    def __init__(s,C=16,H=144,steps=(1,2,4,8,1,2,4)):
        super().__init__(); s.C=C; s.H=H; D=2*C; s.a=nn.Conv2d(3,C,(3,3),padding=(1,1)); s.b=Both(C,D); s.c=Both(D,D); s.e=Both(D,D) # 96 -> 48 -> 24 -> 12
        s.i=nn.Conv1d(D*12,H,1); s.v=nn.Linear(256,48); s.d=nn.ModuleList([nn.Conv1d(H,H,5,padding=2*q,dilation=q,groups=H) for q in steps]); s.p=nn.ModuleList([nn.Conv1d(H,H,1) for _ in steps]); s.f=nn.ModuleList([nn.Linear(48,2*H) for _ in steps])
        s.o=nn.Conv1d(H,D*12,1); s.t=nn.Conv1d(H,1,1); s.x=nn.Conv2d(2*D,D,1); s.y=nn.Conv2d(2*D,C,1); s.z=nn.Conv2d(2*C,1,(5,1),padding=(2,0))
        for f in s.f: nn.init.zeros_(f.weight); nn.init.zeros_(f.bias)
    def forward(s,x,v):
        # x: batch x 3 x 96 x time
        up=lambda q:q.repeat_interleave(2,2); a=FN.relu(s.a(x)); b=s.b(a); c=s.c(b); e=s.e(c); B,K,F,T=e.shape; y=FN.relu(s.i(e.reshape(B,K*F,T))); w=FN.relu(s.v(v))
        for d,p,f in zip(s.d,s.p,s.f): m,n=f(w)[:,:,None].chunk(2,1); y=y+FN.relu(p(d(y))*(1+m)+n)
        q=FN.relu(s.o(y)).reshape(B,K,F,T); q=FN.relu(s.x(torch.cat([up(q),c],1))); q=FN.relu(s.y(torch.cat([up(q),b],1))); q=s.z(torch.cat([up(q),a],1)); return s.t(y)[:,0],q[:,0]
def view(P,b):
    # P: power (batch x time x 96); b: how loud each line of the person usually is (dB)
    d=10*torch.log10(P+30); l=10*torch.log10(P.mean(2)+30); L=b.mean(1)[:,None,None]
    return torch.stack([((d-b[:,None])/20).clamp(-3,1.5),((d-L)/20).clamp(-3,1.5),((l[:,:,None]-L)/20).clamp(-3,1.5).expand_as(d)],1).transpose(2,3)
def refs2():
    f=S+'/tv/refs2.npz'
    if os.path.exists(f): z=np.load(f); return z['v'],z['b']
    V=[];B=[]
    for i in range(0,len(spk),64):
        x=near[i:i+64].astype(np.float32); o=far[rng.integers(0,len(far),len(x))].astype(np.float32)*10**(-rng.uniform(8,40,(len(x),1))/20); P,d=fine(torch.from_numpy((x+o).astype(np.float32)))
        with torch.no_grad(): s=seen(d); v=sum(who(s[:,a:a+160]) for a in(20,220,420)); V.append(FN.normalize(v,dim=1).numpy())
        l=level(d); m=(l>l.amax(1,keepdim=True)-18).float()[:,:,None]; B.append(((10*torch.log10(P+30)*m).sum(1)/m.sum(1)).numpy())
    V,B=np.concatenate(V),np.concatenate(B); np.savez(f,v=V,b=B); return V,B
def example(tr,by):
    s=by['names'][int(rng.integers(len(by['names'])))]; i,j=rng.choice(by[s],2,replace=False); a=holes(crop(near[i])); a=a*10**(rng.normal(0,2)/20); o=np.zeros(N,np.float32); r=rng.random()
    if r<.85:
        b=crop(far[rng.choice(tr)])
        if rng.random()<.5: c=crop(far[rng.choice(tr)]); m=int(rng.uniform(.5,4.5)*R); b=np.concatenate([b[:m],c[m:]])
        o=o+b*10**(rng.uniform(-24,1)/20)
        if rng.random()<.25: o=o+from_pool('music')*10**(rng.uniform(-32,-6)/20)
    elif r<.92: b=crop(near[rng.choice(tr)]); o=o+holes(b)*10**(rng.uniform(-16,0)/20)
    if rng.random()<.6: o=o+from_pool('noise')*10**(rng.uniform(-48,-12)/20)
    return a,o.astype(np.float32),j
def sides(a,o):
    (PA,dA),(PO,_),(PM,_)=[fine(torch.from_numpy(q.astype(np.float32))) for q in(a,o,a+o)]; g=(PA/(PA+PO+30)).sqrt(); act=(FN.avg_pool1d(level(dA)[:,None],5,1,2)[:,0]>L0+8.7-30).float(); return PM,PA,PO,g,act
if __name__=='__main__':
    V,B=refs2(); V=torch.from_numpy(V); B=torch.from_numpy(B); hold=test|np.isin(spk,[900003,900011,900017]); tr=np.where(~hold)[0]; te=np.where(hold)[0]
    def table(ix):
        by={}
        for i in ix: by.setdefault(spk[i],[]).append(i)
        by={k:v for k,v in by.items() if len(v)>1}; ami=[k for k in by if k>=900000]; by['names']=[k for k in by]+ami*max(0,int(.3*len(by)/max(1,len(ami)))); return by
    btr,bte=table(tr),table(te); net=Net(); print(sum(p.numel() for p in net.parameters()),'numbers',flush=True)
    from multiprocessing import get_context
    POOL['noise']=[noise(9*R).astype(np.float32) for _ in range(200)]; POOL['music']=[music(9*R).astype(np.float32) for _ in range(100)]
    def raw(ix,by,n): e=[example(ix,by) for _ in range(n)]; return [np.stack([q[k] for q in e]) for k in range(3)]
    def make(d): a,o,j=d; return (*sides(a,o),V[j],B[j])
    VAL=make(raw(te,bte,96))
    def check():
        net.eval(); PM,PA,PO,g,act,v,b=VAL
        with torch.no_grad(): p,m=zip(*[net(view(PM[i:i+24],b[i:i+24]),v[i:i+24]) for i in range(0,96,24)]); p=torch.sigmoid(torch.cat(p)); m=torch.sigmoid(torch.cat(m)).transpose(1,2)
        net.train(); on=act>0; loud=10*torch.log10(PO.mean(2)+1)>L0+8.7-35; db=lambda x,y:10*np.log10(float(x.sum())/float(y.sum())); hear=PO>PA
        # (at the edges: within a fifth of a second of where they begin or stop)
        e=FN.max_pool1d((act[:,1:]-act[:,:-1]).abs()[:,None],41,1,20)[:,0]; e=torch.cat([e,e[:,-1:]],1)>0
        return f'person missed {100*float((p[on]<.5).float().mean()):.1f}%, others let in {100*float((p[~on&loud]>.5).float().mean()):.1f}% (away from the edges {100*float((p[~on&loud&~e]>.5).float().mean()):.1f}%) | voice {db((PA*m**2)[on],PA[on]):.2f} dB; others under it, where heard {db((PO*m**2*hear)[on],(PO*hear)[on]):.1f} dB; alone {db((PO*m**2)[~on],PO[~on]):.1f} dB'
    ctx=get_context('fork'); Q=ctx.Queue(10); BS=16
    def feed(seed):
        global rng; torch.set_num_threads(1); rng=np.random.default_rng(seed)
        while True: Q.put(raw(tr,btr,BS))
    W=[ctx.Process(target=feed,args=(int(time.time())%9999+i,),daemon=True) for i in range(1)]; [w.start() for w in W]; torch.set_num_threads(4)
    if START: net.load_state_dict(torch.load(START,weights_only=True)); print('goes on from',START)
    opt=torch.optim.AdamW(net.parameters(),2e-3,weight_decay=1e-4); t0=time.time(); step=0; av=0
    while (fr:=(time.time()-t0)/(MIN*60))<1:
        for q in opt.param_groups: q['lr']=2e-3*min(1,(step+1)/200)*(.5+.5*np.cos(np.pi*fr))+1e-5
        PM,PA,PO,g,act,v,b=make(Q.get()); b=b+torch.from_numpy(rng.normal(0,2,(len(b),1)).astype(np.float32)); p,m=net(view(PM,b),v); m=torch.sigmoid(m).transpose(1,2)
        # errors count by how loud they are heard: softly squeezed, as an ear does
        M=(PM/1e6)**.3; e=((m-g)*M)**2; loss=(e*(1+1.5*(m<g).float())).mean()/((M**2).mean()+1e-3)*6+FN.binary_cross_entropy_with_logits(p,act); av=.98*av+.02*float(loss) if step else float(loss)
        opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(),1.); opt.step(); step+=1
        if step%200==0: print(step,f'{(time.time()-t0)/60:.1f} min',f'{av:.3f}',check(),flush=True); torch.save(net.state_dict(),OUT)
    print('end',step,check()); torch.save(net.state_dict(),OUT)
