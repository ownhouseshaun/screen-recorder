# a little of every reader of LibriSpeech: up to 9 stretches of 6 seconds each
import subprocess,io,os,sys,collections,numpy as np,pyarrow.parquet as q,soundfile as sf
from concurrent.futures import ProcessPoolExecutor
B='https://huggingface.co/datasets/openslr/librispeech_asr/resolve/main/clean/'; OUT='spk'; os.makedirs(OUT,exist_ok=True)
def one(n):
    f='raw/'+n.replace('/','_').replace('.','_')+'.parquet'
    if not os.path.exists(f): subprocess.run(['curl','-s','-L','-o',f,B+n+'.parquet'],check=True)
    t=q.ParquetFile(f); c=collections.Counter(); X=collections.defaultdict(list)
    # (first which pieces: spread over all that a reader has)
    ids=t.read(columns=['speaker_id']).column(0).to_pylist(); at=collections.defaultdict(list)
    for i,s in enumerate(ids): at[s].append(i)
    want={i for v in at.values() for i in v[::max(1,len(v)//9)][:9]}; k=0
    for b in t.iter_batches(columns=['audio','speaker_id'],batch_size=128):
        a=b.column(0).field('bytes'); s=b.column(1)
        for j in range(len(b)):
            if k+j not in want: continue
            x,r=sf.read(io.BytesIO(a[j].as_py()),dtype='int16')
            if len(x)<R*3: continue
            o=max(0,(len(x)-6*R)//2); X[s[j].as_py()].append(x[o:o+6*R])
        k+=len(b)
    np.savez(f'{OUT}/{n.replace("/","_")}.npz',**{f'{s}_{i}':x for s,l in X.items() for i,x in enumerate(l)}); os.remove(f); return n,len(X),sum(len(x) for l in X.values() for x in l)//R
R=16000
if __name__=='__main__':
    J=[f'train.100/{i:04d}' for i in range(14)]+[f'train.360/{i:04d}' for i in range(48)]+['test/0000']; J=[j for j in J if not os.path.exists(f'{OUT}/{j.replace("/","_")}.npz')]
    with ProcessPoolExecutor(4) as p:
        for r in p.map(one,J): print(*r,flush=True)
