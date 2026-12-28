# the teacher, faster: first the pictures as they are, then pieces close to hands and arms
import openvino as ov, numpy as np, time, cv2, os, json, csv, random, collections
from PIL import Image, ImageOps
os.chdir(os.path.dirname(os.path.abspath(__file__))); c=ov.Core(); m=c.compile_model(c.read_model('models/birefnet512-fp16.onnx'),'CPU',{'PERFORMANCE_HINT':'LATENCY','INFERENCE_PRECISION_HINT':'bf16'})
M=np.array([.485,.456,.406],np.float32); D=np.array([.229,.224,.225],np.float32); cv2.setNumThreads(1); os.makedirs('oi/img',exist_ok=True); os.makedirs('oi/lab',exist_ok=True)
def teach(im,name):
    im.thumbnail((704,704),Image.LANCZOS); x=((cv2.resize(np.asarray(im),(512,512),interpolation=cv2.INTER_AREA if im.width>512 else cv2.INTER_LINEAR).astype(np.float32)/255-M)/D).transpose(2,0,1)[None]; y=m(x)[0][0,0]
    if y.min()<-.5: y=1/(1+np.exp(-y))
    im.save(f'oi/img/{name}.jpg',quality=93); cv2.imwrite(f'oi/lab/{name}.png',cv2.resize((y.clip(0,1)*255).astype(np.uint8),im.size,interpolation=cv2.INTER_CUBIC))
rot=set(json.load(open('oi/rotated.json'))); P=[p for p in json.load(open('oi/pick.json'))['people'] if p['i'] not in rot]
name={r[0]:r[1].strip() for r in csv.reader(open('oi/classes.csv'))}; want={p['i']:p for p in P}; H=collections.defaultdict(list)
for s in ('test','val'):
    for r in csv.DictReader(open(f'oi/{s}.csv')):
        if r['ImageID'] in want and name.get(r['LabelName']) in ('Human hand','Human arm'): H[r['ImageID']].append([float(r[k]) for k in ('XMin','XMax','YMin','YMax')])
R=random.Random(3); near=[]
for i,b in H.items():
    x0,x1,y0,y1=max(b,key=lambda b:(b[1]-b[0])*(b[3]-b[2]))
    if (x1-x0)*(y1-y0)<.012: continue
    w=min(1,max(x1-x0,y1-y0)*R.uniform(1.5,2.8)); h=min(1,w*R.uniform(.6,.95)); cx,cy=(x0+x1)/2+R.uniform(-.2,.2)*w,(y0+y1)/2+R.uniform(-.2,.2)*h; X=min(max(0,cx-w/2),1-w); Y=min(max(0,cy-h/2),1-h)
    bb=[[max(0,(a[0]-X)/w),min(1,(a[1]-X)/w),max(0,(a[2]-Y)/h),min(1,(a[3]-Y)/h)] for a in want[i]['b']]; bb=[a for a in bb if a[1]-a[0]>.05 and a[3]-a[2]>.05]
    if bb: near.append(dict(i='n_'+i,of=i,c=[X,Y,w,h],b=bb))
R.shuffle(near); near=near[:2500]; json.dump(near,open('oi/near.json','w')); print(len(P),'pictures,',len(near),'close ones',flush=True)
t0=time.time(); n=0; todo=[]; A=[p for p in P if not os.path.exists(f"oi/lab/{p['i']}.png")]; B=[q for q in near if not os.path.exists(f"oi/lab/{q['i']}.png")]
while A or B: todo+=A[:2]+B[:1]; A=A[2:]; B=B[1:]
for p in todo:
    f=f"oi/raw/{p.get('of',p['i'])}.jpg"
    if not os.path.exists(f): continue
    try: im=ImageOps.exif_transpose(Image.open(f)).convert('RGB')
    except Exception: continue
    if 'c' in p:
        x,y,w,h=p['c']; im=im.crop((int(x*im.width),int(y*im.height),int((x+w)*im.width),int((y+h)*im.height)))
        if min(im.size)<150: continue
    teach(im,p['i']); n+=1
    if n%250==0: print(n,'of',len(todo),round((time.time()-t0)/n,2),'s each',flush=True)
