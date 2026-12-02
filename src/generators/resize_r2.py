import glob, os, re, sys
from PIL import Image, ImageOps
src = '/mnt/project-files/hudsoncnc-redesign/woodworking-assets/round2/'
dst = '/tmp/claude-0/-home-user/c39b7a32-9684-5a83-bacc-3f99175c2775/scratchpad/preview/img/r2/'
os.makedirs(dst, exist_ok=True)
for f in sorted(glob.glob(src + '*.jpg')):
    base = os.path.basename(f)
    m = re.match(r'([ABC]\d\d)_[a-z]+_(.*)\.jpg', base)
    name = (m.group(1).lower() + '-' + m.group(2)) if m else base[:-4]
    im = ImageOps.exif_transpose(Image.open(f)).convert('RGB')
    # A07-A09 and the B shots carry an old "Copyright www.cleanairwoodworks.com" line along the bottom edge:
    # trim the bottom 7% so it never shows on the site.
    if re.match(r'(A0[789]|B0\d)_', base):
        w0, h0 = im.size
        im = im.crop((0, 0, w0, round(h0 * 0.93)))
    for suffix, edge, q in (('', 1400, 78), ('-sm', 760, 76)):
        w, h = im.size
        s = min(1.0, edge / max(w, h))
        out = im.resize((round(w * s), round(h * s)), Image.LANCZOS) if s < 1 else im
        p = dst + name + suffix + '.jpg'
        out.save(p, 'JPEG', quality=q, optimize=True, progressive=True)
    print(name, im.size, os.path.getsize(dst + name + '.jpg') // 1024, 'KB', os.path.getsize(dst + name + '-sm.jpg') // 1024, 'KB')
