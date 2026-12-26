import bpy,os,sys,numpy as np
from mathutils import Vector
sys.path.insert(0,os.getcwd()); import lib_r
bpy.ops.wm.open_mainfile(filepath=os.getcwd()+'/base.blend')
for n in ['Hand  - Realistic']: bpy.data.objects.remove(bpy.data.objects[n])
off=Vector((-2.2643022537231445,0,0))
body=bpy.data.objects['GEO-body_male_realistic']; body.name='body'
for o in list(bpy.data.objects):
    if o.type!='MESH': bpy.data.objects.remove(o)
for s in 'LR': 
    e=bpy.data.objects['GEO-body_male_realistic.eye.'+s]; e.parent=None; e.matrix_world.translation=Vector(e.location)-(off if e.location.x<-1 else Vector()); e.name='eye_'+s
body.location=(0,0,0)
V=np.array([v.co[:] for v in body.data.vertices]); E=np.array([e.vertices[:] for e in body.data.edges])
def comps(mask):
    ids=np.where(mask)[0]; par={i:i for i in ids}
    def f(a):
        while par[a]!=a: par[a]=par[par[a]]; a=par[a]
        return a
    for a,b in E[mask[E[:,0]]&mask[E[:,1]]]: par[f(a)]=f(b)
    d={}
    for i in ids: d.setdefault(f(i),[]).append(i)
    return [np.array(x) for x in d.values() if len(x)>8]
wr=np.array([.360,-.047,.900]); d=np.array([.276,-.247,-.929]); t=(V-np.array([.376,-.068,.878]))@d
hand=(V[:,0]>.30)&(V[:,2]<.95)&(V[:,2]>.55)
J={'hips':((0,.02,.93),(0,.0,1.12)),'spine':((0,.0,1.12),(0,.0,1.30)),'chest':((0,.0,1.30),(0,.012,1.425)),'neck':((0,.012,1.425),(0,-.02,1.515)),'head':((0,-.02,1.515),(0,-.03,1.68)),
 'clav.L':((.02,-.01,1.40),(.165,.012,1.375)),'arm.L':((.172,.012,1.362),(.278,.012,1.118)),'fore.L':((.278,.012,1.118),tuple(wr)),
 'hand.L':(tuple(wr),(.405,-.110,.800)),
 'leg.L':((.095,.0,.885),(.136,.0,.47)),'shin.L':((.136,.0,.47),(.172,.062,.085)),'foot.L':((.172,.062,.085),(.21,-.055,.022)),'toe.L':((.21,-.055,.022),(.225,-.125,.018))}
par={'spine':'hips','chest':'spine','neck':'chest','head':'neck','clav.L':'chest','arm.L':'clav.L','fore.L':'arm.L','hand.L':'fore.L','leg.L':'hips','shin.L':'leg.L','foot.L':'shin.L','toe.L':'foot.L'}
F=sorted([c for c in comps(hand&(t>.112))],key=lambda c:V[c][:,1].mean())  # index..pinky by y
print('fingers',len(F))
for name,c in zip(['idx','mid','rng','pnk'],F):
    p=V[c]; tt=t[c]; lo,hi=tt.min(),tt.max(); base=p[tt<lo+.012].mean(0); tip=p[tt>hi-.006].mean(0); mid=p[(tt>lo+.4*(hi-lo)-.008)&(tt<lo+.4*(hi-lo)+.008)].mean(0)
    dr=(mid-base)/np.linalg.norm(mid-base); back={'idx':.026,'mid':.028,'rng':.027,'pnk':.024}[name]
    mcp=base-dr*back; L=np.linalg.norm(tip-mcp); pip=mcp+dr*L*.47; e=tip-pip; dip=pip+e*.52
    print(name,'len',round(L,3),mcp.round(3),pip.round(3),dip.round(3),tip.round(3))
    J[name+'1.L']=(tuple(mcp),tuple(pip)); J[name+'2.L']=(tuple(pip),tuple(dip)); J[name+'3.L']=(tuple(dip),tuple(tip))
    par[name+'1.L']='hand.L'; par[name+'2.L']=name+'1.L'; par[name+'3.L']=name+'2.L'
J['thb1.L']=((.366,-.082,.876),(.371,-.125,.850)); J['thb2.L']=((.371,-.125,.850),(.370,-.153,.826)); J['thb3.L']=((.370,-.153,.826),(.370,-.175,.803))
par.update({'thb1.L':'hand.L','thb2.L':'thb1.L','thb3.L':'thb2.L'})
for k in [k for k in J if k.endswith('.L')]:
    m=lambda p:(-p[0],p[1],p[2]); J[k[:-1]+'R']=tuple(m(p) for p in J[k]); q=par[k]; par[k[:-1]+'R']=q[:-1]+'R' if q.endswith('.L') else q
ad=bpy.data.armatures.new('arm'); arm=bpy.data.objects.new('arm',ad); bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active=arm; bpy.ops.object.mode_set(mode='EDIT')
for k,(a,b) in J.items():
    eb=ad.edit_bones.new(k); eb.head=a; eb.tail=b
for k,q in par.items(): ad.edit_bones[k].parent=ad.edit_bones[q]
bpy.ops.object.mode_set(mode='OBJECT')
for o in bpy.context.selected_objects: o.select_set(False)
body.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active=arm
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
# armature must act before the multires detail
bpy.context.view_layer.objects.active=body
bpy.ops.object.modifier_move_to_index(modifier=[m.name for m in body.modifiers if m.type=='ARMATURE'][0],index=0)
un=sum(1 for v in body.data.vertices if not v.groups); print('unweighted',un,[m.type for m in body.modifiers])
bpy.ops.wm.save_as_mainfile(filepath=os.getcwd()+'/rigged.blend')
