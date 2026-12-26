import numpy as np, json
B=json.load(open('bones.json')); G=B['groups']; BN=B['bones']
def load(l): d=dict(np.load('lv%d.npz'%l)); d['W']=d['W'].astype(np.float32); return d
def rot(ax,deg):
    a=np.array(ax,float); a/=np.linalg.norm(a); t=np.radians(deg); K=np.array([[0,-a[2],a[1]],[a[2],0,-a[0]],[-a[1],a[0],0]])
    return np.eye(3)+np.sin(t)*K+(1-np.cos(t))*K@K
X,Y,Z=(1,0,0),(0,1,0),(0,0,1)
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def palm(s):
    h=lambda n:np.array(BN[n+'.'+s]['head']); k=h('pnk1')-h('idx1'); d=np.array(BN['hand.'+s]['tail'])-h('hand'); d/=np.linalg.norm(d)
    n=np.cross(d,k); n/=np.linalg.norm(n)
    if (n[0]<0)!=(s=='L'): n=-n
    return d,n,np.cross(d,n)
def solve(pose):
    """pose[bone]=(3x3 rotation in rest axes, length scale, girth scale). Returns rest->posed 3x4 per bone."""
    M={}
    for b,i in BN.items():
        h=np.array(i['head']); d=np.array(i['tail'])-h; d/=np.linalg.norm(d)
        Q,l,g=pose.get(b,(np.eye(3),1,1)); p=i['parent']
        if p: Rp,_,Ap,tp=M[p]; ph=Ap@h+tp
        else: Rp=np.eye(3); ph=h+np.array(pose.get('_off',(0,0,0)))
        R=Rp@Q; A=R@(g*np.eye(3)+(l-g)*np.outer(d,d)); M[b]=(R,ph,A,ph-A@h)
    return M
def skin(V,W,M):
    out=np.zeros_like(V)
    for j,b in enumerate(G):
        w=W[:,j]; m=w>1e-4
        if m.any(): _,_,A,t=M[b]; out[m]+=w[m,None]*(V[m]@A.T+t)
    return out
def sym(p):
    r={}
    for k,v in p.items():
        r[k]=v
        if k.endswith('.L'):
            Q,l,g=v; F=np.diag([-1,1,1.]); r[k[:-1]+'R']=(F@Q@F,l,g)
    return r
def curl(s,ang,l=1,g=1,spread=0):
    d,n,a=palm(s); p={}
    for f,(x,y,z) in ((k,v) for k,v in ang.items() if k[0]!='_'):
        for i,v in enumerate((x,y,z)): p['%s%d.%s'%(f,i+1,s)]=(rot(a,v),l,g)
    return p
I=np.eye(3)
def player_pose():
    p={'hips':(I,1.02,.93),'spine':(rot(X,3),1.03,.9),'chest':(rot(X,4),1.0,.88),'neck':(rot(X,5),1.03,.88),'head':(rot(X,-9),1.0,1.0),
       'clav.L':(I,1,.95),'arm.L':(rot(Y,12),1.02,.8),'fore.L':(rot(X,-2)@rot(Y,6),1.04,.84),'hand.L':(rot(Y,3),1.12,1.08),
       'leg.L':(rot(Y,4.5),1.03,.86),'shin.L':(rot(Y,1.5),1.03,.86),'foot.L':(rot(Z,-6),1,1),'toe.L':(I,1,1)}
    p.update(curl('L',{'idx':(8,14,8),'mid':(12,18,10),'rng':(14,20,12),'pnk':(16,22,12),'thb':(0,6,6)},1.12,1.08)); return sym(p)
def entity_pose():
    p={'hips':(rot(X,-4),1.05,.74),'spine':(rot(X,14),1.5,.62),'chest':(rot(X,14),1.12,.76),'neck':(rot(X,16),1.75,.7),'head':(rot(X,-38),1.1,.94),
       'clav.L':(rot(Y,4),1.12,.72),'arm.L':(rot(X,-22)@rot(Y,14),1.32,.56),'fore.L':(rot(X,-14)@rot(Y,6),1.62,.6),'hand.L':(rot(Y,4),1.5,.98),
       'leg.L':(rot(X,4)@rot(Y,5),1.27,.58),'shin.L':(rot(X,-2)@rot(Y,1),1.28,.56),'foot.L':(rot(X,2),1.18,.82),'toe.L':(I,1.25,.85)}
    p.update(curl('L',{'idx':(4,10,14),'mid':(8,16,18),'rng':(10,20,22),'pnk':(6,24,20),'thb':(-6,8,14)},1.75,.86)); return sym(p)
def smooth(V,E,mask,n,lam=.6):
    """Diffuse masked vertices; the rest stays put as the boundary."""
    ids=np.where(mask>0)[0]; inc=np.zeros(len(V),bool); inc[ids]=1; e=E[inc[E[:,0]]|inc[E[:,1]]]; used=np.unique(e); mp=np.full(len(V),-1); mp[used]=np.arange(len(used)); e=mp[e]; P=V[used].copy(); m=mask[used][:,None]
    a=np.concatenate([e[:,0],e[:,1]]); b=np.concatenate([e[:,1],e[:,0]]); c=np.bincount(a,minlength=len(used)).clip(1)[:,None]
    for _ in range(n):
        A=np.stack([np.bincount(a,P[b,k],len(used)) for k in range(3)],1)/c; P+=lam*m*(A-P)
    o=V.copy(); o[used]=P; return o
def edges(d):
    L=d['L'].reshape(-1,4); e=np.concatenate([L[:,[0,1]],L[:,[1,2]],L[:,[2,3]],L[:,[3,0]]]); e.sort(1); return np.unique(e,axis=0)
def capped(d):
    """Close the eyelid and lip openings with rings of new skin (quads only)."""
    L=d['L'].reshape(-1,4); uv=d['uv'].reshape(-1,4,2); V=[d['V']]; W=[d['W']]; F=[L]; U=[uv]; n=len(d['V'])
    e={}
    for f in L:
        for k in range(4):
            a,b=int(f[k]),int(f[(k+1)%4]); e[(a,b)]=1
    nxt={b:a for a,b in e if (b,a) not in e}; loops=[]
    while nxt:
        a=next(iter(nxt)); lp=[a]; b=nxt.pop(a)
        while b!=a: lp.append(b); b=nxt.pop(b)
        loops.append(lp)
    vuv={}; 
    for f,u in zip(L,uv):
        for k in range(4): vuv[int(f[k])]=u[k]
    info=[]
    for lp in loops:
        P=d['V'][lp]; c=P.mean(0); info.append((len(lp),c.round(3).tolist())); w=d['W'][lp]; lu=np.array([vuv[i] for i in lp]); prev=np.array(lp); N=len(lp); K=8; pu=lu
        for k in range(1,K):
            t=k/K; V.append(P+(c-P)*t); W.append(w+(w.mean(0)-w)*t); cur=np.arange(n,n+N); n+=N; cu=lu+(lu.mean(0)-lu)*t*.3
            q=np.roll(np.arange(N),-1); F.append(np.stack([prev,prev[q],cur[q],cur],1)); U.append(np.stack([pu,pu[q],cu[q],cu],1)); prev=cur; pu=cu
        V.append(c[None]); W.append(w.mean(0)[None]); m=lu.mean(0)
        for k in range(0,N,2):
            a,b,g=k,(k+1)%N,(k+2)%N; F.append(np.array([[prev[a],prev[b],prev[g],n]])); U.append(np.array([[pu[a],pu[b],pu[g],m]]))
        n+=1
    print('openings',info)
    F=np.concatenate(F); return dict(V=np.concatenate(V),W=np.concatenate(W),L=F.reshape(-1),uv=np.concatenate(U).reshape(-1,2))
def seal(d):
    d=capped(d); V=d['V']; E=edges(d); x,y,z=V.T
    front=ss(-.07,-.105,y)*ss(1.462,1.485,z)*(1-ss(1.60,1.645,z))
    bags=(np.abs(x)<.052)&(y>-.115)&(y<.012)&(z>1.47)&(z<1.605)  # eye sockets and mouth cavity behind the openings
    front=np.maximum(front,bags)
    ear=ss(.058,.068,np.abs(x))*ss(1.495,1.515,z)*(1-ss(1.61,1.63,z))*ss(-.1,-.08,y)*(1-ss(.015,.035,y))
    V=smooth(V,E,ear,1600,.95); V=smooth(V,E,bags.astype(float),3000,.97); d["V"]=smooth(V,E,front,320,.7); return d
def hollow(S,socket=1,mouth=1):
    """Sockets and an open jaw pressing against the sealed skin."""
    x,y,z=S.T; D=np.zeros_like(S); fy=ss(-.045,-.085,y)
    for s in (-1,1):
        r=np.hypot((x-s*.033)/.023,(z-1.57)/.019); D[:,1]+=socket*fy*.017*np.exp(-r**2.4)
        r=np.hypot((x-s*.033)/.034,(z-1.598)/.008); D[:,1]-=socket*fy*.004*np.exp(-r**2)
        r=np.hypot((x-s*.054)/.018,(z-1.51)/.032); D[:,1]+=fy*.010*np.exp(-r**2); D[:,0]-=s*fy*.008*np.exp(-r**2)
    r=np.hypot(x/.019,(z-1.492)/.027); D[:,1]+=mouth*fy*.024*np.exp(-r**2.6)
    r=np.hypot(x/.009,(z-1.55)/.02); D[:,1]-=fy*.004*np.exp(-r**2)
    D[:,2]-=.03*(1-ss(1.45,1.515,z))*ss(-.02,-.09,y)*ss(1.42,1.45,z)
    for cx,cz,rr,n,amp in ((0,1.492,.030,19,.0016),(-.033,1.57,.025,13,.0009),(.033,1.57,.025,13,.0009)):
        a=np.arctan2(z-cz,x-cx); q=np.hypot(x-cx,z-cz); D[:,1]+=fy*amp*np.abs(np.sin(a*n/2+1.7*np.sin(a*3)+25*q))*np.exp(-((q-rr)/.014)**2)
    return S+D
