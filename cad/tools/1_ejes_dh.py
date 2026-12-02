import sys, numpy as np
STEP=sys.argv[1] if len(sys.argv)>1 else "../cad/ASSY BRAZO.step"; sys.argv=["x",STEP]
exec(open('step_tree.py').read().split("if __name__")[0])
np.set_printoptions(suppress=True, precision=2)
def axis_of(name, rmin):
    p=[p for p in parts if p['path'].endswith(name)][0]
    for T,r in cylinders(p['rep']):
        if abs(r-rmin)<.01:
            W=p['T']@T; return W[:3,3], W[:3,2]
o1,d1=axis_of('ACOPLE SERVO:1',10.25)
o2,n=axis_of('ACOPLE SERVO:5',10.25)
o3,_=axis_of('ACOPLE SERVO:3',10.25)
o4,_=axis_of('ACOPLE SERVO:4',10.25)
o6,_=axis_of('ACOPLE SERVO:6',10.25)
n=n/np.linalg.norm(n); n=n*np.sign(n[0])
print('waist dir',d1,'pt',o1)
def online(o):  # closest point to waist axis plane
    return o-n*((o-np.array([0,0,0]))@n)
P=[online(o) for o in (o2,o3,o4)]
print('n',n,'yaw of n',np.degrees(np.arctan2(n[1],n[0])))
u=np.cross(n,[0,0,1]); 
if (P[1]-P[0])@u<0: u=-u
print('u (reach dir)',u, 'yaw', np.degrees(np.arctan2(u[1],u[0])))
for nm,p,o in zip(('shoulder','elbow','wrist'),P,(o2,o3,o4)):
    print(nm,'r=%.2f z=%.2f lateral(along n)=%.2f'%(p@u,p[2],o@n), 'raw',o)
print('gear servo axis',o6, 'r',online(o6)@u,'z',o6[2])
a2=np.linalg.norm(P[1]-P[0]); a3=np.linalg.norm(P[2]-P[1])
th2=np.degrees(np.arctan2(P[1][2]-P[0][2],(P[1]-P[0])@u)); ab3=np.degrees(np.arctan2(P[2][2]-P[1][2],(P[2]-P[1])@u))
print('a2=%.2f a3=%.2f  q2_cad=%.2f q3_cad=%.2f'%(a2,a3,th2,ab3-th2))
# gripper points in arm-plane coords
for p in parts:
    if 'Assembly 2.0' in p['path'] and ('gripper' in p['path'] or 'base 2.0' in p['path'] or 'SG90' in p['path']):
        pts=brep_points(p['rep']); w=(p['T'][:3,:3]@pts.T).T+p['T'][:3,3]
        r=w@u; s=w@n; z=w[:,2]
        print(p['path'].split('/')[-1],'r',r.min().round(1),r.max().round(1),'z',z.min().round(1),z.max().round(1),'lat',s.min().round(1),s.max().round(1))
np.save('frame.npy',np.array([u,n,P[0],P[1],P[2]]))
