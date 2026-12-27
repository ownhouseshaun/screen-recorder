# what the network gets to see: 40 bands (100-7600 Hz) every hundredth of a second, in dB
import numpy as np
R=16000; NB=40; WIN=400; HOP=160; NFFT=512
def bank(nb=NB,lo=80,hi=7800):
    m=lambda f:2595*np.log10(1+f/700); im=lambda q:700*(10**(q/2595)-1); e=im(np.linspace(m(lo),m(hi),nb+2)); fr=np.arange(NFFT//2+1)*R/NFFT; F=np.zeros((nb,len(fr)),np.float32)
    for i in range(nb):
        F[i]=np.clip(np.minimum((fr-e[i])/(e[i+1]-e[i]),(e[i+2]-fr)/(e[i+2]-e[i+1])),0,None)
        if F[i].sum()==0: F[i,int(round((e[i+1])*NFFT/R))]=1
    return F/F.sum(1,keepdims=True)
MB=bank(); HANN=(0.5-0.5*np.cos(2*np.pi*(np.arange(WIN)+0.5)/WIN)).astype(np.float32)
def power(x):
    # linear power of every band, frame i round the moment i/100 s (16-bit numbers)
    n=len(x)//HOP; pad=np.concatenate([np.zeros(WIN//2,np.float32),x.astype(np.float32),np.zeros(WIN,np.float32)]); out=np.empty((n,NB),np.float32); idx=np.arange(n)[:,None]*HOP+np.arange(WIN)[None]
    for a in range(0,n,4000): P=np.abs(np.fft.rfft(pad[idx[a:a+4000]]*HANN,NFFT))**2; out[a:a+4000]=P.astype(np.float32)@MB.T
    return out
db=lambda p:10*np.log10(p+30)
