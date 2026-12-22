# Website and catalog pictures of the wall panels, made from the v3 cut drawings (dxf/<code>_<name>.dxf from Drive:
# HV wall textures / Full panels), with the real cutter shapes and depths. Writes out/HV-xxx.jpg at 960 px.
# python3 render_panels.py [codes]
import ezdxf,numpy as np,cv2,sys,glob,os,math
from ezdxf import path as P
from scipy.ndimage import distance_transform_edt as edt
OUT=960; SS=3; N=OUT*SS
MAT={'white':(205,202,196),'sage':(127,141,123),'clay':(172,128,102),'black':(52,54,57),'walnut':(94,66,48),'oak':(176,145,104),'birch':(202,181,143)}
M={'W01':'white','W02':'oak','W03':'white','W04':'clay','W05':'white','F01':'white','F02':'walnut','F03':'white','F04':'sage','F05':'white','C01':'white','C02':'sage','C03':'clay','C04':'white','C05':'black',
'T01':'walnut','T02':'oak','T03':'white','T04':'black','G01':'white','G02':'sage','G03':'oak','G04':'walnut','G05':'birch','G06':'clay','G07':'white','G08':'oak','G09':'oak','P02':'white'}
RAMP={'T01':.5,'T02':.45,'T03':.45,'G06':.3}
# window: lower-left corner on the sheet and its size, inches
WIN={'W03':(16.963,39.947,24),'F03':(0.2,47.7,47.5),'G07':(0.2,0.2,47.5),'C04':(0.2,0.2,47.5)}
def grain(kind,seed):
    r=np.random.default_rng(seed); h=N//4
    def nz(sx,sy):
        a=cv2.GaussianBlur(r.standard_normal((h,h)).astype(np.float32),(0,0),sigmaX=sx,sigmaY=sy); return (a-a.mean())/a.std()
    f=nz(22,170); lines=np.sin(np.arange(h)[None,:]/7+f*5.0)*.5
    g=.035*lines+.045*nz(1.0,60)+.05*nz(30,200)
    return cv2.resize(1+g*(1.5 if kind=='walnut' else .8 if kind=='birch' else 1.1),(N,N),interpolation=cv2.INTER_CUBIC)
def cut(tool,r,d):
    if tool[0]=='V': return d-r/math.tan(math.radians(int(tool[1:])/2))
    if tool.startswith('BEAD'):
        w=.371; R=(w*w+.188**2)/(2*.188); return np.where(r<=w,R-np.sqrt(np.maximum(R*R-r*r,0)),0)
    R=float(tool[2:])/25.4/2
    if tool.startswith('BN'): return np.where(r<R,d-R+np.sqrt(np.maximum(R*R-r*r,0)),0)
    return np.where(r<=R,d,0)
def render(f):
    c=os.path.basename(f)[:3]; x0,y0,W=WIN.get(c,(12,36,24)); S=N/W; D=np.zeros((N,N),np.float32); L={}
    for e in ezdxf.readfile(f).modelspace():
        k=e.dxf.layer
        if k.startswith(('SHEET','PROFILE_OUT')): continue
        L.setdefault(k,[]).append(np.array([[e.dxf.center.x,e.dxf.center.y]]) if e.dxftype()=='CIRCLE' else np.array([(v.x,v.y) for v in P.make_path(e).flattening(.004)]))
    px=lambda p:np.c_[(p[:,0]-x0)*S,(W-(p[:,1]-y0))*S]
    for k,ps in L.items():
        q=k.split('_'); d=float(q[-1]); tool=q[-2]
        ps=[p for p in ps if p[:,0].max()>x0-1 and p[:,0].min()<x0+W+1 and p[:,1].max()>y0-1 and p[:,1].min()<y0+W+1]
        if q[0]=='POCKET':
            m=np.zeros((N,N),np.uint8); cv2.fillPoly(m,[np.round(px(p)*16).astype(np.int32) for p in ps],1,shift=4); D=np.maximum(D,m*d); continue
        dm=np.zeros((N,N),np.float32); vary=c in RAMP or q[0]=='FADE'
        for p in ps:
            if len(p)==1:
                a,b=np.round(px(p)[0]).astype(int)
                if 0<=a<N and 0<=b<N: dm[b,a]=d
                continue
            if vary:
                s=np.r_[0,np.cumsum(np.hypot(*np.diff(p,axis=0).T))]; T=s[-1]; t=np.linspace(0,T,max(3,int(T*S/2)))
                pt=px(np.c_[np.interp(t,s,p[:,0]),np.interp(t,s,p[:,1])]); R=RAMP.get(c,0)*T
                if q[0]=='FADE': fr=t/T if p[0,1]>p[-1,1] else 1-t/T
                else: fr=np.minimum(1,np.minimum(t,T-t)/R)
                fr=np.maximum(fr*d,1e-4); i=np.round(pt).astype(int); ok=(i>=0).all(1)&(i<N).all(1); i=i[ok]; v=fr[ok]
                for a in (0,1): dm[np.minimum(i[:,1]+a,N-1),i[:,0]]=np.maximum(dm[np.minimum(i[:,1]+a,N-1),i[:,0]],v)
            else: cv2.polylines(dm,[np.round(px(p)).astype(np.int32)],False,d,1)
        if vary:
            r,ix=edt(dm==0,return_indices=True); dd=dm[ix[0],ix[1]]
        else: r=cv2.distanceTransform((dm==0).astype(np.uint8),cv2.DIST_L2,cv2.DIST_MASK_PRECISE); dd=d
        D=np.maximum(D,cut(tool,r/S,dd))
    Z=-cv2.GaussianBlur(np.maximum(D,0).astype(np.float32),(0,0),1.6); gy,gx=np.gradient(Z*S)
    n=1/np.sqrt(1+gx**2+gy**2); l=np.array([-.45,-.6,.66]); l/=np.linalg.norm(l)
    s=np.clip((-gx*l[0]-gy*l[1]+l[2])*n,0,1); ao=np.clip(1+1.0*np.minimum(Z-cv2.GaussianBlur(Z,(0,0),.5*S),0),.5,1)
    m=M[c]; sh=(.30+.98*s)*ao
    if m in('walnut','oak','birch'): sh=sh*grain(m,hash(c)%99 if 0 else sum(map(ord,c)))
    if m=='black': sh=sh+.35*np.clip(s-.75,0,1)*4*.25
    im=np.clip(sh[...,None]*np.array(MAT[m][::-1],float),0,255).astype(np.uint8)
    os.makedirs('out',exist_ok=True); cv2.imwrite(f'out/HV-{c}.jpg',cv2.resize(im,(OUT,OUT),interpolation=cv2.INTER_AREA),[cv2.IMWRITE_JPEG_QUALITY,88])
if __name__=='__main__':
    for f in sorted(glob.glob('dxf/*.dxf')):
        if len(sys.argv)<2 or os.path.basename(f)[:3] in sys.argv[1:]: render(f)
