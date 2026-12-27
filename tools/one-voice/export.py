# writes both networks down for the app: a list of what is in it, then whole numbers, each part with a scale of its own
import sys,json,struct,numpy as np,torch; who,mine,out=sys.argv[1:4]; parts=[];data=[]
for net,f in(('who',who),('mine',mine)):
    d=torch.load(f,weights_only=True)
    for k,v in d.items():
        a=v.numpy().astype(np.float64).ravel(); s=max(abs(a).max(),1e-9)/32767; parts.append(dict(net=net,name=k,size=len(a),scale=float(f'{s:.8g}'))); data.append(np.round(a/s).astype('<i2'))
        if net=='who' and k=='i.weight': h=v.shape[0]
a=np.load(who.replace('who.pt','mean.npy')).astype(np.float64); s=abs(a).max()/32767; parts.append(dict(net='who',name='mean',size=len(a),scale=float(f'{s:.8g}'))); data.append(np.round(a/s).astype('<i2'))
M=torch.load(mine,weights_only=True); head=json.dumps(dict(width=h,wide=M['i.weight'].shape[0],deep=M['a.weight'].shape[0],whoSteps=[1,2,3,4],mineSteps=[1,2,4,8,1,2,4],parts=parts),separators=(',',':')).encode(); head+=b' '*(-len(head)%4)
b=struct.pack('<I',len(head))+head+b''.join(x.tobytes() for x in data); open(out,'wb').write(b); print(len(b),'bytes',sum(map(len,data)),'numbers')
