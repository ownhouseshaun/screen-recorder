import numpy as np, torch, wave
R=16000
def mels(n=40,nf=400):
    f=lambda m: np.where(m<15,m*200/3,1000*np.exp((m-15)*np.log(6.4)/27)); hz=lambda h: h*3/200 if h<1000 else 15+27*np.log(h/1000)/np.log(6.4)
    e=f(np.linspace(0,hz(8000),n+2)); b=np.arange(nf//2+1)*R/nf; W=np.zeros((n,len(b)))
    for i in range(n): W[i]=np.maximum(0,np.minimum((b-e[i])/(e[i+1]-e[i]),(e[i+2]-b)/(e[i+2]-e[i+1])))*2/(e[i+2]-e[i])
    return W.astype(np.float32)
MW=mels(); HN=np.hanning(401)[:400].astype(np.float32)
def mel(x):
    x=np.pad(x,200); n=(len(x)-400)//160+1; f=np.lib.stride_tricks.sliding_window_view(x,400)[::160][:n]*HN; return (np.abs(np.fft.rfft(f,axis=1))**2).astype(np.float32)@MW.T
class E(torch.nn.Module):
    def __init__(s,path):
        super().__init__(); s.lstm=torch.nn.LSTM(40,256,3,batch_first=True); s.linear=torch.nn.Linear(256,256); s.load_state_dict(torch.load(path,map_location='cpu',weights_only=True)['model_state'],strict=False); s.eval()
    def forward(s,m):
        with torch.no_grad(): _,(h,_)=s.lstm(torch.from_numpy(m)); r=torch.relu(s.linear(h[-1])); return (r/r.norm(dim=1,keepdim=True)).numpy()
def rd(p):
    w=wave.open(p); return np.frombuffer(w.readframes(w.getnframes()),np.int16).astype(np.float32)/32768
def norm(x,db=-30):
    return x*10**((db-10*np.log10(np.mean(x**2)+1e-12))/20)
