# Writes Hudson-Valley-CNC-Panel-Catalog.pdf from panels-data.json. Run from the repository root:
#   python3 src/generators/gen_catalog_pdf.py [folder of 960 px pictures named HV-xxx.jpg]
# Pictures missing from that folder come from img/panels (600 px). The 960 px ones can be pulled back out of the PDF: pdfimages -f 3 -all
import json,sys,os,re
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle as S
from reportlab.lib.colors import HexColor as C
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
F='/usr/share/fonts/truetype/liberation/LiberationSans-'
pdfmetrics.registerFont(TTFont('R',F+'Regular.ttf')); pdfmetrics.registerFont(TTFont('B',F+'Bold.ttf')); pdfmetrics.registerFontFamily('R',normal='R',bold='B')
D=json.load(open('src/generators/panels-data.json')); HI=sys.argv[1] if len(sys.argv)>1 else ''
FAM=dict(W='WAVE',F='FLUTED AND RIBBED',C='CLASSIC CARVED',T='GOUGED AND TEXTURED',G='DIMENSIONAL',P='PARAMETRIC',X='FLEXIBLE PANELS',A='SLOTTED AND ACOUSTIC',S='DECORATIVE SCREENS')
MAT=dict(white='Paint-grade MDF, primed white',oak='White oak',clay='MDF, painted clay',walnut='Walnut veneer or solid walnut',sage='MDF, painted sage',black='MDF, matte black finish',birch='Baltic birch plywood')
SH={k:m for m,ks in dict(white='W01 W03 W05 F01 F03 F05 C01 C04 T03 G01 G07 P02 X04 A02 A05 S01 S04 S07 S11',oak='W02 T02 G03 G08 G09 A01 A04 S03 S10',clay='W04 C03 G06',walnut='F02 T01 G04 X02 A03 A06',sage='F04 C02 G02 S05 S08',black='C05 T04 X03 S02 S09',birch='G05 P01 P03 X01 A07 S06 S12').items() for k in ks.split()}
bn='20 mm ball nose, rounded grooves'; thru='1/4" compression bit, through cut'
TL=dict(W01=bn,W02='3/4" end mill, stepped pockets',W03=bn,W04=bn+' at three depths',W05=bn,F01='20 mm ball nose',F02='19 mm beading bit',F03='20 mm ball nose, ramped depth',F04='20 mm ball nose, six depths',F05='1/2" ball nose',
C01='90° V-bit',C02='End mill, flat pockets',C03='10 mm end mill, square joints',C04='120° V-bit',C05='10 mm end mill, square grooves',T01='20 mm ball nose, ramped scoops',T02='10 mm ball nose, ramped strokes',T03='10 mm ball nose, ramped dashes',T04='20 mm ball nose, plunged dimples',
G01='90° V-bit',G02='120° V-bit',G03='120° V-bit',G04='90° V-bit',G05='90° V-bit',G06='1/2" ball nose, ramped arcs',G07='90° V-bit',G08='90° V-bit',G09=bn,P02='End mill, stepped pockets',
P01='Profile-cut plywood fins on a backer',P03='Profile-cut plywood layers, laminated',X01='1/8" end mill, through slits',X02='Kerf-cut slats, or slats on fabric',X03='1/8" end mill, through cut',X04='1/8" end mill, through slits',A03='3/8" drilled pattern',A04='CNC-cut slats on PET felt',A05='1/8" grooves with drilled back holes',A06='1/2" end mill, stepped pockets',A07='3D-carved slats on felt',S04='Drilled and pocketed holes, through cut')
INK,GR,BL,RU=C('#1b1f23'),C('#4d555c'),C('#33587c'),C('#c9c9c2')
body=S('b',fontName='R',fontSize=12,leading=15.5,textColor=INK); small=S('s',parent=body,textColor=GR)
def esc(t):
    for a,b in ((' & ',' and '),('1-1/2"','1½"'),('"living hinge"','“living hinge”'),('"cracked ice"','“cracked ice”')): t=t.replace(a,b)
    return t.replace('"','″').replace('&','&amp;')
W,H=letter; X=54; c=Canvas('Hudson-Valley-CNC-Panel-Catalog.pdf',pagesize=letter)
c.setTitle('Hudson Valley CNC Panel Collection'); c.setAuthor('Hudson Valley CNC')
def img(code): p=os.path.join(HI,code+'.jpg'); return p if HI and os.path.exists(p) else f'img/panels/{code}.jpg'
def para(t,x,y,w,st=body): p=Paragraph(t,st); _,h=p.wrap(w,900); p.drawOn(c,x,y-h); return y-h
def foot(n):
    c.setStrokeColor(RU); c.line(X,48,W-X,48); c.setFont('R',12); c.setFillColor(GR); c.drawString(X,30,'Hudson Valley CNC  ·  845-384-2994  ·  hudsoncnc.com'); c.drawRightString(W-X,30,str(n)); c.showPage()
c.setFillColor(C('#f5f4ef')); c.rect(0,0,W,H,0,1)
g=164
for i,k in enumerate('W01 G01 F02 G03 W03 T01 A01 C03 S02'.split()): c.drawImage(img('HV-'+k),X+i%3*(g+6),H-X-g-i//3*(g+6),g,g)
c.setFillColor(INK); c.setFont('B',34); c.drawString(X,170,'Panel Collection'); c.setFillColor(BL); c.setFont('R',17); c.drawString(X,143,'Carved, flexible, and acoustic panels and decorative screens')
c.setFillColor(GR); c.setFont('R',13); c.drawString(X,118,'Hudson Valley CNC  ·  30 Crispell Lane, New Paltz, NY  ·  845-384-2994'); c.showPage()
y=H-72; c.setFillColor(INK); c.setFont('B',24); c.drawString(X,y,'Made to order in the Hudson Valley')
y=para("Every panel in this catalog is cut to order on our 5′ × 10′ industrial CNC router in New Paltz, NY. Pick a pattern, then tell us the size, material, and finish. Every design can be scaled, rotated, made deeper or shallower, or run seamlessly across several panels to cover a whole wall. Don’t see what you want? We’ll design a custom pattern, or match a sample or photo.",X,y-16,W-2*X)-22
for k,t in (('Panel sizes','Standard 4′ × 8′ sheets, or single panels up to 5′ × 10′ with no seams. Any custom size, cut to fit your wall.'),('Thickness','1/2″ to 1½″. Most carved designs are cut in 3/4″ stock, and deeper designs use 1″ or thicker.'),('Materials','MDF (standard, moisture-resistant, no-added-formaldehyde, or fire-rated), Baltic birch and hardwood plywood, solid hardwoods, bamboo plywood, PVC board, HDU, acrylic, and HPL.'),('Finishes','Raw for your painter, primed, painted to any color, stained, or clear-coated. Screens can be backlit.'),('Flexible','Kerf-cut and tambour panels bend around columns, curved walls, and desks.'),('Acoustic','Slotted and perforated designs can be backed with acoustic felt or mineral wool to absorb sound.'),('Install','Panels can be prepared for French cleats, construction adhesive, or a Z-clip system.')):
    para(f'<b>{k}</b>',X,y,100,S('k',parent=body,textColor=BL)); y=para(t,X+112,y,W-2*X-112)-11
y-=6; c.setStrokeColor(RU); c.line(X,y,W-X,y); y=para('<b>How to order</b>',X,y-12,300,S('h',parent=body,fontSize=16,leading=20))-6
for i,t in enumerate(('Choose a design code (for example, HV-W01) and material.','Send your wall dimensions or drawings. Photos with a tape measure work too.','We send a quote and a layout showing how the pattern falls across your panels.','We cut and finish your panels, ready for pickup or shipping.'),1): y=para(f'{i}.  {t}',X,y,W-2*X)-3
y=para('Starting prices for the carved designs are at <b>hudsoncnc.com/panels</b>.',X,y-10,W-2*X); assert y>56,y; foot(1)
I=238
for i,(code,name,desc,dep) in enumerate(D):
    k=code[3:]; top=H-54 if i%2==0 else H-54-342; tx=X+I+18; tw=W-X-tx
    c.drawImage(img(code),X,top-I,I,I); y=para(f'<b>{FAM[k[0]]}</b>',tx,top+3,tw,S('f',parent=body,textColor=BL)); y=para(f'<b>{esc(name)}</b>',tx,y-3,tw,S('n',parent=body,fontSize=20,leading=24)); y=para(code,tx,y,tw,small)
    y=para(esc(desc),tx,y-6,tw)-10
    dep=esc(dep.split(' <a')[0].replace('custom: ','Custom, ')); dep=dep[0].upper()+dep[1:]
    for a,b in (('Shown in',MAT[SH[k]]),('Depth',dep),('Tooling',esc(TL.get(k,thru)))): y0=y; para(f'<b>{a}</b>',tx,y,62); y=para(b,tx+64,y0,tw-64,small)-4
    assert y>top-I-70,(code,y,top-I)
    if i%2==0: c.setStrokeColor(RU); c.line(X,H-54-323,W-X,H-54-323)
    if i%2 or i==len(D)-1: foot(2+i//2)
y=H-72; c.setFillColor(INK); c.setFont('B',24); c.drawString(X,y,'Custom designs welcome')
for t in ('These designs are a starting point. We can create a pattern from your sketch, logo, photo, or brand, make it deeper or subtler, change the spacing, or combine designs. We also cut matching trim, reception desk fronts, bar dies, ceiling features, room dividers, and signage, so the whole space ties together.','We cut the panels on our industrial router: a 5′ × 10′ vacuum bed, a 12-tool automatic tool changer, a rotary 4th axis, and hundreds of tools in stock, including PCD tooling for clean edges in MDF, plywood, and laminates.','<b>Request a quote</b><br/>Phone: 845-384-2994<br/>Web: hudsoncnc.com<br/>Shop: 30 Crispell Lane, New Paltz, NY','Pictures in this catalog are digital renderings. The carved designs are drawn from our cut files and show about 2′ × 2′ of a panel (4′ × 4′ for Fade, Sunburst, and Wainscot). Wood grain, color, and finish vary, and samples are available on request.'): y=para(t,X,y-18,W-2*X)
foot(2+len(D)//2); c.save()
