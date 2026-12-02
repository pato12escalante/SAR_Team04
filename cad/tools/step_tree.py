"""Read assembly tree, world transforms and world bounding boxes from a STEP AP214 file."""
import re, sys, json
import numpy as np

path = sys.argv[1]
text = open(path, encoding='latin-1').read()
data = text[text.index('DATA;'):]
ents = {}
for m in re.finditer(r'#(\d+)\s*=\s*(.*?);\s*(?=#\d+\s*=|ENDSEC)', data, re.S):
    ents[int(m.group(1))] = re.sub(r'\s+', ' ', m.group(2))

def typ(i):
    s = ents[i]
    return s[:s.index('(')].strip() if not s.startswith('(') else 'COMPLEX'
def refs(s): return [int(x) for x in re.findall(r'#(\d+)', s)]
def nums(s): return [float(x) for x in re.findall(r'[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?', s)]

def point(i):
    s = ents[i]; inner = s[s.index('(')+1:]
    inner = inner[inner.index(',')+1:]
    return np.array(nums(inner)[:3])
def direction(i): return point(i)
def placement(i):
    r = refs(ents[i]); o = point(r[0])
    z = direction(r[1]) if len(r) > 1 else np.array([0,0,1.])
    x = direction(r[2]) if len(r) > 2 else np.array([1,0,0.])
    z = z/np.linalg.norm(z); x = x - z*(x@z); x = x/np.linalg.norm(x); y = np.cross(z, x)
    T = np.eye(4); T[:3,0], T[:3,1], T[:3,2], T[:3,3] = x, y, z, o
    return T

# product definitions -> names
pd_name = {}
for i, s in ents.items():
    if s.startswith('PRODUCT_DEFINITION('):
        pdf = refs(s)[0]; prod = refs(ents[pdf])[0]
        pd_name[i] = re.findall(r"'([^']*)'", ents[prod])[1]
# shape rep per product definition
pds_of = {}
for i, s in ents.items():
    if s.startswith('PRODUCT_DEFINITION_SHAPE('):
        pds_of[i] = refs(s)[0]
rep_of_pd = {}
for i, s in ents.items():
    if s.startswith('SHAPE_DEFINITION_REPRESENTATION('):
        a, b = refs(s)[:2]
        if pds_of.get(a) in pd_name: rep_of_pd[pds_of[a]] = b
# brep reps linked to shape reps
brep_of = {}
for i, s in ents.items():
    if s.startswith('SHAPE_REPRESENTATION_RELATIONSHIP('):
        a, b = refs(s)[:2]
        for x, y in ((a, b), (b, a)):
            if typ(y) in ('ADVANCED_BREP_SHAPE_REPRESENTATION', 'MANIFOLD_SURFACE_SHAPE_REPRESENTATION'):
                brep_of.setdefault(x, []).append(y)
# occurrences
occ = {}
for i, s in ents.items():
    if s.startswith('NEXT_ASSEMBLY_USAGE_OCCURRENCE('):
        name = re.findall(r"'([^']*)'", s)[0]; parent, child = refs(s)[:2]
        occ[i] = dict(name=name, parent=parent, child=child)
# transforms of occurrences
for i, s in ents.items():
    if s.startswith('CONTEXT_DEPENDENT_SHAPE_REPRESENTATION('):
        rel, pds = refs(s)[:2]; o = pds_of[pds]
        idt = [r for r in refs(ents[rel]) if typ(r) == 'ITEM_DEFINED_TRANSFORMATION'][0]
        a1, a2 = refs(ents[idt])[:2]
        occ[o]['T'] = placement(a2) @ np.linalg.inv(placement(a1))

children = {}
for o in occ.values(): children.setdefault(o['parent'], []).append(o)
roots = set(pd_name) - {o['child'] for o in occ.values()}

point_cache = {}
def brep_points(rep):
    if rep in point_cache: return point_cache[rep]
    seen, stack, pts = set(), [rep], []
    while stack:
        i = stack.pop()
        if i in seen: continue
        seen.add(i); t = typ(i)
        if t == 'VERTEX_POINT': pts.append(point(refs(ents[i])[0])); continue
        if t in ('DIRECTION','CARTESIAN_POINT','PLANE','CYLINDRICAL_SURFACE','CONICAL_SURFACE','TOROIDAL_SURFACE','LINE','CIRCLE','ELLIPSE','B_SPLINE_CURVE_WITH_KNOTS','AXIS2_PLACEMENT_3D'): continue
        stack.extend(refs(ents[i]))
    point_cache[rep] = np.array(pts); return point_cache[rep]

def cylinders(rep):
    seen, stack, out = set(), [rep], []
    while stack:
        i = stack.pop()
        if i in seen: continue
        seen.add(i); t = typ(i)
        if t == 'CYLINDRICAL_SURFACE':
            r = refs(ents[i]); rad = nums(ents[i].split(',')[-1])[0]
            out.append((placement(r[0]), rad)); continue
        if t in ('CARTESIAN_POINT', 'DIRECTION'): continue
        stack.extend(refs(ents[i]))
    return out

parts = []
def walk(pd, T, path):
    rep = rep_of_pd.get(pd)
    for b in brep_of.get(rep, []):
        p = brep_points(b)
        if len(p):
            w = (T[:3,:3] @ p.T).T + T[:3,3]
            parts.append(dict(path=path, pd=pd, rep=b, T=T, lo=w.min(0), hi=w.max(0)))
    for c in children.get(pd, []):
        walk(c['child'], T @ c['T'], path + '/' + c['name'])

for r in roots: walk(r, np.eye(4), pd_name[r])
if __name__ == '__main__':
    for p in parts:
        print(f"{p['path']:<70} lo={np.round(p['lo'],1)} hi={np.round(p['hi'],1)}")
