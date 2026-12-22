# Writes src/pages/panels.html (the Wall panels catalog) from the 54 designs on the old panels page (panels-data.json).
import json, html, os
D = os.path.dirname(os.path.abspath(__file__))
data = json.load(open(os.path.join(D, 'panels-data.json')))
PRICES = json.load(open(os.path.join(D, 'panels-prices.json')))['prices']  # starting prices per 4x8 panel; a design not listed is priced by quote
FIX = {
 'bar fronts and feature walls': 'bar fronts, and feature walls', 'island panels and headboards': 'island panels, and headboards',
 'door casings and mantels': 'door casings, and mantels', 'stair walls and cabinetry ends': 'stair walls, and cabinetry ends',
 'Organic, warm and different': 'Organic, warm, and different', 'Sharp, architectural and easy': 'Sharp, architectural, and easy',
 'bars, restaurants and retail': 'bars, restaurants, and retail', 'curved walls and reception desks': 'curved walls, and reception desks',
 'pendant shades and ceilings': 'pendant shades, and ceilings', 'columns and backlit features': 'columns, and backlit features',
 'Quiet, minimal and highly': 'Quiet, minimal, and highly', 'Warm, modern and very': 'Warm, modern, and very',
 'theaters and listening rooms': 'theaters, and listening rooms', 'radiator covers and window screens': 'radiator covers, and window screens',
 'Strong, lightweight and easy': 'Strong, lightweight, and easy', 'Classic, orderly and endlessly': 'Classic, orderly, and endlessly',
 'cabinet inserts and backlit walls': 'cabinet inserts, and backlit walls', 'Modern, graphic and strong': 'Modern, graphic, and strong',
 'gate insert or ceiling feature': 'gate insert, or ceiling feature', ' & ': ' and ', '1-1/2"': '1½″', '"': '″',
}
FAM = [('wave', 'W', 'Wave'), ('fluted-ribbed', 'F', 'Fluted and ribbed'), ('classic-carved', 'C', 'Classic carved'), ('gouged-textured', 'T', 'Gouged and textured'),
       ('dimensional', 'G', 'Dimensional'), ('parametric', 'P', 'Parametric'), ('flexible-panels', 'X', 'Flexible'), ('slotted-acoustic', 'A', 'Slotted and acoustic'),
       ('decorative-screens', 'S', 'Decorative screens')]
def fix(t):
    for a, b in FIX.items(): t = t.replace(a, b)
    return t
def esc(t): return html.escape(t, quote=True)
cards = []
for code, name, desc, depth in data:
    fam = next(f for f in FAM if f[1] == code[3])
    depth = fix(depth.replace(' <a href="contact.html?', '').replace('custom: ', 'Custom, ').strip())
    depth = depth[0].upper() + depth[1:]
    name, desc = fix(name), fix(desc).replace('″living hinge″', '“living hinge”').replace('″cracked ice″', '“cracked ice”')
    price = f'<p class="pp"><b>From ${PRICES[code]:,}</b> per 4′ × 8′ panel</p>' if code in PRICES else '<p class="pp q">Priced by quote</p>'
    cards.append(f'''    <article class="pn" data-cat="{fam[0]}" id="{code.lower()}">
      <div class="pi"><img src="img/panels/{code}.jpg" width="600" height="600" alt="{esc(name)} panel pattern, rendering" loading="lazy"><span class="code">{code}</span><span class="fam">{fam[2]}</span></div>
      <div class="pt"><h3>{esc(name)}</h3><span class="d">{esc(depth)}</span></div>
      {price}
      <p>{esc(desc)}</p>
      <a class="link" href="contact.html?design={code}">Request this design <span>→</span></a>
    </article>''')
strip_codes = ['HV-W01', 'HV-F04', 'HV-G01', 'HV-S02', 'HV-P03', 'HV-A04', 'HV-T04', 'HV-G07', 'HV-X01', 'HV-S10']
names = {c[0]: fix(c[1]) for c in data}
strip = '\n'.join(f'    <figure><img src="img/panels/{c}.jpg" width="600" height="600" alt="{esc(names[c])} panel rendering"{"" if i < 4 else " loading=\"lazy\""}><figcaption>{c} · {esc(names[c])}</figcaption></figure>' for i, c in enumerate(strip_codes))
filters = '<button type="button" data-f="all" aria-pressed="true">All</button>' + ''.join(f'<button type="button" data-f="{k}" aria-pressed="false">{l}</button>' for k, _, l in FAM)
page = open(os.path.join(D, 'src/panels.template.html')).read()
page = page.replace('{{STRIP}}', strip).replace('{{FILTERS}}', filters).replace('{{CARDS}}', '\n'.join(cards))
open(os.path.join(D, 'src/pages/panels.html'), 'w').write(page)
print('wrote panels.html', len(cards), 'designs')
