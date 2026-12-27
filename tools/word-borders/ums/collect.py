# of everybody in the meetings: up to 60 pieces with an "um" or "uh" in them, and 12 without
import subprocess,io,os,re,json,collections,numpy as np,pyarrow.parquet as q,soundfile as sf
from concurrent.futures import ProcessPoolExecutor
B='https://huggingface.co/datasets/edinburghcstr/ami/resolve/main/'; os.makedirs('p',exist_ok=True); R=16000
def one(n):
    o='p/'+os.path.basename(n)[:-8]+'.npz'
    if os.path.exists(o): return n,0,0
    f='/dev/shm/'+os.path.basename(n); subprocess.run(['curl','-s','-L','-o',f,B+n],check=True); t=q.ParquetFile(f); m=t.read(columns=['text','speaker_id','begin_time','end_time','audio_id']); T=m.column('text').to_pylist(); K=m.column('speaker_id').to_pylist(); D=[b-a for a,b in zip(m.column('begin_time').to_pylist(),m.column('end_time').to_pylist())]; I=m.column('audio_id').to_pylist()
    rng=np.random.default_rng(len(T)); c=collections.Counter(); want={}
    for i in rng.permutation(len(T)):
        u=len(re.findall(r'\b(um|uh)\b',T[i].lower())); w=len(T[i].split())
        if not 1.2<=D[i]<=14 or w<4 or re.search(r'[\[<]',T[i]): continue
        k=(K[i],u>0)
        if c[k]<(30 if u else 5): c[k]+=1; want[int(i)]=1
    A={};M=[];k=0
    for b in t.iter_batches(columns=['audio'],batch_size=256):
        a=b.column(0).field('bytes')
        for j in range(len(b)):
            if k+j in want:
                x,r=sf.read(io.BytesIO(a[j].as_py()),dtype='float32'); x=np.clip(np.round(x*32767*min(8,.5/max(1e-4,np.percentile(abs(x),99.5)))),-32768,32767).astype(np.int16)
                if r==R: A[f'x{len(M)}']=x; M.append((K[k+j],I[k+j],T[k+j].lower()))
        k+=len(b)
    os.remove(f); np.savez(o,meta=json.dumps(M),**A); return n,len(M),len({x[0] for x in M})
J=json.loads(subprocess.run(['curl','-s','https://huggingface.co/api/datasets/edinburghcstr/ami/tree/main/ihm?recursive=true'],capture_output=True,text=True).stdout); J=[x['path'] for x in J if x.get('size')]
with ProcessPoolExecutor(3) as p:
    for r in p.map(one,J): print(*r,flush=True)
