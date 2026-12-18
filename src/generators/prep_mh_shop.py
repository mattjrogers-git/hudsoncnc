# Manhattan House production photos (Drive: manhattan house / Content) -> img/mh-*.jpg (1600 long side) and -sm (800).
# Usage: python3 prep_mh_shop.py <folder with the IMG_*.jpg originals> <output img folder>
import os, sys
from PIL import Image, ImageOps
SRC, OUT = sys.argv[1], sys.argv[2]
PICKS = {
    'IMG_4614': 'mh-shop-sheet',      # full StarBoard sheet on the router, wide
    'IMG_4609': 'mh-shop-panels',     # finished wing panels with window pockets and balcony slots
    'IMG_4612': 'mh-shop-pockets',    # close-up of window pockets
    'IMG_4619': 'mh-shop-balconies',  # sheet of 1/4in balcony slabs
}
for src, name in PICKS.items():
    im = ImageOps.exif_transpose(Image.open(os.path.join(SRC, src + '.jpg'))).convert('RGB')
    for suffix, lim in (('', 1600), ('-sm', 800)):
        c = im.copy(); c.thumbnail((lim, lim), Image.LANCZOS)
        c.save(os.path.join(OUT, name + suffix + '.jpg'), quality=82, optimize=True, progressive=True)
    print(name, im.size)
