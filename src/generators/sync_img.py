# Copies every local image the built pages reference from the repo clone (hudsoncnc/img) into preview/img when it is missing there.
import re, os, shutil, glob, sys
here = os.path.dirname(os.path.abspath(__file__))
prev, repo = os.path.join(here, 'preview'), os.path.join(here, 'hudsoncnc')
refs = set()
for f in glob.glob(os.path.join(prev, '*.html')) + [os.path.join(prev, 'site.css')]:
    s = open(f).read()
    refs |= set(re.findall(r'(?:img|video)/[A-Za-z0-9_./-]+\.(?:jpg|jpeg|png|svg|webp|mp4|pdf)', s))
    refs |= set(re.findall(r'Hudson-Valley-CNC-Panel-Catalog\.pdf', s))
copied, missing = [], []
for r in sorted(refs):
    dst = os.path.join(prev, r)
    if os.path.exists(dst): continue
    src = os.path.join(repo, r)
    if os.path.exists(src):
        os.makedirs(os.path.dirname(dst), exist_ok=True); shutil.copy2(src, dst); copied.append(r)
    else: missing.append(r)
print('copied', len(copied), 'missing', missing)
