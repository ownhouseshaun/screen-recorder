import base64,json,subprocess,sys,numpy as np; S=sys.argv[1]; D=S+'/hq/'; F='/home/user/screen-recorder/node_modules/ffmpeg-static/ffmpeg'
b=lambda f,m:f'data:{m};base64,'+base64.b64encode(open(f,'rb').read()).decode()
j=json.load(open(D+'scenes.json'))['ums']; x=np.frombuffer(subprocess.run([F,'-v','error','-i',D+'ums-before.mp3','-ac','1','-ar','8000','-f','s16le','-'],capture_output=True).stdout,'<i2').astype(float); n=260; k=len(x)//n; p=np.sqrt((x[:k*n].reshape(n,k)**2).mean(1)); p=(p/np.percentile(p,98)).clip(0,1)
r=json.load(open(S+'/hr/record.json'))
d=dict(pics=[b(D+s['picture']+'.webp','image/webp') for s in j['scenes']]+[b(S+'/hr/'+s['picture']+'.webp','image/webp') for s in r],at=[s.get('at') for s in j['scenes']]+[s['at'] for s in r],sounds=[b(D+'ums-before.mp3','audio/mpeg'),b(D+'ums-after.mp3','audio/mpeg')],length=round(len(x)/8000,2),clips=[[round(a,3),round(l,3)] for a,l in j['clips']],words=j['words'],peaks=[round(float(v),3) for v in p])
h=open(S+'/pv/page.html').read().replace('/*DATA*/',json.dumps(d,ensure_ascii=False)); open(S+'/pv/index.html','w').write(h); print(len(h)//1000,'KB',d['length'],sum(l for _,l in d['clips']),d['clips'])
