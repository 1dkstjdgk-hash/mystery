"""The empty gown in the drain: dressed on the patient, sat down against a wall, then the body shrinks away inside it."""
import sys; sys.argv=sys.argv[:sys.argv.index('--')+1 if '--' in sys.argv else None]+([] if '--' in sys.argv else ['--'])+['player']
exec(open('cloth.py',encoding='utf-8').read().split('# body collider')[0])
def sit(t,thin=1.):
    r=lambda ax,a: C.rot(ax,a*t); p=dict(C.player_pose()); s=t*t*(3-2*t)
    def put(b,Q): p[b]=(Q,p[b][1],p[b][2]*thin)
    for b in list(p): p[b]=(p[b][0],p[b][1],p[b][2]*(thin if b[:4] not in('hips','ches','clav') else (1+thin)/2))
    put('hips',I3); put('spine',r(C.X,6)); put('chest',r(C.X,24)@r(C.Y,-5)); put('neck',r(C.X,34)); put('head',r(C.X,26))
    put('leg.L',r(C.X,-136)@r(C.Y,8)); put('shin.L',r(C.X,92)); put('foot.L',r(C.X,30))
    put('leg.R',r(C.X,-126)@r(C.Y,-16)); put('shin.R',r(C.X,72)); put('foot.R',r(C.X,30))
    put('arm.L',r(C.X,-42)@r(C.Y,14)); put('fore.L',r(C.Z,-34)@r(C.X,-34)); put('arm.R',r(C.X,-14)@r(C.Y,2)); put('fore.R',r(C.Z,22)@r(C.X,-30))
    for s_ in 'LR': p['clav.'+s_]=(r(C.Y,12 if s_=='L' else -12),p['clav.'+s_][1],p['clav.'+s_][2])
    return C.skin(R,W,C.solve(p))
I3=np.eye(3); P0=sit(0); PS=sit(1); body=(W[:,gi('hips','leg.L','leg.R')].sum(1)>.5)
seat=PS[body][:,2].min()+.012; back=PS[:,1][(R[:,2]>.9)&(farm<.2)].max()+.004; print('seat',seat,'feet',PS[W[:,gi('foot.L','foot.R')].sum(1)>.5][:,2].min(),'back',back)
bod=mesh('bod',A,L); bod.shape_key_add(name='b'); MOVE=26; THIN=(30,38); END=50; N=9; keys=[]
def key(n,V): k=bod.shape_key_add(name=n); k.data.foreach_set('co',V.ravel()); return k
fr=[1+(MOVE-1)*i/(N-1) for i in range(N)]
for i in range(N): keys.append((key('s%d'%i,sit(i/(N-1))),fr[i]))
keys.append((key('hold',PS),THIN[0])); keys.append((key('thin',sit(1,.84)),THIN[1]))
for i,(k,f) in enumerate(keys):
    for j,(_,g) in enumerate(keys): k.value=1.0 if i==j else 0.0; k.keyframe_insert('value',frame=g)
for fc in (bod.data.shape_keys.animation_data.action.layers[0].strips[0].channelbags[0].fcurves): 
    for q in fc.keyframe_points: q.interpolation='LINEAR'
def coll(o,t):
    act(o); bpy.ops.object.modifier_add(type='COLLISION'); o.collision.thickness_outer=t; o.collision.cloth_friction=14; o.collision.damping=.6
coll(bod,.004)
fl_=mesh('floor',np.array([[-2,-2,0],[2,-2,0],[2,2,0],[-2,2,0]]),[[0,1,2,3]]); wl=mesh('wall',np.array([[-2,0,-1],[2,0,-1],[2,0,3],[-2,0,3]]),[[0,1,2,3]])
for o,ax,a,b in((fl_,2,-.2,seat),(wl,1,back+.35,back)):
    o.location[ax]=a; o.keyframe_insert('location',frame=int(MOVE*.55)); o.location[ax]=b; o.keyframe_insert('location',frame=MOVE+2); coll(o,.004)
sc.frame_start=1; sc.frame_end=END
def sim(o,pin,bend):
    act(o); vg=o.vertex_groups.new(name='pin'); V=get(o)
    for i,v in enumerate(V):
        w=pin(R[kdF.find(v)[1]])
        if w>0: vg.add([i],w,'REPLACE')
    m=o.modifiers.new('c','CLOTH'); s=m.settings; s.quality=8; s.mass=.25; s.tension_stiffness=s.compression_stiffness=22; s.shear_stiffness=8; s.bending_stiffness=bend; s.tension_damping=s.compression_damping=8; s.air_damping=1.4; s.vertex_group_mass='pin'; s.pin_stiffness=.5
    c=m.collision_settings; c.use_collision=True; c.distance_min=.004; c.collision_quality=3; c.use_self_collision=True; c.self_distance_min=.004; m.point_cache.frame_start=1; m.point_cache.frame_end=END
def run(o):
    for f in range(1,END+1): sc.frame_set(f)
    V=get(o,True); o.modifiers.clear(); return V
def keep(o,V): o.data.vertices.foreach_set('co',V.ravel()); o.data.update()
sim(pants,lambda r:1.0 if r[2]>.962 else 0.0,3.0); 
# the pants' motion must be a collider for the shirt, so remember every frame
sc.frame_set(1); fp=[]
for f in range(1,END+1): sc.frame_set(f); fp.append(get(pants,True).copy())
rest=get(pants).copy(); pants.modifiers.clear(); pants.shape_key_add(name='b')
sel=list(range(0,END,3))+[END-1]; ks=[]
for i in sel: k=pants.shape_key_add(name='p%d'%i); k.data.foreach_set('co',fp[i].ravel()); ks.append((k,i+1))
for i,(k,_) in enumerate(ks):
    for j in range(max(0,i-1),min(len(ks),i+2)): k.value=1.0 if i==j else 0.0; k.keyframe_insert('value',frame=ks[j][1])
print('pants',round(time.time()-T0,1)); sc.frame_set(1); coll(pants,.003); sim(shirt,lambda r:0.0,2.6); Vs=run(shirt); print('shirt',round(time.time()-T0,1))
Vp=fp[-1]
for n,o,V in(('shirt',shirt,Vs),('pants',pants,Vp)):
    F=[list(p.vertices) for p in o.data.polygons]; ft=np.array([len(f) for f in F]); rst=R[[kdF.find(v)[1] for v in (get(o) if n=='shirt' else rest)]]
    np.savez('gown_%s.npz'%n,V=V-[0,back,seat],L=np.concatenate(F),ft=ft,rest=rst)
for o in list(bpy.data.objects):
    if o.type=='MESH': bpy.data.objects.remove(o)
lib_r.scene((900,800)); mt=bpy.data.materials.new('m'); mt.use_nodes=True; mt.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(.35,.28,.12,1)
for n in('shirt','pants'):
    g=np.load('gown_%s.npz'%n); st=np.r_[0,np.cumsum(g['ft'])[:-1]]; o=mesh(n,g['V'],[g['L'][a:a+k] for a,k in zip(st,g['ft'])]); o.data.materials.append(mt); print(n,g['V'].min(0).round(2),g['V'].max(0).round(2))
w=os.getcwd()+'/gc_'
for i,p in enumerate([(0.15,-2.2,1.5),(1.6,-1.2,.8),(-1.6,-1.0,1.0)]): lib_r.shot(w+'%d.png'%i,(0,-.35,.3),p,45)
