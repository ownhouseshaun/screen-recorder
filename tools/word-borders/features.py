# what the little network gets to see: 20 bands every hundredth of a second, against how loud the speaking is and against what is there when nobody speaks
import numpy as np, wave
R=16000; HOP=160; WIN=400; NFFT=512; NB=20
def rd(f): w=wave.open(f); return np.frombuffer(w.readframes(w.getnframes()),'<i2').astype(np.float32)
def melbank(lo=100,hi=7600):
    m=lambda f:2595*np.log10(1+f/700); im=lambda q:700*(10**(q/2595)-1); e=im(np.linspace(m(lo),m(hi),NB+2)); fr=np.arange(NFFT//2+1)*R/NFFT; F=np.zeros((NB,len(fr)),np.float32)
    for i in range(NB): F[i]=np.clip(np.minimum((fr-e[i])/(e[i+1]-e[i]),(e[i+2]-fr)/(e[i+2]-e[i+1])),0,None)
    return F/F.sum(1,keepdims=True)
MB=melbank(); HANN=(0.5-0.5*np.cos(2*np.pi*(np.arange(WIN)+0.5)/WIN)).astype(np.float32)
def bands(x):
    # frame i looks at 25 ms round the moment i/100 s
    n=len(x)//HOP; pad=np.concatenate([np.zeros(WIN//2,np.float32),x,np.zeros(WIN,np.float32)]); idx=np.arange(n)[:,None]*HOP+np.arange(WIN)[None]; out=np.empty((n,NB),np.float32)
    for a in range(0,n,4000): P=np.abs(np.fft.rfft(pad[idx[a:a+4000]]*HANN,NFFT))**2; out[a:a+4000]=10*np.log10(P.astype(np.float32)@MB.T+30)
    return out
def levels(F):
    n=len(F); fl=np.empty_like(F); top=np.empty_like(F)
    for a in range(0,n,100):
        w=np.sort(F[max(0,a-400):a+500:3],axis=0); k=len(w); fl[a:a+100]=w[int(k*.08)]; top[a:a+100]=w[min(k-1,int(k*.95))]
    return fl,top
def feats(x):
    F=bands(x); fl,top=levels(F); return np.concatenate([np.clip((F-top)/20,-2.5,.5),np.clip((F-fl)/15,-1,3)],1).astype(np.float32)
def worse(x,rng,talk,hard=1.0):
    # the same speech in other surroundings
    n=len(x); x=x.copy()
    if rng.random()<.35:   # a room
        L=int(rng.uniform(.08,.3)*R); h=rng.standard_normal(L)*np.exp(-np.arange(L)/(L/6.9)); h=h/np.sqrt((h**2).sum())*rng.uniform(.1,.5); h[0]=1; m=1<<int(np.ceil(np.log2(n+L))); x=np.fft.irfft(np.fft.rfft(x,m)*np.fft.rfft(h,m),m)[:n]
    if rng.random()<.6:    # another microphone
        X=np.fft.rfft(x); f=np.maximum(np.fft.rfftfreq(n,1/R),50); X*=(f/1000)**rng.uniform(-.35,.35)
        if rng.random()<.3: X*=1/(1+(f/rng.uniform(3500,7500))**8)
        if rng.random()<.3: X*=1/(1+(rng.uniform(80,250)/f)**4)
        x=np.fft.irfft(X,n)
    fr=x[:n//160*160].reshape(-1,160); db=10*np.log10((fr**2).mean(1)+1); act=np.sqrt((fr[db>np.percentile(db,95)-25]**2).mean())+1
    def add(noise,below):
        nonlocal x; x=x+noise*(act*10**(-below/20)/(np.sqrt((noise**2).mean())+1e-6))
    r=rng.random()
    if r<.2: add(rng.standard_normal(n),rng.uniform(45,60))
    else:
        if rng.random()<.45: X=np.fft.rfft(rng.standard_normal(n)); f=np.maximum(np.fft.rfftfreq(n,1/R),20); add(np.fft.irfft(X*f**(-rng.uniform(0,1.1)),n),rng.uniform(12,40))
        if rng.random()<.45: a=int(rng.integers(0,len(talk)-n)) if len(talk)>n else 0; t=np.resize(talk[a:a+n],n); add(t,rng.uniform(12,32))
        if rng.random()<.25: t=np.arange(n)/R; f0=rng.uniform(48,180); add(sum(np.sin(2*np.pi*f0*k*t+k)/k for k in range(1,rng.integers(2,12))),rng.uniform(16,40))
        if rng.random()<.25:
            c=np.zeros(n)
            for i in rng.integers(0,max(1,n-900),int(n/R*rng.uniform(1,4))+1): c[i:i+800]+=(rng.standard_normal(800)*np.exp(-np.arange(800)/rng.uniform(30,250))*rng.uniform(.2,1))[:max(0,min(800,n-i))]
            add(c,rng.uniform(12,30))
    x=x*(rng.uniform(1500,26000)/(np.abs(x).max()+1)); return np.round(x).astype(np.float32)
