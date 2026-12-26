import bpy,sys,os,time,numpy as np; sys.path.insert(0,os.getcwd()); import chars as C, lib_r
from mathutils.kdtree import KDTree
kind=sys.argv[sys.argv.index('--')+1]; T0=time.time(); ent=kind=='entity'
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; link=sc.collection.objects.link
d=C.load(1); L=d['L'].reshape(-1,4); R=d['V']; W=d['W']; pose=C.entity_pose() if ent else C.player_pose()
apose={k:v for k,v in pose.items()}
for k in pose:
    if k[:3] in('arm','for','cla','han','thb','idx','mid','rng','pnk'): apose[k]=(np.eye(3),pose[k][1],pose[k][2])
fit={k:(v[0],v[1],max(v[2],.80 if ent and k[:4] in('ches','clav') else .86) if k[:4] in('hips','spin','ches','clav','arm.','fore','leg.','shin') else v[2]) for k,v in apose.items()}
if ent:
    for k in ('leg.L','leg.R','shin.L','shin.R'): fit[k]=(fit[k][0],fit[k][1],.78)
A=C.skin(R,W,C.solve(apose)); Fit=C.skin(R,W,C.solve(fit)); P=C.skin(R,W,C.solve(pose))
def mesh(n,V,F):
    m=bpy.data.meshes.new(n); m.from_pydata(np.asarray(V).tolist(),[],np.asarray(F).tolist()); m.shade_smooth(); o=bpy.data.objects.new(n,m); link(o); return o
def get(o,ev=False):
    me=o.evaluated_get(bpy.context.evaluated_depsgraph_get()).data if ev else o.data
    V=np.empty(len(me.vertices)*3); me.vertices.foreach_get('co',V); return V.reshape(-1,3)
def nor(o):
    N=np.empty(len(o.data.vertices)*3); o.data.vertices.foreach_get('normal',N); return N.reshape(-1,3)
def act(o):
    bpy.context.view_layer.objects.active=o
    for x in bpy.context.selected_objects: x.select_set(False)
    o.select_set(True)
gi=lambda *n:[C.G.index(x) for x in n]
el=np.array(C.BN['fore.L']['head']); wrd=np.array(C.BN['fore.L']['tail'])-el; fl=np.linalg.norm(wrd); wrd/=fl
hx=R.copy(); hx[:,0]=np.abs(hx[:,0]); u_fore=(hx-el)@wrd/fl
farm=W[:,gi('fore.L','fore.R','hand.L','hand.R')].sum(1)+W[:,[i for i,g in enumerate(C.G) if g[:3] in('idx','mid','rng','pnk','thb')]].sum(1)
head=W[:,gi('head','neck')].sum(1)
rng=np.random.default_rng(3); 
def noise(p,f,seed=0):
    r=np.random.default_rng(seed); o=np.zeros(len(p))
    for k in range(6):
        w=r.normal(size=3); w/=np.linalg.norm(w); o+=np.sin(p@w*f*(1+.6*k)+r.uniform(0,6.3))/(1+.5*k)
    return o/2.4
kdF=KDTree(len(Fit)); [kdF.insert(v,i) for i,v in enumerate(Fit)]; kdF.balance()
def garment(n,infl,keep,vox,sm):
    o=mesh(n,Fit,L); N=nor(o); wt=infl*(1-.0*head); o.data.vertices.foreach_set('co',(Fit+N*wt[:,None]).ravel()); o.data.update()
    act(o); o.data.remesh_voxel_size=vox; o.data.use_remesh_fix_poles=True; bpy.ops.object.voxel_remesh()
    V=get(o); E=np.empty(len(o.data.edges)*2,int); o.data.edges.foreach_get('vertices',E); V=C.smooth(V,E.reshape(-1,2),np.ones(len(V)),sm,.6)
    near=np.array([kdF.find(v)[1] for v in V]); k=keep(near)
    F=[list(p.vertices) for p in o.data.polygons]; F=[f for f in F if all(k[i] for i in f)]
    use=np.unique(np.concatenate([np.array(f) for f in F])); mp=np.full(len(V),-1); mp[use]=np.arange(len(use)); bpy.data.objects.remove(o)
    # round the stair-stepped cut line
    V=V[use]; cnt={}
    for f in F:
        for a,b in zip(f,f[1:]+f[:1]): q=(min(mp[a],mp[b]),max(mp[a],mp[b])); cnt[q]=cnt.get(q,0)+1
    be=np.array([q for q,c in cnt.items() if c==1]); a=np.r_[be[:,0],be[:,1]]; b=np.r_[be[:,1],be[:,0]]; bc=np.bincount(a,minlength=len(V))
    for _ in range(5 if ent else 26):
        S=np.stack([np.bincount(a,V[b,k],len(V)) for k in range(3)],1); m=bc>0; V[m]+=.6*(S[m]/bc[m,None]-V[m])
    al=np.array(sorted(cnt)); V=C.smooth(V,al,(bc==0)*1.0,6,.5)
    F=[[int(mp[i]) for i in f] for f in F]; g=mesh(n,V,F); act(g); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.separate(type='LOOSE'); bpy.ops.object.mode_set(mode='OBJECT')
    parts=[x for x in bpy.data.objects if x.name.startswith(n)]; parts.sort(key=lambda x:-len(x.data.vertices))
    for x in parts[1:]: bpy.data.objects.remove(x)
    parts[0].name=n; return parts[0]
rag=(lambda i,s:noise(R[i],95,s)*.5+noise(R[i],38,s+1)*.5) if ent else (lambda i,s:0*R[i][:,0])
cut=.50 if ent else 1.10; hem=.80 if ent else .83; ank=.27 if ent else .115
def k_shirt(i):
    r=R[i]; vneck=(r[:,1]<0)&(np.abs(r[:,0])<.052*np.clip((r[:,2]-1.285)/.11,0,1)*1.1)
    return (r[:,2]>hem+.03*rag(i,5))&(head[i]<.32)&~vneck&((farm[i]<.5)|(u_fore[i]<cut+.16*rag(i,7)))
def k_pants(i): r=R[i]; return (r[:,2]<.985)&(r[:,2]>ank+.07*rag(i,9))&(farm[i]<.4)
torso=np.full(len(R),.036 if not ent else .034); torso[farm>.3]=.024
pants=garment('pants',np.full(len(R),.026 if not ent else .024),k_pants,.0125,14); shirt=garment('shirt',torso,k_shirt,.0125,14)
print(kind,'shirt',len(shirt.data.vertices),'pants',len(pants.data.vertices),round(time.time()-T0,1))
# body collider moves from the arms-out pose to the final pose
bod=mesh('bod',A,L); bod.shape_key_add(name='b'); k=bod.shape_key_add(name='f'); k.data.foreach_set('co',P.ravel())
mids=[]
END=46; MOVE=22
for f,v in ((1,0),(MOVE,1)): k.value=v; k.keyframe_insert('value',frame=f)
def coll(o,t):
    act(o); bpy.ops.object.modifier_add(type='COLLISION'); o.collision.thickness_outer=t; o.collision.cloth_friction=12; o.collision.damping=.6
coll(bod,.004); sc.frame_start=1; sc.frame_end=END
def sim(o,pin,bend):
    act(o); vg=o.vertex_groups.new(name='pin'); V=get(o); near=[kdF.find(v)[1] for v in V]; 
    for i,n in enumerate(near):
        w=pin(R[n]); 
        if w>0: vg.add([i],w,'REPLACE')
    m=o.modifiers.new('c','CLOTH'); s=m.settings; s.quality=6; s.mass=.3; s.tension_stiffness=s.compression_stiffness=18; s.shear_stiffness=6; s.bending_stiffness=bend; s.tension_damping=s.compression_damping=8; s.air_damping=1.2; s.vertex_group_mass='pin'; s.pin_stiffness=.6
    c=m.collision_settings; c.use_collision=True; c.distance_min=.004; c.collision_quality=2; c.use_self_collision=(o.name=="shirt"); c.self_distance_min=.004; m.point_cache.frame_start=1; m.point_cache.frame_end=END
    return m
def run(o):
    for f in range(1,END+1): sc.frame_set(f)
    V=get(o,True); o.modifiers.clear(); return V
def waist(r): return 1.0 if r[2]>.962 else 0.0
# pinned vertices follow the body only through collision, so pin just the waistband (the hips do not move)
sim(pants,waist,2.0); Vp=run(pants); pants.data.vertices.foreach_set('co',Vp.ravel()); pants.data.update(); print('pants done',round(time.time()-T0,1))
sc.frame_set(1); coll(pants,.003)
def yoke(r):  # the seam over the shoulders holds the shirt up
    return .9 if ent and r[2]>1.385 and abs(r[0])<.15 else 0.0
sim(shirt,yoke,1.6); Vs=run(shirt); shirt.data.vertices.foreach_set('co',Vs.ravel()); shirt.data.update(); print('shirt done',round(time.time()-T0,1))
for n,o,V in(('shirt',shirt,Vs),('pants',pants,Vp)):
    F=[list(p.vertices) for p in o.data.polygons]; ft=np.array([len(f) for f in F]); near=np.array([kdF.find(v)[1] for v in get(o)]); np.savez('%s_%s.npz'%(kind,n),V=V,L=np.concatenate(F),ft=ft)
for o in(shirt,pants):
    for m in list(o.modifiers): o.modifiers.remove(m)
bod.shape_key_clear(); bod.modifiers.clear(); bod.data.vertices.foreach_set('co',P.ravel()); bod.data.update()
lib_r.scene((800,1000)); mt=bpy.data.materials.new('m'); mt.use_nodes=True; mt.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(.35,.28,.12,1); mt.use_backface_culling=False
for o in(shirt,pants): o.data.materials.append(mt)
c=(P[:,2].min()+P[:,2].max())/2; Wd=os.getcwd()+'/'
for i,p in enumerate([(0,-3.6,c+.2),(2.9,-2.2,c+.2),(-1.5,3.3,c+.2)]): lib_r.shot(Wd+'c_%s_%d.png'%(kind,i),(0,0,c),p,50)
