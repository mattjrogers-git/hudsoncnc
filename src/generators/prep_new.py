# Prepares the new project images (Buxus/RH, DAP Walmart, Manhattan House) into preview/img as name.jpg (long side <= 1600) and name-sm.jpg (long side 800).
import os
from PIL import Image, ImageOps
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'preview', 'img')
T = '/root/.claude/projects/-home-user/c39b7a32-9684-5a83-bacc-3f99175c2775/tool-results/'
U = '/root/.claude/uploads/c39b7a32-9684-5a83-bacc-3f99175c2775/'
MH = os.path.join(HERE, 'dl', 'mh')

def save(im, name, big=1600, small=800, q=82):
    im = im.convert('RGB')
    for suffix, lim in (('', big), ('-sm', small)):
        c = im.copy(); c.thumbnail((lim, lim), Image.LANCZOS)
        c.save(os.path.join(OUT, name + suffix + '.jpg'), quality=q, optimize=True, progressive=True)
    print(name, im.size)

def load(p):
    return ImageOps.exif_transpose(Image.open(p))

def crop(im, l, t, r, b):  # fractions
    w, h = im.size
    return im.crop((round(l * w), round(t * h), round(r * w), round(b * h)))

# Buxus / RH boxwood banquettes (photos from the Buxus email thread)
save(load(T + 'mcp-Gmail-blob-1796222838487-a3f1il.jpg'), 'rh-boxwood-router')
save(load(T + 'mcp-Gmail-blob-1796222838619-7j6rqp.jpg'), 'rh-boxwood-parts')
save(crop(load(T + 'mcp-Gmail-blob-1796222831369-sp0d3l.jpg'), 0, 0.04, 0.89, 1), 'rh-boxwood-install')  # worker at right edge cropped out
save(crop(load(T + 'mcp-Gmail-blob-1796222839969-dqfs1x.jpg'), 0.45, 0.2, 1, 1), 'rh-boxwood-finished')  # person at the table cropped out

# DAP Walmart training demo boards (Matt's uploads and email photos)
save(load(U + '0a9ed56d-image.jpg'), 'dap-wmt-wood-boards')
save(load(U + 'ede17772-image.jpg'), 'dap-wmt-drywall-boards')
save(load(U + '016845bc-image.jpg'), 'dap-wmt-drywall-single')
save(load(U + '1c698193-image.jpg'), 'dap-wmt-wood-single')
save(load(T + 'mcp-Gmail-blob-1796222869212-qxziz0.jpg'), 'dap-wmt-wood-colormatch')
pv = Image.open(T + 'mcp-Gmail-blob-1796222868502-dmjyyk.png').convert('RGB')
save(pv.crop((0, 60, pv.size[0], pv.size[1])), 'dap-wmt-layout', big=1360, small=800)  # drop the title line

# Manhattan House lending library (renders and production previews from Drive)
o = Image.open(T + 'mcp-Google_Drive-blob-1796222942074-t0cxpa.png'); save(o.crop((0, 0, o.size[0], 955)), 'mh-render-open')
f = Image.open(T + 'mcp-Google_Drive-blob-1796222941859-trjaol.png'); save(f.crop((0, 30, f.size[0], 890)), 'mh-render-front')
p1 = Image.open(os.path.join(MH, 'hi-01.png')).convert('RGB'); save(p1.crop((300, 128, 1570, 1385)), 'mh-cutfile-sheet')
d = Image.open(os.path.join(MH, 'hi-05.png')).convert('RGB').crop((770, 135, 1060, 1295))
w = Image.open(os.path.join(MH, 'hi-08.png')).convert('RGB').crop((770, 135, 1060, 1295))
pair = Image.new('RGB', (d.size[0] + w.size[0] + 120, max(d.size[1], w.size[1]) + 80), (255, 255, 255))
pair.paste(d, (40, 40)); pair.paste(w, (d.size[0] + 80, 40)); save(pair, 'mh-cutfile-parts')
t = Image.open(T + 'mcp-Google_Drive-blob-1796222941940-gk61y2.png').convert('RGB'); save(t, 'mh-test-cuts')

# Cut-file drawings are white on white; set each on a light gray mat so they read as sheets in the gallery.
def mat(name, pad=0.06, bg=(232, 235, 239)):
    im = Image.open(os.path.join(OUT, name + '.jpg')).convert('RGB')
    p = round(max(im.size) * pad)
    m = Image.new('RGB', (im.size[0] + 2 * p, im.size[1] + 2 * p), bg); m.paste(im, (p, p))
    save(m, name)
for n in ('mh-cutfile-sheet', 'mh-cutfile-parts', 'mh-test-cuts', 'dap-wmt-layout'):
    mat(n)
