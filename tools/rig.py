"""Pack the project's printable parts into an indexed, Y-up GLB. Pass hardware/ as argv[1]."""
from pathlib import Path
import sys, struct, json
root = Path(sys.argv[1])
data = bytearray()
doc = dict(asset=dict(version='2.0'), scene=0, scenes=[dict(nodes=[])], nodes=[], meshes=[], accessors=[], bufferViews=[])
def buffer(rows, kind):
    start = len(data)
    for row in rows:
        data.extend(struct.pack('<3'+kind,*row))
    doc['bufferViews'].append(dict(buffer=0,byteOffset=start,byteLength=len(data)-start))
    acc = dict(bufferView=len(doc['bufferViews'])-1,componentType=5126 if kind=='f' else 5125,
               count=len(rows) if kind=='f' else len(rows)*3,type='VEC3' if kind=='f' else 'SCALAR')
    if kind=='f':
        acc.update(min=list(map(min,zip(*rows))),max=list(map(max,zip(*rows))))
    doc['accessors'].append(acc)
    return len(doc['accessors'])-1
def part(name,path,x,y,z):
    vertices, faces = {}, []
    for tri in struct.iter_unpack('<12fH',(root/(path+'.stl')).read_bytes()[84:]):
        face=[]
        for i in [3,6,9]:
            a,b,c=tri[i:i+3]
            key=tuple(round(t,3) for t in (a-x,c+z,y-b))
            face.append(vertices.setdefault(key,len(vertices)))
        if len(set(face))==3: faces.append(face)
    index=len(doc['nodes'])
    doc['scenes'][0]['nodes'].append(index)
    doc['nodes'].append(dict(name=name,mesh=index))
    doc['meshes'].append(dict(primitives=[dict(attributes=dict(POSITION=buffer(vertices,'f')),indices=buffer(faces,'I'))]))
r='control-r3/'
s='control-suite/stl/'
part('coreWhite',r+'mesh/Shell',64.5,44.5,0)
part('coreDark',r+'mesh/Boot',64.5,44.5,0)
part('railDark',s+'Manifold_Body-assembled',38,114,0)
for n,p,x,y,z in [('core','Control',72.7,53.2,89),('rail','Manifold',33.7,109.2,26)]:
    for col,src in [('White','White'),('Ink','Black_ink'),('Orange','Orange_ink')]:
        part(n+'Lid'+col,s+p+'_Lid_'+src,x,y,z)
for path in sorted(Path("build/pump").resolve().glob("*.stl")):
    part("pump"+path.stem,str(path.with_suffix("")),0,0,0)
assert any(n["name"]=="pumpBlue" for n in doc["nodes"]), "Run Blender with tools/pump.py first"
for col,src in [('Dark','chassis'),('Steel','base'),('Ink','screws')]:
    part('drive'+col,r+'Iron/mesh/Valve_'+src,3,12,0)
for l in 'ABCDE':
    for col,src in [('White','cover'),('Ink','black'),('Orange','orange')]:
        part(l+col,'print-release/V3/STL/05-VALVES/'+l+'/Front_'+src,3,12,29)
doc['buffers']=[dict(byteLength=len(data))]
meta=json.dumps(doc,separators=(',',':')).encode()
meta+=b' '*(-len(meta)%4)
Path('public/rig.glb').write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(meta)+len(data),len(meta),b'JSON')+meta+struct.pack('<I4s',len(data),b'BIN\0')+data)
