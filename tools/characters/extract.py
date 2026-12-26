import bpy,sys,os; sys.path.insert(0,os.getcwd()); import lib_r
src=os.getcwd()+'/human-base-meshes-bundle-v1.4.1/human_base_meshes_bundle.blend'
bpy.ops.wm.read_factory_settings(use_empty=True)
with bpy.data.libraries.load(src) as (a,b):
    print('NAMES',[n for n in a.objects if 'body_male_real' in n or 'Realistic' in n or 'body - ' in n.lower()])
    b.objects=[n for n in a.objects if 'body_male_realistic' in n or n in('Hand - Realistic','Body Male - Realistic','Male Body - Realistic')or(n.startswith('Hand')and'Real' in n)]
for o in [x for x in b.objects if x and x.type=='MESH']:
    bpy.context.scene.collection.objects.link(o); m=[x for x in o.modifiers if x.type=='MULTIRES']
    co=[o.matrix_world@v.co for v in o.data.vertices]
    print('GOT',o.name,len(co),'levels',[x.total_levels for x in m],'loc',o.location[:], 'z',min(c.z for c in co),max(c.z for c in co),'x',min(c.x for c in co),max(c.x for c in co),'y',min(c.y for c in co),max(c.y for c in co), 'vg',len(o.vertex_groups),'mats',[x.name for x in o.data.materials if x],'attrs',[a.name for a in o.data.attributes][:12])
bpy.ops.wm.save_as_mainfile(filepath=os.getcwd()+'/base.blend')
