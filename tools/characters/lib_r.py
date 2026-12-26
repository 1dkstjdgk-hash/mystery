import bpy, math, mathutils
from mathutils import Vector
def scene(res=(700,900), engine='BLENDER_EEVEE', samples=24):
    s=bpy.context.scene; s.render.engine=engine; s.render.resolution_x,s.render.resolution_y=res
    try: s.eevee.taa_render_samples=samples
    except Exception: pass
    s.view_settings.view_transform='AgX'
    if not s.world: s.world=bpy.data.worlds.new('w')
    s.world.use_nodes=True; bg=s.world.node_tree.nodes.get('Background')
    if bg: bg.inputs[0].default_value=(0.05,0.055,0.065,1); bg.inputs[1].default_value=1
    for n,loc,e,sz,c in [('key',(-1.6,-2.6,2.9),110,0.6,(1,.93,.82)),('rim',(1.8,1.8,2.6),120,0.8,(.6,.75,1)),('fill',(2,-2.5,1),18,2,(.8,.85,1))]:
        l=bpy.data.lights.new(n,'AREA'); l.energy=e; l.size=sz; l.color=c
        o=bpy.data.objects.new(n,l); o.location=loc; o.rotation_euler=(Vector((0,0,1.2))-Vector(loc)).to_track_quat('-Z','Y').to_euler(); s.collection.objects.link(o)
def shot(path, target, cam, lens=60):
    s=bpy.context.scene; c=bpy.data.objects.get('cam')
    if not c: c=bpy.data.objects.new('cam',bpy.data.cameras.new('cam')); s.collection.objects.link(c)
    c.data.lens=lens; c.data.clip_start=0.01; c.location=cam; c.rotation_euler=(Vector(target)-Vector(cam)).to_track_quat('-Z','Y').to_euler(); s.camera=c
    s.render.filepath=path; bpy.ops.render.render(write_still=True)
