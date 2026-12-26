import bpy,os,numpy as np,json
bpy.ops.wm.open_mainfile(filepath=os.getcwd()+'/rigged.blend')
body=bpy.data.objects['body']; arm=bpy.data.objects['arm']
body.modifiers.remove([m for m in body.modifiers if m.type=='ARMATURE'][0])
names=[g.name for g in body.vertex_groups]
json.dump({'groups':names,'bones':{b.name:{'head':list(b.head_local),'tail':list(b.tail_local),'parent':b.parent.name if b.parent else None} for b in arm.data.bones}},open('bones.json','w'))
def dump(o,fn):
    me=o.data; n=len(me.vertices)
    V=np.empty(n*3); me.vertices.foreach_get('co',V)
    fs=np.empty(len(me.polygons),int); me.polygons.foreach_get('loop_start',fs); ft=np.empty(len(me.polygons),int); me.polygons.foreach_get('loop_total',ft)
    L=np.empty(len(me.loops),int); me.loops.foreach_get('vertex_index',L)
    uv=np.empty(len(me.loops)*2); me.uv_layers[0].data.foreach_get('uv',uv)
    W=np.zeros((n,len(names)),np.float32)
    for v in me.vertices:
        for g in v.groups: W[v.index,g.group]=g.weight
    W/=W.sum(1,keepdims=True).clip(1e-6)
    np.savez(fn,V=V.reshape(-1,3),fs=fs,ft=ft,L=L,uv=uv.reshape(-1,2),W=W.astype(np.float16)); print(fn,n,len(fs))
for lv in (0,1,3):
    o=body.copy(); o.data=body.data.copy(); bpy.context.scene.collection.objects.link(o)
    m=[m for m in o.modifiers if m.type=='MULTIRES'][0]
    if lv==0: o.modifiers.remove(m)
    else:
        m.levels=lv; m.render_levels=lv; m.sculpt_levels=lv
        dg=bpy.context.evaluated_depsgraph_get(); ev=o.evaluated_get(dg); me=bpy.data.meshes.new_from_object(ev,preserve_all_data_layers=True,depsgraph=dg); o.modifiers.clear(); o.data=me
    dump(o,'lv%d.npz'%lv)
for s in 'LR':
    o=bpy.data.objects['eye_'+s]; print(o.name,o.location[:],o.dimensions[:])
