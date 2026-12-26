import sys,os; sys.path.insert(0,os.getcwd()); sys.argv=['x','--','player']; src=open('final.py',encoding='utf-8').read()
exec(src[:src.index('# ---------- skin parts')]); quick='Q' in os.environ
V3=lambda *a:np.array(a,float); un=lambda v:v/np.linalg.norm(v)
def grip(ang,hand,dview,nview,at,spread=0):
    """Pose the right hand, then place its frame in view space (x right, y up, -z ahead)."""
    p=C.player_pose(); p.update({k:(C.I,1,1) for k in ('clav.R','arm.R','chest','spine','hips')}); p['fore.R']=(C.I,1.04,.9); p['hand.R']=(hand,1.08,1.06); p.update(C.curl('R',ang,1.08,1.04)); H=lambda n,e:np.array(C.BN[n][e]); td=un(H('thb2.R','tail')-H('thb1.R','head')); pn=C.palm('R')[1]; ta=np.cross(td,pn); tw=C.palm('R')[0]
    lift,f2,f3=ang['thb']; Rl=C.rot(ta,lift); w=np.cross(pn,tw); ax=Rl.T@w; p['thb1.R']=(Rl,1.08,1.04); p['thb2.R']=(C.rot(ax,f2),1.08,1.04); p['thb3.R']=(C.rot(ax,f3),1.08,1.04)
    m=C.solve(p); d,n,a=C.palm('R'); Rh=m['hand.R'][0]; d,n=Rh@d,Rh@n; a=np.cross(d,n); dv=un(V3(*dview)); nv=V3(*nview); nv=un(nv-dv*(nv@dv)); av=np.cross(dv,nv); Q=np.c_[dv,nv,av]@np.c_[d,n,a].T
    k=lambda f:m[f+'1.R'][1]; c=(k('idx')+k('mid')+k('rng')+k('pnk'))/4*.62+m['hand.R'][1]*.38; return m,Q,V3(*at)-Q@c
d,n0,a0=C.palm('R'); R_=C.rot
POSES={
 'flash':(grip({'idx':(48,62,34),'mid':(56,66,36),'rng':(60,66,38),'pnk':(62,62,38),'thb':(12,34,38)},R_(n0,16)@R_(a0,-14),(-.80,.18,-.56),(-.10,1,.10),(.006,-.022,-.060))),
 'knife':(grip({'idx':(62,78,42),'mid':(68,82,44),'rng':(72,82,44),'pnk':(74,78,42),'thb':(24,48,46)},R_(n0,16)@R_(a0,-14),(-.80,.18,-.56),(-.10,1,.10),(.006,-.016,-.070))),
 'open':(grip({'idx':(10,16,10),'mid':(14,20,12),'rng':(18,24,14),'pnk':(20,26,14),'thb':(4,8,10)},R_(a0,-10),(-.34,.10,-.94),(-.55,-.80,-.1),(-.01,-.01,-.10)))}
sel=lambda d:(lambda u,fa,ha:(fa>.55)&(u>.35)&(d['V'][:,0]<0))(*info(d['V'],d['W']))
lo,hi=sub(d1,sel(d1)),sub(d3,sel(d3)); EH=C.edges(dict(L=hi['L'].reshape(-1))); cH=paint(hi['V'],hi['W'],hi['V'],EH,False)
g=np.load('player_shirt.npz'); ft=g['ft']; st=np.r_[0,np.cumsum(ft)[:-1]]; PV=C.skin(d1['V'],d1['W'],M); kd=KDTree(len(PV)); [kd.insert(v,i) for i,v in enumerate(PV)]; kd.balance(); SV=g['V']; near=np.array([kd.find(v)[1] for v in SV]); u,fa,ha=info(d1['V'],d1['W']); ks=(fa[near]>.6)&(u[near]>.02)&(d1['V'][near][:,0]<0)
F=[g['L'][a:a+k] for a,k in zip(st,ft)]; F=[f for f in F if ks[f].all()]; us=np.unique(np.concatenate(F)); mp=np.full(len(SV),-1); mp[us]=np.arange(len(us)); F=[mp[f].tolist() for f in F]; SW=d1['W'][near[us]].copy()
# the sleeve follows the forearm only, so finger and wrist curl never drags cloth
SW[:]=0; SW[:,C.G.index('fore.R')]=1
Mf=M['fore.R']; Ai=np.linalg.inv(Mf[2]); SR=(SV[us]-Mf[3])@Ai.T
def yup(V): return np.c_[V[:,0],-V[:,2],V[:,1]]  # view space -> Blender, so glTF comes out in view space
def place(V,W,name): m,Q,t=POSES[name]; return yup(C.skin(V,W,m)@Q.T+t)
objs={}
for nm in POSES:
    o=mesh('skin_'+nm,place(lo['V'],lo['W'],nm),lo['L'],lo['uv']); s=bpy.data.meshes.new('sl_'+nm); s.from_pydata(place(SR,SW,nm).tolist(),[],F); s.shade_smooth(); so=bpy.data.objects.new('sleeve_'+nm,s); link(so); sm=so.modifiers.new('s','SUBSURF'); sm.levels=1; act(so); bpy.ops.object.modifier_apply(modifier='s'); objs[nm]=(o,so)
def edit(objs,fn): act(objs[0],*objs); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); fn(); bpy.ops.object.mode_set(mode='OBJECT')
o0,s0=objs['flash']; s0.data.uv_layers.new(name='UVMap')
edit([s0],lambda:bpy.ops.uv.smart_project(angle_limit=1.3,island_margin=.004)); edit([o0],lambda:(bpy.ops.uv.select_all(action='SELECT'),bpy.ops.uv.average_islands_scale(),bpy.ops.uv.pack_islands(margin=.004)))
def cp(a,b,nm='UVMap'):
    if not b.data.uv_layers: b.data.uv_layers.new(name=nm)
    x=np.empty(len(a.data.loops)*2,np.float32); a.data.uv_layers[0].data.foreach_get('uv',x); b.data.uv_layers[0].data.foreach_set('uv',x)
for nm in('knife','open'): cp(o0,objs[nm][0]); cp(s0,objs[nm][1])
log('posed',len(lo['V']),len(s0.data.vertices))
h=mesh('skin_flash_hi',place(hi['V'],hi['W'],'flash'),hi['L']); col(h,cH)
hs_=s0.copy(); hs_.data=s0.data.copy(); hs_.name='sleeve_flash_hi'; link(hs_); sm=hs_.modifiers.new('s','SUBSURF'); sm.levels=sm.render_levels=2; act(hs_); bpy.ops.object.modifier_apply(modifier='s'); X=co(hs_); n1,n2,n3=noise(X,24,21),noise(X,90,22),noise(X,9,23); nv=len(X)
c=np.tile(np.array((.40,.30,.105)),(nv,1)); c=mix(c,(.47,.38,.18),(n1-.4)); c=mix(c,(.24,.17,.07),(n3-.5)*1.6); c=mix(c,(.17,.04,.028),ss(.70,.84,noise(X,42,33))*.45)
KV=KDTree(len(X)); [KV.insert(v,i) for i,v in enumerate(X)]; KV.balance(); cnt={}
for p in s0.data.polygons:
    f=list(p.vertices)
    for q,w in zip(f,f[1:]+f[:1]): k=(min(q,w),max(q,w)); cnt[k]=cnt.get(k,0)+1
rim=co(s0)[np.unique([k for k,v in cnt.items() if v==1])]; hc=place(np.array([C.BN['hand.R']['head']]),np.eye(len(C.G))[[C.G.index('hand.R')]],'flash')[0]; rim=rim[np.linalg.norm(rim-hc,axis=1)<.09]; di=np.min(np.linalg.norm(X[:,None]-rim[None],axis=2),1) if len(rim) else np.full(nv,1.)
c=mix(c,(.14,.095,.035),(np.exp(-((di-.018)/.0013)**2)+.6*np.exp(-(di/.002)**2))*.8); c=mix(c,(.10,.07,.04),(1-ss(0,.05,di+.03*(n1-.5)))*.5); col(hs_,c*(.86+.24*n2)[:,None])
i0=src.index('# ---------- bake'); i1=src.index("sc.world=bpy.data.worlds.new('w')"); highs={'skin_flash':h,'sleeve_flash':hs_}; exec(src[i0:i1]); sc.world=bpy.data.worlds.new('w'); sc.world.light_settings.distance=.12
IM={}
for tag,ls,mt,ext in(('hand',[o0],himat('hh','c',1500,.35,.0006),.004),('sleeve',[s0],himat('hq','c',1300,.55,.0008),.006)):
    ci=image(tag+'_col',1024); bake(ls,ci,'EMIT',mt,ext); ni=image(tag+'_nrm',1024,True,(.5,.5,1,1)); bake(ls,ni,'NORMAL',mt,ext); ai=image(tag+'_ao',1024,True)
    for x in objs.values(): 
        for y in x: y.hide_render=True
    h.hide_render=hs_.hide_render=True; o0.hide_render=s0.hide_render=False; sc.cycles.samples=48; lm=bpy.data.materials.new('ao'); lm.use_nodes=True; nn=lm.node_tree.nodes.new('ShaderNodeTexImage'); nn.image=ai; lm.node_tree.nodes.active=nn; o=ls[0]; o.data.materials.clear(); o.data.materials.append(lm); act(o); bpy.ops.object.bake(type='AO',margin=8); sc.cycles.samples=16
    A=np.empty(1024*1024*4,np.float32); ai.pixels.foreach_get(A); A=A.reshape(-1,4)[:,:1]; K=np.empty(1024*1024*4,np.float32); ci.pixels.foreach_get(K); K=K.reshape(-1,4); K[:,:3]*=.45+.55*A; ci.pixels.foreach_set(K.ravel()); IM[tag]=(ci,ni)
log('baked')
i2=src.index('def gm('); i3=src.index("ms=gm('skin'"); exec(src[i2:i3]); mh=gm('hand',IM['hand'],.5); msl=gm('sleeve',IM['sleeve'],.92,True)
for a,b in objs.values(): a.data.materials.clear(); a.data.materials.append(mh); b.data.materials.clear(); b.data.materials.append(msl)
def flat(name,c,r,m,em=0):
    x=bpy.data.materials.new(name); x.use_nodes=True; p=x.node_tree.nodes['Principled BSDF']; p.inputs['Base Color'].default_value=(*c,1); p.inputs['Roughness'].default_value=r; p.inputs['Metallic'].default_value=m
    if em: p.inputs['Emission Color'].default_value=(*c,1); p.inputs['Emission Strength'].default_value=em
    return x
black=flat('torch_body',(.035,.038,.042),.42,.75); chrome=flat('torch_ring',(.42,.44,.46),.26,.95); lensm=flat('torch_lens',(1,.93,.80),.2,0,1); rub=flat('torch_grip',(.018,.018,.02),.85,0); steel=flat('blade',(.50,.52,.54),.28,.95); edge=flat('blade_edge',(.72,.74,.76),.18,1); wood=flat('handle',(.10,.045,.022),.6,0); rust=flat('blade_blood',(.12,.012,.010),.35,.1)
def lathe(name,prof,mat,seg=36,cx=-.010,cy=.010,knurl=0):
    V,L=[],[]
    for i,(z,r) in enumerate(prof):
        for k in range(seg): a=2*np.pi*k/seg; q=r*(1+(knurl if k%2 else 0)); V.append((cx+q*np.cos(a),cy+q*np.sin(a),z))
    for i in range(len(prof)-1):
        for k in range(seg): k2=(k+1)%seg; L.append([i*seg+k,i*seg+k2,(i+1)*seg+k2,(i+1)*seg+k])
    o=mesh(name,yup(np.array(V)),L); o.data.materials.append(mat); mm=o.modifiers.new('e','EDGE_SPLIT'); mm.split_angle=.6; return o
T=[lathe('torch_a',[(.052,0),(.052,.017),(.049,.0195),(.036,.0195),(.035,.0175),(.030,.0175),(.029,.0190),(-.130,.0190),(-.133,.0175),(-.138,.0175),(-.140,.020)],black),
 lathe('torch_g',[(.022,.0191),(.021,.0199),(-.108,.0199),(-.109,.0191)],rub,48,knurl=.035),
 lathe('torch_h',[(-.140,.020),(-.152,.0225),(-.170,.0305),(-.176,.0315),(-.180,.0315),(-.181,.0298),(-.186,.0298),(-.187,.0315),(-.191,.0315),(-.192,.0298),(-.197,.0298),(-.198,.0318),(-.208,.0318)],black),
 lathe('torch_r',[(-.208,.0318),(-.210,.0330),(-.219,.0330),(-.221,.0315),(-.221,.0275),(-.214,.0265)],chrome),lathe('torch_l',[(-.2145,.0268),(-.2150,.0)],lensm)]
sw=lathe('torch_s',[(0,0),(0,.0065),(.0035,.0060),(.0042,0)],chrome,20,0,0); 
for v in sw.data.vertices: x,y,z=v.co; v.co=(x-.010,.128+y*1.0-0,.0) if 0 else v.co
Vs=co(sw); Vv=np.c_[Vs[:,0],Vs[:,2],-Vs[:,1]]; Vv=np.c_[Vv[:,0]-.010,Vv[:,2]+.0285,Vv[:,1]-.122]; sw.data.vertices.foreach_set('co',yup(Vv).ravel()); sw.data.update(); T.append(sw)
# kitchen knife: tapered grind, spine, bolster, riveted handle
def loft(name,secs,mat):
    V,L=[],[]; n=len(secs[0])
    for s in secs: V+=list(s)
    for i in range(len(secs)-1):
        for k in range(n): L.append([i*n+k,i*n+(k+1)%n,(i+1)*n+(k+1)%n,(i+1)*n+k])
    o=mesh(name,yup(np.array(V)),L); o.data.materials.append(mat); mm=o.modifiers.new('e','EDGE_SPLIT'); mm.split_angle=.45; return o
cx,cy=-.010,.004
def bl(z,t): top=cy+.013-.010*t**3; bot=cy-.013+.024*t**2.2; w=.0013*(1-.75*t); m=bot+(top-bot)*.32; return [(cx-w,top,z),(cx+w,top,z),(cx+w,m,z),(cx+.0001,bot,z),(cx-.0001,bot,z),(cx-w,m,z)]
K=[loft('knife_b',[bl(-.118-.172*t,t) for t in np.linspace(0,.985,16)],steel),
 loft('knife_h',[[(cx+rx*np.cos(a),cy+ry*np.sin(a),z) for a in np.linspace(0,2*np.pi,16,endpoint=False)] for z,rx,ry in((.018,.002,.004),(.016,.0085,.014),(-.004,.0090,.0150),(-.045,.0080,.0120),(-.085,.0085,.0128),(-.108,.0085,.0130))],wood),
 loft('knife_c',[[(cx+rx*np.cos(a),cy+ry*np.sin(a),z) for a in np.linspace(0,2*np.pi,16,endpoint=False)] for z,rx,ry in((-.106,.0088,.0133),(-.110,.0090,.0137),(-.116,.0060,.0133),(-.120,.0020,.0128))],steel)]
for x in list(bpy.data.objects):
    if x.name.endswith('_hi') or x.type!='MESH': bpy.data.objects.remove(x)
roots={}
for nm in POSES:
    e=bpy.data.objects.new(nm,None); link(e); roots[nm]=e
    for o in objs[nm]+tuple(T if nm=='flash' else K if nm=='knife' else ()): o.parent=e; o.hide_render=False
al=[x for x in bpy.data.objects]; act(al[0],*al); bpy.ops.export_scene.gltf(filepath=os.getcwd()+'/hands.glb',export_format='GLB',use_selection=True,export_image_format='WEBP',export_image_quality=82,export_yup=True,export_apply=True); log('exported',os.path.getsize('hands.glb')//1024,'KB','tris',sum(len(p.vertices)-2 for p in objs['flash'][0].data.polygons),sum(len(p.vertices)-2 for p in objs['flash'][1].data.polygons))
lib_r.scene((760,560)); 
for l in bpy.data.objects:
    if l.type=='LIGHT': l.location=Vector(yup(np.array([[.5,.9,.6] if l.name=='key' else [-.8,.6,-.6] if l.name=='rim' else [-.4,.2,.8]]))[0]); l.rotation_euler=(-l.location).to_track_quat('-Z','Y').to_euler(); l.data.energy*=.12; l.data.size=.4
cv=lambda x,y,z:tuple(yup(np.array([[x,y,z]],float))[0])
for nm in POSES:
    for q in POSES: 
        for o in roots[q].children: o.hide_render=q!=nm
    # the game camera: hand group sits at (.28,-.22,-.48) from the eye
    lib_r.shot(os.getcwd()+'/h_%s_0.png'%nm,cv(-.28,.22,-3),cv(-.28,.22,.48),24); lib_r.shot(os.getcwd()+'/h_%s_1.png'%nm,cv(0,0,-.05),cv(-.30,.25,.22),45)
log('done')
