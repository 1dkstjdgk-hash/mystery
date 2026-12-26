"""Paint, bake and export the empty gown simulated by gown_cloth.py. Still scenery: no skeleton."""
import bpy,sys,os,time,numpy as np; sys.path.insert(0,os.getcwd()); import chars as C, lib_r
from mathutils.bvhtree import BVHTree
from mathutils import Vector
T0=time.time(); ss=C.ss; TEX=1024; T307=np.load('t307.npy'); bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; link=sc.collection.objects.link
def noise(p,f,seed,o=5):
    r=np.random.default_rng(seed); s=np.zeros(len(p)); a=1;t=0
    for k in range(o):
        for _ in range(5):
            w=r.normal(size=3); w/=np.linalg.norm(w); s+=a*np.sin(p@w*f+r.uniform(0,6.28)+1.6*np.sin(p@np.roll(w,1)*f*.7)); t+=a*.5
        f*=1.9; a*=.6
    return np.clip(.5+.5*s/t*1.4,0,1)
def mix(c,t,a): return c+(np.array(t)-c)*np.clip(a,0,1)[:,None]
def act(o,*more):
    for x in bpy.context.selected_objects: x.select_set(False)
    for x in more: x.select_set(True)
    o.select_set(True); bpy.context.view_layer.objects.active=o
def vec(o,k): a=np.empty(len(o.data.vertices)*3); o.data.vertices.foreach_get(k,a); return a.reshape(-1,3)
def col(o,c): a=o.data.color_attributes.new('c','FLOAT_COLOR','POINT'); a.data.foreach_set('color',np.c_[np.clip(c,0,1),np.ones(len(c))].astype(np.float32).ravel())
lows,highs=[],{}
for n in('shirt','pants'):
    g=np.load('gown_%s.npz'%n); ft=g['ft']; st=np.r_[0,np.cumsum(ft)[:-1]]; F=[g['L'][a:a+k].tolist() for a,k in zip(st,ft)]; V=g['V']; RR=g['rest'].copy()
    m=bpy.data.meshes.new(n); m.from_pydata(V.tolist(),[],F); m.shade_smooth(); o=bpy.data.objects.new(n,m); link(o)
    E=np.empty(len(m.edges)*2,int); m.edges.foreach_get('vertices',E); E=E.reshape(-1,2); a=np.r_[E[:,0],E[:,1]]; b=np.r_[E[:,1],E[:,0]]; cn=np.bincount(a,minlength=len(V)).clip(1)[:,None]
    for _ in range(4): RR=.5*RR+.5*np.stack([np.bincount(a,RR[b,k],len(V)) for k in range(3)],1)/cn
    cnt={}
    for f in F:
        for p,q in zip(f,f[1:]+f[:1]): k=(min(p,q),max(p,q)); cnt[k]=cnt.get(k,0)+1
    dist=np.full(len(V),9.); dist[np.unique([k for k,v in cnt.items() if v==1])]=0; ln=np.linalg.norm(V[E[:,0]]-V[E[:,1]],axis=1)
    for _ in range(14): np.minimum.at(dist,E[:,0],dist[E[:,1]]+ln); np.minimum.at(dist,E[:,1],dist[E[:,0]]+ln)
    for nm,arr in(('rest',RR),('di',np.c_[dist,dist,dist].clip(0,.3))): t=m.attributes.new(nm,'FLOAT_VECTOR','POINT'); t.data.foreach_set('vector',arr.astype(np.float32).ravel())
    s=o.modifiers.new('s','SUBSURF'); s.levels=s.render_levels=3; dg=bpy.context.evaluated_depsgraph_get(); me=bpy.data.meshes.new_from_object(o.evaluated_get(dg),preserve_all_data_layers=True,depsgraph=dg); o.modifiers.clear(); me.shade_smooth()
    h=bpy.data.objects.new(n+'_hi',me); link(h); nv=len(me.vertices); r=np.empty(nv*3,np.float32); me.attributes['rest'].data.foreach_get('vector',r); r=r.reshape(-1,3); q=np.empty(nv*3,np.float32); me.attributes['di'].data.foreach_get('vector',q); q=q.reshape(-1,3)[:,0]; X=vec(h,'co')
    n1,n2,n3=noise(X,16,21),noise(X,60,22),noise(X,6,23); c=np.tile(np.array((.40,.30,.105)),(nv,1)); c=mix(c,(.47,.38,.18),n1-.4); c=mix(c,(.25,.18,.07),(n3-.55)*1.6); line=lambda v,w:np.exp(-(v/w)**2); seam=line(q-.022,.0016)+line(q-.0015,.003)*.6
    if n=='shirt':
        front=(r[:,1]<-.03)&(np.abs(r[:,0])<.17)&(r[:,2]>.8); seam+=front*(line(r[:,0]-.014,.0014)+line(r[:,0]+.014,.0014))*(q>.012)
        px,pz=.080,1.306; box=np.maximum(np.abs(r[:,0]+.085)-.040,np.abs(r[:,2]-1.250)-.045); seam+=front*line(box,.0018)
        iu=(r[:,0]-px)/.084*.5+.5; iv=.5-(r[:,2]-pz)/.044*.5; ok=front&(iu>0)&(iu<1)&(iv>0)&(iv<1); t=np.zeros(nv); t[ok]=T307[(iv[ok]*255).astype(int),(iu[ok]*511).astype(int)]
    else: t=np.zeros(nv)
    c=mix(c,(.14,.095,.035),seam*.8)
    # drain water has crept up from the floor and dried in tide lines
    z=X[:,2]+.13*(n1-.5)+.03*(n2-.5); c=mix(c,(.085,.080,.050),(1-ss(.10,.34,z))*.86); c=mix(c,(.05,.045,.03),line(z-.33,.010)*.6); c=mix(c,(.05,.048,.034),ss(.58,.74,noise(X,20,35))*.7); c=mix(c,(.13,.03,.022),ss(.62,.78,noise(X,12,33)*.8+.2*n2)*.6)
    c=mix(c,(.022,.02,.035),t*(.75+.25*n2)*.97); col(h,c*(.84+.28*n2)[:,None])
    act(o); d=o.modifiers.new('d','DECIMATE'); d.ratio=.5; bpy.ops.object.modifier_apply(modifier='d'); o.data.uv_layers.new(name='UVMap'); lows.append(o); highs[n]=h; print('>>',n,'tris',sum(len(p.vertices)-2 for p in o.data.polygons))
act(lows[0],*lows); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=1.2,island_margin=.003); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.pack_islands(margin=.003); bpy.ops.object.mode_set(mode='OBJECT')
sc.render.engine='CYCLES'; pr=bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type='OPTIX'; pr.get_devices(); [setattr(d,'use',True) for d in pr.devices]; sc.cycles.device='GPU'; sc.cycles.samples=32
hm=bpy.data.materials.new('hi'); hm.use_nodes=True; t=hm.node_tree; t.nodes.clear(); out=t.nodes.new('ShaderNodeOutputMaterial'); a=t.nodes.new('ShaderNodeVertexColor'); a.layer_name='c'; e=t.nodes.new('ShaderNodeEmission'); t.links.new(a.outputs[0],e.inputs[0])
df=t.nodes.new('ShaderNodeBsdfDiffuse'); bp=t.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.55; bp.inputs['Distance'].default_value=.001; nz=t.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=1100; ge=t.nodes.new('ShaderNodeNewGeometry'); t.links.new(ge.outputs['Position'],nz.inputs['Vector']); t.links.new(nz.outputs[0],bp.inputs['Height']); t.links.new(bp.outputs[0],df.inputs['Normal'])
bk=bpy.data.materials.new('bk'); bk.use_nodes=True; ti=bk.node_tree.nodes.new('ShaderNodeTexImage'); bk.node_tree.nodes.active=ti
def image(n,data,bg):
    im=bpy.data.images.new(n,TEX,TEX,alpha=False); im.generated_color=bg
    if data: im.colorspace_settings.name='Non-Color'
    return im
bpy.ops.mesh.primitive_plane_add(size=6); gp=bpy.context.object; bpy.ops.mesh.primitive_plane_add(size=6,location=(0,.02,0),rotation=(np.pi/2,0,0)); wp=bpy.context.object
def bake(kind,im):
    ti.image=im
    for i,o in enumerate(lows):
        h=highs[o.name]; h.data.materials.clear(); h.data.materials.append(hm); o.data.materials.clear(); o.data.materials.append(bk)
        for x in bpy.data.objects: x.hide_render=(x not in(o,h)) if kind!='AO' else x.name.endswith('_hi')
        if kind=='AO': act(o); bpy.ops.object.bake(type='AO',margin=8,use_clear=i==0)
        else: t.links.new((e if kind=='EMIT' else df).outputs[0],out.inputs[0]); act(o,h); bpy.ops.object.bake(type=kind,use_selected_to_active=True,cage_extrusion=.008,max_ray_distance=.018,margin=8,use_clear=i==0,normal_space='TANGENT')
sc.world=bpy.data.worlds.new('w'); sc.world.light_settings.distance=.35
ci,ni,ai=image('gown_col',False,(0,0,0,1)),image('gown_nrm',True,(.5,.5,1,1)),image('gown_ao',True,(1,1,1,1)); bake('EMIT',ci); bake('NORMAL',ni); bake('AO',ai)
A=np.empty(TEX*TEX*4,np.float32); ai.pixels.foreach_get(A); K=np.empty(TEX*TEX*4,np.float32); ci.pixels.foreach_get(K); K=K.reshape(-1,4); K[:,:3]*=.28+.72*A.reshape(-1,4)[:,:1]; ci.pixels.foreach_set(K.ravel())
gm=bpy.data.materials.new('cloth'); gm.use_nodes=True; nt=gm.node_tree; p=nt.nodes['Principled BSDF']; p.inputs['Roughness'].default_value=.78; p.inputs['Metallic'].default_value=0; x=nt.nodes.new('ShaderNodeTexImage'); x.image=ci; nt.links.new(x.outputs[0],p.inputs['Base Color']); y=nt.nodes.new('ShaderNodeTexImage'); y.image=ni; nm=nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(y.outputs[0],nm.inputs['Color']); nt.links.new(nm.outputs[0],p.inputs['Normal']); gm.use_backface_culling=True
def flat(n,c,two): m=bpy.data.materials.new(n); m.use_nodes=True; q=m.node_tree.nodes['Principled BSDF']; q.inputs['Base Color'].default_value=(*c,1); q.inputs['Roughness'].default_value=1; m.use_backface_culling=not two; return m
inside=flat('inside',(.030,.022,.012),False); paper=flat('paper',(.52,.48,.38),True)
for o in lows:
    o.data.materials.clear(); o.data.materials.append(gm)
    # the lining is its own dark shell: nobody is in there
    q=o.copy(); q.data=o.data.copy(); q.name=o.name+'_in'; link(q); V=vec(o,'co')-vec(o,'normal')*.0012; q.data.vertices.foreach_set('co',V.ravel()); q.data.flip_normals(); q.data.materials.clear(); q.data.materials.append(inside); act(q); d=q.modifiers.new('d','DECIMATE'); d.ratio=.5; bpy.ops.object.modifier_apply(modifier='d'); q.data.uv_layers.remove(q.data.uv_layers[0])
# crumpled note sticking out of the chest pocket
g=np.load('gown_shirt.npz'); R,V=g['rest'],g['V']; top=np.argsort(np.linalg.norm(R-np.array([-.085,R[(np.abs(R[:,0]+.085)<.02)&(np.abs(R[:,2]-1.295)<.02)][:,1].min(),1.295]),axis=1))[:12]; at=V[top].mean(0); up=V[np.argsort(np.linalg.norm(R-R[top].mean(0)-[0,0,.05],axis=1))[:12]].mean(0)-at; up/=np.linalg.norm(up)
bv=BVHTree.FromObject(bpy.data.objects['shirt'],bpy.context.evaluated_depsgraph_get()); nn=np.array(bv.find_nearest(Vector(at))[1]); sd=np.cross(up,nn); sd/=np.linalg.norm(sd); rr=np.random.default_rng(7); PV,PF=[],[]; NX,NY=7,6
for j in range(NY):
    for i in range(NX): u,v=i/(NX-1)-.5,j/(NY-1); PV.append(at+sd*(u*.040+.006*v)+up*(v*.030-.008)+nn*(.005+.007*v*v+rr.normal(0,.0016)+.003*np.sin(u*9)))
for j in range(NY-1):
    for i in range(NX-1): k=j*NX+i; PF.append([k,k+1,k+NX+1,k+NX])
m=bpy.data.meshes.new('note'); m.from_pydata([list(v) for v in PV],[],PF); o=bpy.data.objects.new('note',m); link(o); m.materials.append(paper)
for x in list(bpy.data.objects):
    if x.name.endswith('_hi') or x in(gp,wp): bpy.data.objects.remove(x)
allm=[o for o in bpy.data.objects if o.type=='MESH']
for o in allm: o.hide_render=False
[im.pack() for im in bpy.data.images if im.has_data]; act(allm[0],*allm); bpy.ops.export_scene.gltf(filepath=os.getcwd()+'/gown.glb',export_format='GLB',use_selection=True,export_image_format='WEBP',export_image_quality=82,export_animations=False,export_yup=True,export_vertex_color='NONE')
print('>> exported',os.path.getsize('gown.glb')//1024,'KB',round(time.time()-T0,1)); lib_r.scene((900,800)); w=os.getcwd()+'/gn_'
for l in bpy.data.objects:
    if l.type=='LIGHT': l.location.z-=.6
for i,(c,p) in enumerate([((0,-.3,.28),(.1,-1.5,1.3)),((0,-.3,.28),(1.2,-.9,.6)),((.03,-.1,.45),(.12,-.65,.95))]): lib_r.shot(w+'%d.png'%i,c,p,45)
