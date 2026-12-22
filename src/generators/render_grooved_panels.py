# Renders the grooved versions of W01, W03, W04, W05 for the site from the v3 cut drawings (true 20 mm ball nose, true depths).
# Run beside a dxf/ folder holding the v3 panel drawings (Drive: HV wall textures / Full panels), named W01_Hudson.dxf and so on.
import ezdxf,numpy as np,cv2,sys
from ezdxf import path as P
from scipy.ndimage import distance_transform_edt as edt
S=100; N=2400            # px per inch, 24" x 24" window
R=20/25.4/2
WIN={'W01_Hudson':(12,36),'W03_Ripple':None,'W04_Dune':(12,36),'W05_Tide':(12,36)}
COL={'W04_Dune':(172,128,102)}
for n,o in WIN.items():
    ls=[]
    for e in ezdxf.readfile(f'dxf/{n}.dxf').modelspace():
        k=e.dxf.layer
        if k.startswith('FLUTE'): ls.append((float(k.split('_')[-1]),np.array([(v.x,v.y) for v in P.make_path(e).flattening(0.005)])))
    if o is None:
        c=min((l for l in ls),key=lambda l:np.ptp(l[1][:,0]) if len(l[1])>8 else 9e9)[1].mean(0); print(n,'centre',c); o=(min(max(c[0]-7,0.2),23.5),min(max(c[1]-8,0.2),71.5))
    pad=120; Z=np.zeros((N+2*pad,)*2)
    for d in {l[0] for l in ls}:
        m=np.ones_like(Z,np.uint8)
        for dd,p in ls:
            if dd==d: cv2.polylines(m,[np.round(np.c_[(p[:,0]-o[0])*S+pad,(24-(p[:,1]-o[1]))*S+pad]).astype(np.int32)],False,0,1)
        r=edt(m)/S; z=np.where(r<R,-d+R-np.sqrt(np.maximum(R*R-r*r,0)),0); Z=np.minimum(Z,np.minimum(z,0))
    Z=cv2.GaussianBlur(Z,(0,0),2.2)
    gy,gx=np.gradient(Z*S); nz=1/np.sqrt(1+gx**2+gy**2); L=np.array([-.45,-.6,.66]); L/=np.linalg.norm(L)
    s=np.clip((-gx*L[0]-gy*L[1]+L[2])*nz,0,1)
    ao=1+1.1*np.minimum(Z-cv2.GaussianBlur(Z,(0,0),56),0)
    sh=(0.30+0.98*s)*ao
    c=np.array(COL.get(n,(205,202,196)),float)
    im=np.clip(sh[...,None]*c,0,255)[pad:-pad,pad:-pad].astype(np.uint8)
    im=cv2.resize(im,(600,600),interpolation=cv2.INTER_AREA)
    cv2.imwrite(f'HV-{n[:3]}.jpg',im[...,::-1],[cv2.IMWRITE_JPEG_QUALITY,86])
a=[cv2.imread(f'HV-{c}.jpg') for c in('W01','W03','W04','W05')]
b=[cv2.imread(f'/home/claude/hudsoncnc/img/panels/HV-{c}.jpg') for c in('W01','W03','W04','W05')]
cv2.imwrite('cmp.jpg',cv2.resize(np.vstack([np.hstack(b),np.hstack(a)]),(1600,800)))
