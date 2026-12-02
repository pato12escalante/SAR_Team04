import sys, json, numpy as np
STEP=sys.argv[1] if len(sys.argv)>1 else "../cad/ASSY BRAZO.step"; sys.argv=["x",STEP]
exec(open('step_tree.py').read().split("if __name__")[0])
S=json.load(open('solids.json'))
names=[]
for i,tris in enumerate(S):
    P=np.array(tris).reshape(-1,3); lo,hi=P.min(0),P.max(0)
    best=min(parts,key=lambda p:np.abs(p['lo']-lo).sum()+np.abs(p['hi']-hi).sum())
    err=np.abs(best['lo']-lo).sum()+np.abs(best['hi']-hi).sum()
    names.append(best['path'].split('/')[-1]); print(i,len(tris),best['path'].split('/')[-1],round(err,1))
json.dump(names,open('names.json','w'))
