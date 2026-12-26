import bpy,sys,os,time,json,numpy as np; sys.path.insert(0,os.getcwd()); import chars as C, lib_r
from mathutils.kdtree import KDTree
from mathutils.bvhtree import BVHTree
from mathutils import Vector
kind=sys.argv[sys.argv.index('--')+1]; T0=time.time(); ent=kind=='entity'; TEX=2048 if ent else 1024; ss=C.ss
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; link=sc.collection.objects.link
pose=C.entity_pose() if ent else C.player_pose(); M=C.solve(pose); T308=np.load('t308.npy')
def log(*a): print('>>',round(time.time()-T0,1),*a)
# ---------- game skeleton ----------
JM={'Body':'hips','Head':'neck','ArmL':'arm.L','ForeL':'fore.L','HandL':'hand.L','ArmR':'arm.R','ForeR':'fore.R','HandR':'hand.R','LegL':'leg.L','ShinL':'shin.L','FootL':'foot.L','LegR':'leg.R','ShinR':'shin.R','FootR':'foot.R'}
PAR={'Head':'Body','ArmL':'Body','ArmR':'Body','ForeL':'ArmL','ForeR':'ArmR','HandL':'ForeL','HandR':'ForeR','ShinL':'LegL','ShinR':'LegR','FootL':'ShinL','FootR':'ShinR'}
GB=list(JM)
def gb(g):
    s=g[-1]
    if g in('hips','spine','chest') or g.startswith('clav'): return 'Body'
    if g in('neck','head'): return 'Head'
    if g.startswith('arm'): return 'Arm'+s
    if g.startswith('fore'): return 'Fore'+s
    if g.startswith('leg'): return 'Leg'+s
    if g.startswith('shin'): return 'Shin'+s
    if g[:4] in('foot','toe.'): return 'Foot'+s
    return 'Hand'+s
CM=np.zeros((len(C.G),len(GB)),np.float32)
for i,g in enumerate(C.G): CM[i,GB.index(gb(g))]=1
d1=C.load(1); d3=C.load(3); d1['L']=d1['L'].reshape(-1,4); d3['L']=d3['L'].reshape(-1,4); log('loaded')
gi=lambda *n:[C.G.index(x) for x in n]
el=np.array(C.BN['fore.L']['head']); wrd=np.array(C.BN['fore.L']['tail'])-el; fl=np.linalg.norm(wrd); wrd/=fl
HI=[i for i,g in enumerate(C.G) if g[:3] in('idx','mid','rng','pnk','thb') or g[:4]=='hand']
def info(R,W):
    hx=R.copy(); hx[:,0]=np.abs(hx[:,0]); return (hx-el)@wrd/fl, W[:,gi('fore.L','fore.R')+HI].sum(1), W[:,HI].sum(1)
def sub(d,keep):
    f=d['L']; m=keep[f].all(1); f=f[m]; u=np.unique(f); mp=np.full(len(d['V']),-1); mp[u]=np.arange(len(u)); uv=d['uv'].reshape(-1,4,2)[m]
    return dict(V=d['V'][u],W=d['W'][u],L=mp[f],uv=uv.reshape(-1,2))
def masks(d,part):
    R,W=d['V'],d['W']; u,fa,ha=info(R,W); z=R[:,2]
    if part=='head': return (z>1.30)&(np.abs(R[:,0])<.17)&(fa<.01)
    cut=.30 if ent else .72
    if part in('armL','armR'): return (fa>.55)&(u>cut)&((R[:,0]>0)==(part=='armL'))
    top=.40 if ent else .20
    return (z<top)&(fa<.1)&((R[:,0]>0)==(part=='legL'))
def P(d): return C.skin(d['V'],d['W'],M)
G0=min(P(sub(d1,masks(d1,'legL')))[:,2].min(),9); log('ground',G0)
def noise(p,f,seed,o=5):
    r=np.random.default_rng(seed); s=np.zeros(len(p)); a=1;t=0
    for k in range(o):
        for _ in range(5):
            w=r.normal(size=3); w/=np.linalg.norm(w); s+=a*np.sin(p@w*f+r.uniform(0,6.28)+1.6*np.sin(p@np.roll(w,1)*f*.7)); t+=a*.5
        f*=1.9; a*=.6
    return np.clip(.5+.5*s/t*1.4,0,1)
def mix(c,t,a): return c+(np.array(t)-c)*np.clip(a,0,1)[:,None]
def cavity(V,E,n=6):
    a=np.r_[E[:,0],E[:,1]]; b=np.r_[E[:,1],E[:,0]]; c=np.bincount(a,minlength=len(V)).clip(1)[:,None]; S=V
    for _ in range(n): S=np.stack([np.bincount(a,S[b,k],len(V)) for k in range(3)],1)/c
    return S-V
def mesh(n,V,L,uv=None,W=None):
    m=bpy.data.meshes.new(n); L=np.asarray(L); nf=len(L); k=L.shape[1]; m.vertices.add(len(V)); m.vertices.foreach_set('co',np.asarray(V,float).ravel()); m.loops.add(nf*k); m.loops.foreach_set('vertex_index',L.ravel().astype(np.int32)); m.polygons.add(nf); m.polygons.foreach_set('loop_start',np.arange(0,nf*k,k,dtype=np.int32)); m.update(calc_edges=True); m.validate(); m.shade_smooth()
    if uv is not None: m.uv_layers.new(name='UVMap').data.foreach_set('uv',np.asarray(uv,np.float32).ravel())
    o=bpy.data.objects.new(n,m); link(o)
    if W is not None:
        for j,b in enumerate(GB):
            g=o.vertex_groups.new(name=b); w=W[:,j]
            for i in np.nonzero(w>.01)[0]: g.add([int(i)],float(w[i]),'REPLACE')
    return o
def col(o,c):
    a=o.data.color_attributes.new('c','FLOAT_COLOR','POINT'); a.data.foreach_set('color',np.c_[np.clip(c,0,1),np.ones(len(c))].astype(np.float32).ravel())
def act(o,*more):
    for x in bpy.context.selected_objects: x.select_set(False)
    for x in more: x.select_set(True)
    o.select_set(True); bpy.context.view_layer.objects.active=o
def nrm(o): N=np.empty(len(o.data.vertices)*3); o.data.vertices.foreach_get('normal',N); return N.reshape(-1,3)
def co(o): V=np.empty(len(o.data.vertices)*3); o.data.vertices.foreach_get('co',V); return V.reshape(-1,3)
# ---------- skin colour ----------
LIVE=(.50,.33,.25)
def paint(R,W,V,E,ent):
    u,fa,ha=info(R,W); x,y,z=R.T; ax=np.abs(x); n1,n2,n3=noise(R,38,1),noise(R,150,2),noise(R,14,3); cv=cavity(V,E); N=cv/np.linalg.norm(cv,axis=1,keepdims=True).clip(1e-9)
    if ent:
        c=np.tile(np.array((.47,.42,.35)),(len(R),1)); c=mix(c,(.30,.27,.26),(n1-.45)*1.5); c=mix(c,(.36,.20,.17),(n3-.6)*1.3)
        # veins: thin ridges of folded noise
        v=np.abs(noise(R+.004*n1[:,None],46,11,3)-.5); c=mix(c,(.13,.085,.15),np.exp(-(v/.017)**2)*(.35+.65*n3))
        head=ss(1.43,1.46,z)
        for s in(-1,1): c=mix(c,(.10,.04,.04),head*(y<-.04)*np.exp(-(np.hypot((x-s*.033)/.020,(z-1.569)/.017))**2.6)*.93)
        c=mix(c,(.07,.02,.022),head*(y<-.04)*np.exp(-(np.hypot(x/.017,(z-1.492)/.025))**3)*.95); c=mix(c,(.27,.12,.10),head*(y<-.04)*np.exp(-(np.hypot(x/.036,(z-1.497)/.046))**2)*.5)
        # dead black creeping up from the fingers and the feet
        c=mix(c,(.035,.03,.032),ss(.75,1.75,u+.5*(n1-.5))*(fa>.4)); c=mix(c,(.045,.038,.035),(1-ss(.03,.30,z+.12*(n1-.5)))*(fa<.2))
        return c*(.82+.3*n2)[:,None]
    c=np.tile(np.array(LIVE),(len(R),1)); c=mix(c,(.44,.24,.18),(n1-.5)*1.1); c=mix(c,(.53,.40,.31),(n3-.5)*1.2)
    f=(y<-.05)*ss(1.45,1.47,z)
    c=mix(c,(.46,.17,.13),f*np.exp(-(np.hypot(x/.018,(z-1.538)/.014))**2)*.5)
    for s in(-1,1):
        c=mix(c,(.20,.10,.115),f*np.exp(-(np.hypot((x-s*.033)/.022,(z-1.560)/.014))**2)*.75); c=mix(c,(.33,.16,.15),f*np.exp(-(np.hypot((x-s*.033)/.021,(z-1.575)/.011))**2)*.6)
        c=mix(c,(.32,.20,.16),f*np.exp(-(np.hypot((x-s*.055)/.02,(z-1.52)/.03))**2)*.4)
        t=(ax-.012)/.040; arc=1.592+.006*np.sin(np.clip(t,0,1)*2.6)-.004*t; hair=noise(R*np.array((1,1,.35)),900,5,2); c=mix(c,(.045,.032,.028),f*(t>0)*(t<1)*(x*s>0)*np.exp(-((z-arc)/.0042)**2)*(.35+1.1*hair))
    c=mix(c,(.36,.13,.12),f*np.exp(-(np.abs(x)/.024)**4)*np.exp(-((z-1.5045)/.0075)**2)*.62)
    st=(y<-.03)*(1-ss(1.50,1.535,z+.10*np.maximum(ax-.03,0)))*ss(1.435,1.46,z)*(ax<.075); c=mix(c,(.15,.115,.105),st*(.28+.35*noise(R,1500,8,2))*(1-.8*np.exp(-(np.hypot(x/.024,(z-1.5045)/.008))**4)))
    c=mix(c,(.06,.045,.04),hairline(R)*.9)
    c=mix(c,(.43,.17,.13),ha*ss(-.2,.6,np.sin(u*46)*.5)*.22); c=mix(c,(.12,.09,.07),(1-ss(.0,.16,z+.10*(n1-.5)))*(fa<.2)*.75)
    return c*(.88+.2*n2)[:,None]
def hairline(R):
    x,y,z=R.T; lim=np.interp(y,[-.16,-.10,-.06,-.02,.02,.06],[1.640,1.628,1.592,1.575,1.535,1.50]); return ss(0,.008,z-lim)*(np.abs(x)<.12)
# ---------- skin parts ----------
hs=C.seal(dict(V=d1['V'],W=d1['W'],L=d1['L'].reshape(-1),uv=d1['uv'])) if ent else None
def subd(d,lv):
    m=mesh('t',d['V'],d['L'],d['uv']); 
    for g in C.G: m.vertex_groups.new(name=g)
    for i,j in zip(*np.nonzero(d['W']>.004)): m.vertex_groups[int(j)].add([int(i)],float(d['W'][i,j]),'REPLACE')
    s=m.modifiers.new('s','SUBSURF'); s.levels=s.render_levels=lv; me=bpy.data.meshes.new_from_object(m.evaluated_get(bpy.context.evaluated_depsgraph_get()),preserve_all_data_layers=True,depsgraph=bpy.context.evaluated_depsgraph_get()); bpy.data.objects.remove(m)
    V=np.empty(len(me.vertices)*3); me.vertices.foreach_get('co',V); L=np.empty(len(me.loops),int); me.loops.foreach_get('vertex_index',L); W=np.zeros((len(me.vertices),len(C.G)),np.float32)
    for v in me.vertices:
        for g in v.groups: W[v.index,g.group]=g.weight
    return dict(V=V.reshape(-1,3),L=L.reshape(-1,4),W=W/W.sum(1,keepdims=True).clip(1e-6))
lows,highs={}, {}
for part in ('head','armL','armR','legL','legR'):
    if ent and part=='head':
        hs['L']=hs['L'].reshape(-1,4); lo=sub(hs,masks(hs,'head')); hi=subd(lo,2); RL,RH=lo['V'].copy(),hi['V'].copy(); lo['V']=C.hollow(RL); hi['V']=C.hollow(RH)
    elif part=='head':
        # drop the hidden eye-socket and mouth linings: their UVs fold over the lower lids
        R=d1['V']; bm_=mesh('bx',R,d1['L']); bb=BVHTree.FromObject(bm_,bpy.context.evaluated_depsgraph_get()); bpy.data.objects.remove(bm_); k=masks(d1,'head'); c_=np.where(k&(np.abs(R[:,0])<.05)&(R[:,1]>-.127)&(R[:,1]<.0)&(((R[:,2]>1.552)&(R[:,2]<1.597))|((R[:,2]>1.485)&(R[:,2]<1.525))))[0]; nb=0
        for q in c_:
            if bb.ray_cast(Vector(R[q])+Vector((0,-.0015,0)),Vector((0,-1,0)))[0] is not None: k[q]=False; nb+=1
        log('lining verts',nb); lo=sub(d1,k); hi=sub(d3,masks(d3,part)); RL,RH=lo['V'],hi['V']
    else: lo=sub(d1,masks(d1,part)); hi=sub(d3,masks(d3,part)); RL,RH=lo['V'],hi['V']
    VL,VH=P(lo),P(hi); VL[:,2]-=G0; VH[:,2]-=G0
    EH=C.edges(dict(L=hi['L'].reshape(-1))); o=mesh(part,VL,lo['L'],lo['uv'],lo['W']@CM); h=mesh(part+'_hi',VH,hi['L']); col(h,paint(RH,hi['W'],VH,EH,ent))
    if ent and part in('armL','legR'):  # the limbs the story takes
        c=paint(RH,hi['W'],VH,EH,False); a=h.data.color_attributes.new('live','FLOAT_COLOR','POINT'); a.data.foreach_set('color',np.c_[np.clip(c,0,1),np.ones(len(c))].astype(np.float32).ravel())
    act(o); m=o.modifiers.new('d','DECIMATE'); m.ratio=.62 if part=='head' else .5
    if part=='head' and not ent:  # keep the lids and lips intact, thin out the scalp, back and neck
        g=o.vertex_groups.new(name='dec'); fr=(RL[:,1]<-.05)&(RL[:,2]>1.45)&(RL[:,2]<1.62)&(np.abs(RL[:,0])<.07); g.add([int(i) for i in np.where(~fr)[0]],1,'REPLACE'); m.vertex_group='dec'
    bpy.ops.object.modifier_apply(modifier='d'); lows[part]=o; highs[part]=h; log(part,len(VL),len(VH),'tris',sum(len(p.vertices)-2 for p in o.data.polygons))
if ent:  # stolen ears are the player's own
    sm=mesh('sx',hs['V'],hs['L']); sb=BVHTree.FromObject(sm,bpy.context.evaluated_depsgraph_get()); bpy.data.objects.remove(sm)
    er=d1['V'][(np.abs(d1['V'][:,0])>.081)&(d1['V'][:,2]>1.5)&(d1['V'][:,2]<1.62)]; y0,y1,z0_,z1_=er[:,1].min()-.007,er[:,1].max()+.004,er[:,2].min()-.006,er[:,2].max()+.004; log('ear box',y0,y1,z0_,z1_)
    def earmask(R):
        k=(np.abs(R[:,0])>.066)&(R[:,2]>z0_)&(R[:,2]<z1_)&(R[:,1]>y0)&(R[:,1]<y1); o=np.zeros(len(R),bool)
        for q in np.where(k)[0]: o[q]=sb.find_nearest(Vector(R[q]))[3]>.0035
        return o
    e=sub(d1,earmask(d1['V'])); V=P(e); V[:,2]-=G0; V[:,0]+=np.sign(V[:,0])*-.004
    o=mesh('ears',V,e['L'],e['uv'],e['W']@CM); R3=d3['V']; e3=sub(d3,earmask(R3)); V3=P(e3); V3[:,2]-=G0; V3[:,0]+=np.sign(V3[:,0])*-.004; h=mesh('ears_hi',V3,e3['L']); c=np.tile(np.array((.46,.25,.19)),(len(V3),1)); c=mix(c,(.30,.05,.04),1-ss(.070,.077,np.abs(e3['V'][:,0]))); col(h,c); lows['ears']=o; highs['ears']=h
# ---------- clothes ----------
kd=KDTree(len(d1['V'])); PV=C.skin(d1['V'],d1['W'],M); [kd.insert(v,i) for i,v in enumerate(PV)]; kd.balance()
for n in('shirt','pants'):
    g=np.load('%s_%s.npz'%(kind,n)); ft=g['ft']; st=np.r_[0,np.cumsum(ft)[:-1]]; F=[g['L'][a:a+k].tolist() for a,k in zip(st,ft)]
    V=g['V'].copy(); m=bpy.data.meshes.new(n); V0=V.copy(); V0[:,2]-=G0; m.from_pydata(V0.tolist(),[],F); m.shade_smooth(); o=bpy.data.objects.new(n,m); link(o)
    near=[[q[1] for q in kd.find_n(v,6)] for v in V]; W=d1['W'][near].mean(1)@CM; RR=d1['V'][near].mean(1)
    E=np.empty(len(m.edges)*2,int); m.edges.foreach_get('vertices',E); E=E.reshape(-1,2); W=C.smooth(np.c_[W],E,np.ones(len(W)),0) if 0 else W
    a=np.r_[E[:,0],E[:,1]]; b=np.r_[E[:,1],E[:,0]]; c=np.bincount(a,minlength=len(V)).clip(1)[:,None]
    for _ in range(8): W=.5*W+.5*np.stack([np.bincount(a,W[b,k],len(V)) for k in range(W.shape[1])],1)/c; 
    for _ in range(3): RR=.5*RR+.5*np.stack([np.bincount(a,RR[b,k],len(V)) for k in range(3)],1)/c
    cnt={}
    for f in F:
        for p,q in zip(f,f[1:]+f[:1]): k=(min(p,q),max(p,q)); cnt[k]=cnt.get(k,0)+1
    rim=np.zeros(len(V)); rim[np.unique([k for k,v in cnt.items() if v==1])]=1; dist=np.where(rim>0,0,9.)
    ln=np.linalg.norm(V[E[:,0]]-V[E[:,1]],axis=1)
    for _ in range(14): np.minimum.at(dist,E[:,0],dist[E[:,1]]+ln); np.minimum.at(dist,E[:,1],dist[E[:,0]]+ln)
    for nm,arr in(('rest',RR),('di',np.c_[dist,dist,dist].clip(0,.3))): t=m.attributes.new(nm,'FLOAT_VECTOR','POINT'); t.data.foreach_set('vector',arr.astype(np.float32).ravel())
    s=o.modifiers.new('s','SUBSURF'); s.levels=s.render_levels=3; me=bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()),preserve_all_data_layers=True,depsgraph=bpy.context.evaluated_depsgraph_get()); o.modifiers.clear(); me.name=n+'_hi'; me.shade_smooth()
    h=bpy.data.objects.new(n+'_hi',me); link(h); nv=len(me.vertices); r=np.empty(nv*3,np.float32); me.attributes['rest'].data.foreach_get('vector',r); r=r.reshape(-1,3); q=np.empty(nv*3,np.float32); me.attributes['di'].data.foreach_get('vector',q); q=q.reshape(-1,3)[:,0]; X=co(h)
    n1,n2,n3=noise(X,16,21),noise(X,60,22),noise(X,6,23); front=nrm(h)[:,1]<-.1; c=np.tile(np.array((.40,.30,.105)),(nv,1)); c=mix(c,(.47,.38,.18),(n1-.4)); c=mix(c,(.25,.18,.07),(n3-.55)*1.6)
    line=lambda v,w:np.exp(-(v/w)**2)
    seam=line(q-.022,.0016)+line(q-.0015,.003)*.6
    if n=='shirt':
        tors=(np.abs(r[:,0])<.16)&(r[:,2]>.80); seam+=front*tors*(line(X[:,0]-.014,.0014)+line(X[:,0]+.014,.0014))*(q>.012)
        px,pz=.078,1.275; hx,hz=.040,.048; dx,dz=np.abs(r[:,0]-px)-hx,np.abs(r[:,2]-pz)-hz; box=np.maximum(dx,dz); seam+=front*tors*(line(box,.0018)+.8*line(r[:,2]-pz-hz+.012,.0014)*(box<0))
        iu=((r[:,0]-px)/.066*.5+.5); iv=(.5-(r[:,2]-1.262)/.036*.5); ok=front*tors*(iu>0)*(iu<1)*(iv>0)*(iv<1)>0; t=np.zeros(nv); t[ok]=T308[(iv[ok]*255).astype(int),(iu[ok]*511).astype(int)]
        c=mix(c,(.10,.085,.13),t*(.55+.4*n2)*(.8 if ent else .9))
    c=mix(c,(.14,.095,.035),seam*.8)
    if ent:
        c=c*np.array((.44,.42,.46)); c=mix(c,(.018,.017,.018),ss(.42,.72,noise(X+.06*np.c_[n2,n1,n2],15,29)*.7+n3*.3)*.85*(1-.8*np.exp(-(np.hypot((r[:,0]-.078)/.07,(r[:,2]-1.268)/.06))**2)*(n=='shirt'))); c=mix(c,(.02,.018,.018),(1-ss(.0,.13,q+.12*(n1-.5)))*.9); keep=1-.9*np.exp(-(np.hypot((r[:,0]-.078)/.07,(r[:,2]-1.268)/.06))**2)*(n=='shirt'); XW=X+.05*np.c_[n2,n1,n2]; c=mix(c,(.06,.012,.010),ss(.60,.72,noise(XW,24,31)*.7+.3*n2)*.7*keep)
    else:
        c=mix(c,(.13,.095,.06),(1-ss(.10,.42,X[:,2]+.22*(n1-.5)))*.85); c=mix(c,(.20,.05,.035),ss(.70,.84,noise(X,13,33))*.55)
    col(h,c*(.86+.24*n2)[:,None]); act(o)
    t=o.modifiers.new('d','DECIMATE'); t.ratio=.42; bpy.ops.object.modifier_apply(modifier='d')
    LV=co(o); LV[:,2]+=G0; kv=KDTree(len(V)); [kv.insert(v,i) for i,v in enumerate(V)]; kv.balance(); ni=[kv.find(v)[1] for v in LV]
    for j,bn in enumerate(GB):
        vg=o.vertex_groups.new(name=bn)
        for i,k in enumerate(ni):
            if W[k,j]>.01: vg.add([i],float(W[k,j]),'REPLACE')
    lows[n]=o; highs[n]=h; log(n,nv,'tris',sum(len(p.vertices)-2 for p in o.data.polygons))
# ---------- UVs ----------
def edit(objs,fn):
    act(objs[0],*objs); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); fn(); bpy.ops.object.mode_set(mode='OBJECT')
SK=[lows[k] for k in lows if k not in('shirt','pants')]; CL=[lows['shirt'],lows['pants']]
for o in CL:
    if not o.data.uv_layers: o.data.uv_layers.new(name='UVMap')
edit(CL,lambda:(bpy.ops.uv.smart_project(angle_limit=1.2,island_margin=.003),bpy.ops.uv.select_all(action='SELECT'),bpy.ops.uv.pack_islands(margin=.003)))
edit(SK,lambda:(bpy.ops.uv.select_all(action='SELECT'),bpy.ops.uv.average_islands_scale()))
for o in SK:
    k=1.7 if o.name=='head' else 1.0; uv=np.empty(len(o.data.loops)*2,np.float32); o.data.uv_layers[0].data.foreach_get('uv',uv); o.data.uv_layers[0].data.foreach_set('uv',uv*k)
edit(SK,lambda:(bpy.ops.uv.select_all(action='SELECT'),bpy.ops.uv.pack_islands(margin=.004))); log('uv')
# ---------- bake ----------
sc.render.engine='CYCLES'; pr=bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type='OPTIX'; pr.get_devices(); [setattr(d,'use',True) for d in pr.devices]; sc.cycles.device='GPU'; sc.cycles.samples=16
def himat(name,attr,scale,strength,dist):
    m=bpy.data.materials.new(name); m.use_nodes=True; t=m.node_tree; t.nodes.clear(); out=t.nodes.new('ShaderNodeOutputMaterial'); a=t.nodes.new('ShaderNodeVertexColor'); a.layer_name=attr; e=t.nodes.new('ShaderNodeEmission'); t.links.new(a.outputs[0],e.inputs[0]); t.links.new(e.outputs[0],out.inputs[0])
    b=t.nodes.new('ShaderNodeBsdfDiffuse'); bp=t.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=strength; bp.inputs['Distance'].default_value=dist; nz=t.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=scale; nz.inputs['Detail'].default_value=4; g=t.nodes.new('ShaderNodeNewGeometry'); t.links.new(g.outputs['Position'],nz.inputs['Vector']); t.links.new(nz.outputs[0],bp.inputs['Height']); t.links.new(bp.outputs[0],b.inputs['Normal']); return m,e,b,out
def bake(lo_list,img,kindb,mats,ext0,clear=True):
    lm=bpy.data.materials.new('bk'); lm.use_nodes=True; n=lm.node_tree.nodes.new('ShaderNodeTexImage'); n.image=img; lm.node_tree.nodes.active=n
    for i,o in enumerate(lo_list):
        h=highs[o.name]; mt,e,b,out=mats; ext=.0035 if o.name in('head','ears') else ext0; h.data.materials.clear(); h.data.materials.append(mt); mt.node_tree.links.new((e if kindb=='EMIT' else b).outputs[0],out.inputs[0]); o.data.materials.clear(); o.data.materials.append(lm)
        for x in bpy.data.objects:
            if x.type=='MESH': x.hide_render=x not in(o,h)
        act(o,h); bpy.ops.object.bake(type=kindb,use_selected_to_active=True,cage_extrusion=ext,max_ray_distance=ext*2.2,margin=8,use_clear=clear and i==0,normal_space='TANGENT')
def image(n,s,data=False,bg=(0,0,0,1)):
    im=bpy.data.images.new(n,s,s,alpha=False); im.generated_color=bg
    if data: im.colorspace_settings.name='Non-Color'
    return im
def ao(lo_list,img,skins):
    # occlusion from the whole figure, so clothes shade the neck, wrists and ankles
    lm=bpy.data.materials.new('ao'); lm.use_nodes=True; n=lm.node_tree.nodes.new('ShaderNodeTexImage'); n.image=img; lm.node_tree.nodes.active=n
    for x in bpy.data.objects:
        if x.type=='MESH': x.hide_render=x.name.endswith('_hi') or x.name=='ears'
    for i,o in enumerate(lo_list): o.hide_render=False; o.data.materials.clear(); o.data.materials.append(lm); act(o); bpy.ops.object.bake(type='AO',margin=8,use_clear=i==0); 
sc.world=bpy.data.worlds.new('w'); sc.world.light_settings.distance=.35
IM={}
for tag,ls,mt,ext,size in(('skin',SK,himat('hs','c',900 if not ent else 520,.35 if not ent else .5,.0008),.008,TEX),('cloth',CL,himat('hc','c',1100,.55,.0010),.010,TEX)):
    ci=image(tag+'_col',size); bake(ls,ci,'EMIT',mt,ext); ni=image(tag+'_nrm',size,True,(.5,.5,1,1)); bake(ls,ni,'NORMAL',mt,ext); ai=image(tag+'_ao',size,True); sc.cycles.samples=48; ao(ls,ai,None); sc.cycles.samples=16
    A=np.empty(size*size*4,np.float32); ai.pixels.foreach_get(A); A=A.reshape(-1,4)[:,:1]; K=np.empty(size*size*4,np.float32); ci.pixels.foreach_get(K); K=K.reshape(-1,4); K[:,:3]*=.30+.70*A; ci.pixels.foreach_set(K.ravel()); IM[tag]=(ci,ni,A)
    if ent and tag=='skin':
        li=image('skin_live',1024); lm=himat('hl','live',900,.3,.0008); bake([lows['armL'],lows['legR']],li,'EMIT',lm,ext); A2=A.reshape(size,size)[::2,::2].reshape(-1,1); K=np.empty(1024*1024*4,np.float32); li.pixels.foreach_get(K); K=K.reshape(-1,4); K[:,:3]*=.3+.7*A2; li.pixels.foreach_set(K.ravel()); IM['live']=(li,ni,A)
    log('baked',tag)
def gm(name,imgs,rough,two=False):
    m=bpy.data.materials.new(name); m.use_nodes=True; t=m.node_tree; p=t.nodes['Principled BSDF']; p.inputs['Roughness'].default_value=rough; p.inputs['Metallic'].default_value=0; a=t.nodes.new('ShaderNodeTexImage'); a.image=imgs[0]; t.links.new(a.outputs[0],p.inputs['Base Color']); b=t.nodes.new('ShaderNodeTexImage'); b.image=imgs[1]; n=t.nodes.new('ShaderNodeNormalMap'); t.links.new(b.outputs[0],n.inputs['Color']); t.links.new(n.outputs[0],p.inputs['Normal']); m.use_backface_culling=not two; return m
ms=gm('skin',IM['skin'],.46 if ent else .55); mc=gm('cloth',IM['cloth'],.72 if ent else .9,True)
for o in SK: o.data.materials.clear(); o.data.materials.append(ms)
for o in CL: o.data.materials.clear(); o.data.materials.append(mc)
extra=[]
if ent:
    ml=gm('live',IM['live'],.5); q=mesh('live_ref',np.array([[0,0,-5],[.001,0,-5],[0,.001,-5]]),[[0,1,2]],np.zeros((3,2))); q.data.materials.append(ml); extra.append(q)
def solid(name,c,r):
    m=bpy.data.materials.new(name); m.use_nodes=True; p=m.node_tree.nodes['Principled BSDF']; a=m.node_tree.nodes.new('ShaderNodeVertexColor'); a.layer_name='c'; m.node_tree.links.new(a.outputs[0],p.inputs['Base Color']); p.inputs['Roughness'].default_value=r; m.use_backface_culling=False; return m
HA,Ht=M['head'][2],M['head'][3]; tohead=lambda p:np.asarray(p)@HA.T+Ht-np.array([0,0,G0])
onehead=lambda n:np.eye(len(GB),dtype=np.float32)[[GB.index('Head')]*n]
if not ent:
    # hair as tapered locks grown from the scalp, then a gauze bandage wound over it
    r=np.random.default_rng(308); R=d1['V']; F=d1['L']; hm=mesh('hx',R,F); bv=BVHTree.FromObject(hm,bpy.context.evaluated_depsgraph_get()); N=nrm(hm); ids=np.where(hairline(R)>.5)[0]; VV,LL,CC=[],[],[]; n=0; crown=np.array([.012,.03,1.70])
    for k in range(3800):
        i=ids[r.integers(len(ids))]; p=R[i]+r.normal(0,.0025,3); nn=N[i]; flow=p-crown; flow-=nn*(flow@nn); flow/=np.linalg.norm(flow)+1e-6; flow+=np.array([.25,-.25*(p[1]<-.05),-.35]); flow+=r.normal(0,.35,3); flow-=nn*(flow@nn)*.9; flow/=np.linalg.norm(flow); side=np.cross(nn,flow); side/=np.linalg.norm(side); ln=r.uniform(.022,.050); w=r.uniform(.0007,.0017); lift=r.uniform(.0005,.0035) if p[2]<1.655 else r.uniform(.003,.010); sh=r.uniform(.35,1.1); q=p.copy()
        for s in range(4):
            t=s/3; loc,nq,_,_=bv.find_nearest(Vector(p+flow*ln*t+np.array([0,0,-.010*t*t]))); lf=lift if loc[2]>1.660 else min(lift,.0025); q=np.array(loc)+np.array(nq)*(lf*np.sin(min(t*2.2,1.9))+.0012); ww=w*(1-.85*t*t); VV+= [q-side*ww,q+side*ww]; CC+=[np.array((.030,.021,.017))*sh*(1+.5*t)]*2
        for s in range(3): LL.append([n+2*s,n+2*s+1,n+2*s+3,n+2*s+2])
        n+=8
    o=mesh('hair',tohead(np.array(VV)),LL,None,onehead(n)); col(o,np.array(CC)); o.data.materials.append(solid('hair',0,.5)); extra.append(o)
    VV,LL,CC=[],[],[]; n=0; SEG=72
    for wi,(tilt,z0,roll,out) in enumerate([(.10,1.624,.03,.0095),(-.02,1.632,-.10,.0107),(.22,1.620,.09,.0119),(.05,1.636,.14,.0131)]):
        rows=5; base=n
        for s in range(SEG):
            a=2*np.pi*s/SEG; dr=np.array([np.cos(a),np.sin(a),0]); c0=np.array([0,-.045,z0+tilt*np.sin(a)*.12*-1+roll*np.cos(a)*.13])
            for k in range(rows):
                v=(k/(rows-1)-.5)*.034; org=Vector(c0+[0,0,v]); h,nn,_,_=bv.ray_cast(org+Vector(dr*.3),Vector(-dr)); h=np.array(h) if h else c0+dr*.09; wob=.0007*np.sin(a*9+wi*2+k)+.0006*np.sin(a*23+wi); VV.append(h+dr*(out+wob-.0022*(abs(k-2)/2)**2)); g=.40+.12*np.sin(a*5+wi*1.7+k*.8)*.4; bl=np.exp(-((a-5.35)/.42)**2-(v/.016)**2) if wi>=1 else 0; edge=.72 if k in(0,rows-1) else 1; CC.append((np.array((g,g*.92,g*.74))*(1-bl)+np.array((.17,.018,.014))*bl)*edge)
        for s in range(SEG):
            for k in range(rows-1): A_=base+s*rows+k; B_=base+((s+1)%SEG)*rows+k; LL.append([A_,B_,B_+1,A_+1])
        n+=SEG*rows
    o=mesh('bandage',tohead(np.array(VV)),LL,None,onehead(n)); col(o,np.array(CC)); o.data.materials.append(solid('bandage',0,.95)); extra.append(o); bpy.data.objects.remove(hm)
# buttons
sh=lows['shirt']; bv=BVHTree.FromObject(sh,bpy.context.evaluated_depsgraph_get()); VV,LL,CC=[],[],[]; n=0; top=np.array(M['chest'][1])[2]-G0; bot=np.array(M['hips'][1])[2]-G0
for i in range(5):
    if ent and i in(1,4): continue
    z=top-.03-(top-bot)*.2*i; h,nn,_,_=bv.ray_cast(Vector((0,-2,z)),Vector((0,1,0)))
    if h is None: continue
    nn=np.array(nn); nn*=-1 if nn[1]>0 else 1; s=np.cross(nn,(0,0,1)); s/=np.linalg.norm(s); t=np.cross(s,nn); c=np.array(h); ring=[]
    for rad,ht in((.0066,.0),(.0066,.0022),(.0052,.0030),(.0045,.0022)):
        for k in range(10): a=k*.6283; VV.append(c+nn*(ht+.0006)+rad*(np.cos(a)*s+np.sin(a)*t)); CC.append((.34,.31,.25) if not ent else (.09,.085,.08))
    for q in range(3):
        for k in range(10): LL.append([n+q*10+k,n+q*10+(k+1)%10,n+(q+1)*10+(k+1)%10,n+(q+1)*10+k])
    for k in range(0,8,2): LL.append([n+30,n+30+k+1 if k else n+31,n+30+k+2 if k else n+32,n+30+(k+3)%10 if k else n+33]) if k in(0,3,6) else None
    n+=40
o=mesh('buttons',np.array(VV),LL,None,np.eye(len(GB),dtype=np.float32)[[0]*n]); col(o,np.array(CC)); o.data.materials.append(solid('button',0,.4)); extra.append(o)
for x in list(bpy.data.objects):
    if x.name.endswith('_hi') or x.type!='MESH': bpy.data.objects.remove(x)
# ---------- skeleton and export ----------
ad=bpy.data.armatures.new('rig'); arm=bpy.data.objects.new('rig',ad); link(arm); act(arm); bpy.ops.object.mode_set(mode='EDIT'); J={}
for b,s in JM.items():
    p=np.array(M[s][1])-np.array([0,0,G0]); J[b]=[float(p[0]),float(p[2]),float(-p[1])]; e=ad.edit_bones.new(b); e.head=p; e.tail=p+np.array([0,0,.08]); e.roll=0
for b,q in PAR.items(): ad.edit_bones[b].parent=ad.edit_bones[q]
bpy.ops.object.mode_set(mode='OBJECT')
allm=[o for o in bpy.data.objects if o.type=='MESH']
for o in allm:
    if 'dec' in o.vertex_groups: o.vertex_groups.remove(o.vertex_groups['dec'])
marks=[]
for nm,q in(('eyeL',(.0329,-.1218,1.5737)),('eyeR',(-.0329,-.1218,1.5737))):
    e=bpy.data.objects.new(nm,None); e.empty_display_size=.01; e.location=tohead([q])[0]; link(e); marks.append(e)
for o in allm:
    o.hide_render=False; o.parent=arm
    if o.name=='live_ref':
        g=o.vertex_groups.new(name='Body'); g.add([0,1,2],1,'REPLACE')
    m=o.modifiers.new('a','ARMATURE'); m.object=arm
ey=[tohead([[s*.0329,-.1218,1.5737]])[0] for s in(1,-1)]; J['_eyes']=[[float(p[0]),float(p[2]),float(-p[1])] for p in ey]
top=max(co(o)[:,2].max() for o in SK); J['_height']=float(top); J['_mouth']=[float(v) for v in (lambda p:(p[0],p[2],-p[1]))(tohead([[0,-.13,1.495]])[0])]
json.dump(J,open(kind+'_joints.json','w')); log('height',top)
[im.pack() for im in bpy.data.images if im.has_data]; bpy.ops.wm.save_as_mainfile(filepath=os.getcwd()+'/'+kind+'.blend')
act(arm,*allm,*marks); bpy.ops.export_scene.gltf(filepath=os.getcwd()+'/'+kind+'.glb',export_format='GLB',use_selection=True,export_image_format='WEBP',export_image_quality=82,export_skins=True,export_animations=False,export_yup=True,export_vertex_color='MATERIAL',export_apply=False)
log('exported',os.path.getsize(kind+'.glb')//1024,'KB')
lib_r.scene((640,900)); w=os.getcwd()+'/f_%s_'%kind; h=top
for l in bpy.data.objects:
    if l.type=='LIGHT': l.location.z+=h-1.7
f=np.array(ey).mean(0); lib_r.shot(w+'0.png',(0,0,h/2),(0,-3.7,h/2+.2),50); lib_r.shot(w+'1.png',(0,0,h/2),(2.3,-2.8,h/2+.2),50); lib_r.shot(w+'2.png',f+[0,.05,-.03],f+[.18,-.75,.02],70); hp=np.array(M['mid1.L'][1])-[0,0,G0]; lib_r.shot(w+'3.png',hp,hp+[.55,-.55,.15],60)
log('done')
