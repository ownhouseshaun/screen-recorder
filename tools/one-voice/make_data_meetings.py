# people in meetings, each with a microphone of their own: how people really talk ("um", laughing, half sentences)
import sys,glob,os,wave,numpy as np; S=sys.argv[1]; sys.path[:0]=[S+'/tv']; from feat import R; from prep import room,colour,lev
D=sorted(glob.glob(S+'/train/corpus/ami_*'))+sorted(glob.glob(S+'/train/corpus/dis_*')); rng=np.random.default_rng(4); spk=[];near=[];far=[]
def rd(f): w=wave.open(f); return np.frombuffer(w.readframes(w.getnframes()),np.int16).astype(np.float32)
for k,d in enumerate(D):
    F=sorted(glob.glob(d+'/*.wav')); rng.shuffle(F); n=0; buf=[]
    for f in F:
        if n>=45: break
        x=rd(f)
        if len(x)<1.2*R: continue
        buf.append(x/lev(x)*1000)
        if sum(map(len,buf))<6*R: continue
        # (short ones one after the other, with a little quiet in between)
        y=np.concatenate([np.concatenate([b,np.zeros(int(rng.uniform(.1,.6)*R),np.float32)]) for b in buf])[:6*R]; buf=[]; y=np.pad(y,(0,6*R-len(y)))
        q=np.random.default_rng(900+k); a=colour(room(y,q,False),q,False) if k%2 else y; b=colour(room(y,rng,True),rng,True); spk.append(900000+k); near.append(np.clip(a*2000/lev(a),-32768,32767).astype(np.int16)); far.append(np.clip(b*2000/lev(b),-32768,32767).astype(np.int16)); n+=1
np.savez(S+'/tv/waves/zami.npz',spk=np.array(spk),near=np.stack(near),far=np.stack(far)); print(len(spk),'pieces of',len(D),'people')
