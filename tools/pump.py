"""blender -b Watering-Daylight.blend -P tools/pump.py. Export exterior parts in assembly coordinates."""
from pathlib import Path
import struct
import bpy
from mathutils import Vector

scene = next(s for s in bpy.data.scenes if s.name.startswith("03 /"))
bpy.context.window.scene = scene
deps = bpy.context.evaluated_depsgraph_get()
parts = {}
colors = {"PLA White":"White", "PLA Black":"Ink", "PLA Orange":"Orange", "PC":"Blue",
          "POM":"White", "PP":"Ivory", "Nickel can":"Steel", "Type":"Ink", "Print":"White"}
for obj in scene.objects:
    if obj.type != "MESH" or obj.hide_render:
        continue
    if not (obj.name.startswith("FILM / Pump / Pump_") or obj.name.startswith("KPHM100 / ")):
        continue
    center = obj.matrix_world @ (sum(map(Vector,obj.bound_box),Vector())/8)
    if not (-.845<center.x<-.720 and .092<center.y<.144 and 1.430<center.z<1.500):
        continue
    if obj.name.startswith("KPHM100") and center.x>-.785:
        continue
    if any(x in obj.name for x in ("Terminal","Motor","Gear","Rotor","Roller","Pivot","Boss","Back disc","Tube")):
        continue
    o = obj.evaluated_get(deps)
    mesh = o.to_mesh()
    mesh.calc_loop_triangles()
    vertices = [o.matrix_world @ v.co * 1000 + Vector((772,-118,-1438)) for v in mesh.vertices]
    for face in mesh.loop_triangles:
        material = mesh.materials[face.material_index].name.split(" / ")[-1]
        color = colors.get(material,"Dark")
        a,b,c = (vertices[k] for k in face.vertices)
        parts.setdefault(color,[]).append(struct.pack("<12fH",0,0,0,*a,*b,*c,0))
    o.to_mesh_clear()
out=Path(__file__).resolve().parents[1]/'build'/'pump'
out.mkdir(exist_ok=True, parents=True)
for color,tris in parts.items():
    print(color,len(tris))
    (out/(color+'.stl')).write_bytes(struct.pack('<80sI',b'KPHM100',len(tris))+b''.join(tris))
