# Sizes Matt's Dec 14, 2026 photos of the Wildflower Farms shuffleboard top and curling stone rack in place at the resort
# into img/ as name.jpg (long side <= 1600) and name-sm.jpg (long side 800). Originals are in Drive: 02 Hudson Valley CNC / Content / Wildflower.
# IMG_4590 (rack end panel in the shop) is already on the site as wildflower-curling-rack-side; IMG_4597 is motion-blurred and left out.
import os, sys
from PIL import Image, ImageOps
SRC = sys.argv[1] if len(sys.argv) > 1 else '/mnt/user-data/uploads'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'img')

def save(im, name, big=1600, small=800, q=82):
    im = im.convert('RGB')
    for suffix, lim in (('', big), ('-sm', small)):
        c = im.copy(); c.thumbnail((lim, lim), Image.LANCZOS)
        c.save(os.path.join(OUT, name + suffix + '.jpg'), quality=q, optimize=True, progressive=True)
        print(name + suffix, c.size)

def load(n):
    return ImageOps.exif_transpose(Image.open(os.path.join(SRC, 'IMG_%s.jpeg' % n)))

def crop43(im, top):  # 4:3 landscape band from a portrait photo, top as a fraction of height
    w, h = im.size; t = round(top * h)
    return im.crop((0, t, w, t + round(w * 3 / 4)))

# Shuffleboard top
save(load(4600), 'wildflower-shuffleboard-installed')          # straight on
save(load(4598), 'wildflower-shuffleboard-installed-angle')    # three-quarter view
save(load(4599), 'wildflower-shuffleboard-installed-length')   # down the length to the logo

# Curling stone rack
save(crop43(load(4593), 0.33), 'wildflower-curling-rack-installed')  # lead, rack fills the frame
save(load(4594), 'wildflower-curling-rack-installed-2')        # by the post, ridge behind
save(load(4595), 'wildflower-curling-rack-end-view')           # carved end panel, Shawangunk ridge
save(load(4596), 'wildflower-curling-rack-terrace')            # behind the two curling sheets
