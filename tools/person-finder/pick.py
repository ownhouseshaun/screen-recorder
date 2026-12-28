import csv, json, collections, random
name={}
for r in csv.reader(open('classes.csv')): name[r[0]]=r[1].strip()
P={'Person','Man','Woman','Boy','Girl'}; HAND={'Human hand','Human arm'}; FACE={'Human face','Human head'}
INDOOR={'Chair','Couch','Bookcase','Desk','Lamp','Window','Houseplant','Computer monitor','Cupboard','Shelf','Bed','Curtain','Window blind','Door','Table','Picture frame','Television','Office building','Kitchen & dining room table','Office supplies','Clock','Whiteboard','Fireplace','Stairs','Wardrobe','Drawer','Filing cabinet','Refrigerator','Sink','Coffeemaker','Studio couch','Ceiling fan','Mirror'}
boxes=collections.defaultdict(list)
for s in ('test','val'):
    for r in csv.DictReader(open(s+'.csv')):
        n=name.get(r['LabelName'],'?'); boxes[(s,r['ImageID'])].append((n,float(r['XMin']),float(r['XMax']),float(r['YMin']),float(r['YMax']),r['IsGroupOf']=='1',r['IsDepiction']=='1'))
people=[]; rooms=[]
for (s,i),b in boxes.items():
    ps=[x for x in b if x[0] in P]
    if not any(x[0] in P|HAND|FACE or x[0].startswith('Human') or x[0] in ('Clothing',) for x in b):
        if sum(x[0] in INDOOR for x in b)>=1: rooms.append((s,i))
        continue
    if not ps or any(x[5] or x[6] for x in ps): continue
    a=sorted(((x[2]-x[1])*(x[4]-x[3]) for x in ps),reverse=True)
    if a[0]<0.15 or len(ps)>3 or sum(v>0.02 for v in a)!=len(a): continue
    hands=sum(x[0] in HAND for x in b); face=any(x[0] in FACE for x in b)
    people.append(dict(s=s,i=i,n=len(ps),a=round(a[0],3),hands=hands,face=face,b=[[round(v,4) for v in x[1:5]] for x in ps]))
random.seed(1); print(len(people),'people;',sum(p['hands']>0 for p in people),'with hands marked;',sum(p['face'] for p in people),'with a face;',len(rooms),'rooms')
people.sort(key=lambda p:-(p['hands']>0)*2-(p['face'])*1-(p['n']==1)*0.5-random.random()); random.shuffle(rooms)
json.dump(dict(people=people[:7500],rooms=rooms[:3500]),open('pick.json','w'))
print(sum(p['hands']>0 for p in people[:7500]))
