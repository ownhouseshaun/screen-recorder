# every stretch: its bands clean, as heard in a room near the microphone, and as a TV or somebody further away; and what the teacher says of whose voice it is
import sys,glob,os,numpy as np; S=sys.argv[1]; sys.path[:0]=[S+'/tv',S+'/w3']; from feat import *; from multiprocessing import Pool
def room(x,rng,far):
    # sound that comes back from the walls: from far away there is much of it, and little that comes straight
    t60=rng.uniform(.25,.9) if far else rng.uniform(.12,.5); L=int(t60*R); h=rng.standard_normal(L)*np.exp(-6.9*np.arange(L)/L); h[:int(R*.002)]=0
    # (walls swallow the high tones first)
    H=np.fft.rfft(h); f=np.fft.rfftfreq(L,1/R); H*=1/(1+(f/rng.uniform(2500,6000))**2); h=np.fft.irfft(H,L); h/=np.sqrt((h**2).sum())+1e-9
    direct=10**((rng.uniform(-9,3) if far else rng.uniform(6,20))/20); h=h/direct; h[0]=1; n=len(x); m=1<<int(np.ceil(np.log2(n+L))); return np.fft.irfft(np.fft.rfft(x,m)*np.fft.rfft(h,m),m)[:n]
def colour(x,rng,tv):
    X=np.fft.rfft(x); f=np.maximum(np.fft.rfftfreq(len(x),1/R),30); X*=(f/1000)**rng.uniform(-.35,.35)
    if tv: X*=1/np.sqrt(1+(rng.uniform(120,400)/f)**4); X*=1/np.sqrt(1+(f/rng.uniform(3500,8000))**6)
    elif rng.random()<.5: X*=1/np.sqrt(1+(rng.uniform(60,200)/f)**4)
    return np.fft.irfft(X,len(x))
def lev(x): p=(x[:len(x)//160*160].reshape(-1,160)**2).mean(1); a=p[p>np.percentile(p,95)/300]; return np.sqrt(a.mean())+1e-6
def one(a):
    k,f=a; z=np.load(f); r=[]; rng=np.random.default_rng(k+1000)
    keys=sorted(z.files,key=lambda q:(int(q.split('_')[0]),int(q.split('_')[1])))
    for key in keys:
        s=int(key.split('_')[0]); x=z[key].astype(np.float32); x*=1000/lev(x); x=np.pad(x,(0,max(0,6*R-len(x))))[:6*R]
        # (somebody sits in one room with one microphone; a TV is anywhere)
        q=np.random.default_rng(s*7+1); near=colour(room(x,q,False),q,False); far=colour(room(x,rng,True),rng,True)
        r.append((s,np.clip(near*2000/lev(near),-32768,32767).astype(np.int16),np.clip(far*2000/lev(far),-32768,32767).astype(np.int16)))
    np.savez(f'{S}/tv/waves/{os.path.basename(f)}',spk=np.array([q[0] for q in r]),near=np.stack([q[1] for q in r]),far=np.stack([q[2] for q in r])); return len(r)
if __name__=='__main__':
    os.makedirs(S+'/tv/waves',exist_ok=True); J=[(i,f) for i,f in enumerate(sorted(glob.glob(S+'/tv/spk/*.npz'))) if not os.path.exists(f'{S}/tv/waves/{os.path.basename(f)}')]
    with Pool(4) as p: print(sum(p.imap(one,J)),'stretches')
