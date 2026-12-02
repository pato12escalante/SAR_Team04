import json, sys
from OCP.STEPControl import STEPControl_Reader
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID, TopAbs_REVERSED
from OCP.BRep import BRep_Tool
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
r = STEPControl_Reader(); r.ReadFile(sys.argv[1]); r.TransferRoots(); shape = r.OneShape()
out = []
ex = TopExp_Explorer(shape, TopAbs_SOLID)
while ex.More():
    s = ex.Current(); BRepMesh_IncrementalMesh(s, float(sys.argv[2]), False, 0.5, True); tris = []
    fx = TopExp_Explorer(s, TopAbs_FACE)
    while fx.More():
        f = TopoDS.Face(fx.Current()); l = TopLoc_Location(); t = BRep_Tool.Triangulation_s(f, l)
        if t is not None:
            tr = l.Transformation(); rev = f.Orientation() == TopAbs_REVERSED
            pts = [t.Node(i).Transformed(tr) for i in range(1, t.NbNodes()+1)]
            for k in range(1, t.NbTriangles()+1):
                a, b, c = t.Triangle(k).Get()
                if rev: b, c = c, b
                tris.append([[round(p.X(),2), round(p.Y(),2), round(p.Z(),2)] for p in (pts[a-1], pts[b-1], pts[c-1])])
        fx.Next()
    out.append(tris); ex.Next()
json.dump(out, open('solids.json', 'w'))
print(len(out), 'solids', sum(map(len, out)), 'tris')
