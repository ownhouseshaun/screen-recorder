# speech to learn from: pieces of meetings (many ums), conversation-like speech, many readers
import pyarrow.parquet as pq, io, re, os, sys, wave, json, random, numpy as np, soundfile as sf
S=sys.argv[1]; T=S+'/train'; R=16000; random.seed(1); os.makedirs(T+'/corpus',exist_ok=True); tot={}
def put(spk,name,y,sr,text):
    y=y if y.ndim==1 else y[:,0]
    if sr!=R: y=np.interp(np.arange(int(len(y)*R/sr))*sr/R,np.arange(len(y)),y)
    d=f'{T}/corpus/{spk}'; os.makedirs(d,exist_ok=True); w=wave.open(f'{d}/{name}.wav','wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(R); w.writeframes(np.clip(y*32767,-32768,32767).astype('<i2').tobytes()); w.close()
    t=re.sub(r"[^A-Za-z' ]+",' ',text.replace('’',"'")).lower(); open(f'{d}/{name}.lab','w').write(re.sub(r'\s+',' ',t).strip()); k=spk.split('_')[0]; tot[k]=tot.get(k,0)+len(y)/R
for f in 'abcd':
    for r in pq.read_table(f'{S}/ami/{f}.parquet').to_pylist():
        L=r['end_time']-r['begin_time']; um=re.search(r'\b(UM|UH|HMM|MM)\b',r['text'])
        if L>18 or L<(1.2 if um else 3) or not re.search('[A-Z]',r['text']): continue
        y,sr=sf.read(io.BytesIO(r['audio']['bytes'])); put('ami_'+r['speaker_id'],'ami_'+re.sub(r'\W','_',r['audio_id']),y,sr,r['text'])
used={u['a'] for u in json.load(open(S+'/disfl/fill.idx.json')) if u['end']<210}
for i,r in enumerate(pq.read_table(S+'/disfl/test.parquet').to_pylist()):
    if r['transcript_a'] in used or '-,' in r['transcript_a']: continue
    y,sr=sf.read(io.BytesIO(r['audio']['bytes'])); put('dis_1',f'dis_{i:04d}',y,sr,r['transcript_a'])
for LB in ('libri','libri2'):
    n={}
    for r in pq.read_table(S+'/ami/'+LB+'.parquet').to_pylist():
        sp=str(r['speaker_id']); y,sr=sf.read(io.BytesIO(r['audio']['bytes']))
        if n.get(sp,0)>110 or len(y)/sr>16: continue
        n[sp]=n.get(sp,0)+len(y)/sr; put('lib_'+sp,'lib_'+r['id'],y,sr,r['text'])
print({k:round(v/60) for k,v in tot.items()},'minutes',len(os.listdir(T+'/corpus')),'speakers')
