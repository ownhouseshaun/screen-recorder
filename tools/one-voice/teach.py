# whose voice is it, says the teacher (GE2E, Apache licence), for three stretches of 1.6 s in every piece
import sys,glob,os; S=sys.argv[1]; sys.path[:0]=[S+'/tv',S+'/w3']; from ge2e import *; import time
torch.set_num_threads(4); e=E(S+'/spk/res/resemblyzer/pretrained.pt'); t0=time.time(); AT=[20,220,420]
for f in sorted(glob.glob(S+'/tv/waves/*.npz')):
    o=f.replace('/waves/','/said/').replace('.npz','.npy'); os.makedirs(S+'/tv/said',exist_ok=True)
    if os.path.exists(o): continue
    z=np.load(f); W=[]
    for v in('near','far'):
        for x in z[v]:
            y=x.astype(np.float32)/32768
            for a in AT: w=y[a*160:(a+160)*160]; W.append(mel(norm(w))[:160])
    V=np.concatenate([e(np.stack(W[i:i+256])) for i in range(0,len(W),256)]); np.save(o,V.reshape(2,-1,3,256).astype(np.float16))
    print(os.path.basename(f),V.shape,f'{time.time()-t0:.0f} s',flush=True)
