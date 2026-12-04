"""
Convierte el menú oficial (menu-data.js de sushisakemiami.com) en public/js/menu.js.
Uso:  python3 tools/build_menu.py <ruta a menu-data.js>
Los precios se copian EXACTOS (texto -> centavos enteros, sin redondeo).
Productos con varias opciones (Nigiri/Sashimi, Copa/Botella, Chicken/Steak) se separan en botones.
"""
import json, re, sys, unicodedata
from datetime import date

SRC = sys.argv[1]
raw = open(SRC, encoding='utf-8').read()
data = json.loads(raw[raw.index('['):raw.rindex(']') + 1])

def cents(txt):
    m = re.fullmatch(r'(\d+)(?:\.(\d{1,2}))?', txt.strip())
    if not m: raise ValueError(f'precio no reconocido: {txt!r}')
    return int(m.group(1)) * 100 + int((m.group(2) or '').ljust(2, '0'))

def slug(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')

def clean_name(n):
    n = n.replace('``', '"').replace('“', '"').replace('”', '"')
    return re.sub(r'\s+', ' ', n).strip()

def variants(item):
    p = str(item['price']).strip()
    if p == '':
        return [(None, None)]                                   # sin precio en la web
    if re.fullmatch(r'\d+(\.\d{1,2})?', p):
        return [(None, cents(p))]
    m = re.fullmatch(r'([\d.]+) Nigiri ([\d.]+) Sashimi', p)
    if m: return [('Nigiri', cents(m.group(1))), ('Sashimi', cents(m.group(2)))]
    m = re.fullmatch(r'([\d.]+) / ([\d.]+)', p)
    if m: return [('Copa / Glass', cents(m.group(1))), ('Botella / Bottle', cents(m.group(2)))]
    parts = [x.strip() for x in p.split('|')]
    out = []
    for part in parts:
        m = re.fullmatch(r'([\d.]+) ([A-Za-z ]+)', part) or None
        if m: out.append((m.group(2).strip().title(), cents(m.group(1)))); continue
        m = re.fullmatch(r'([A-Za-z ]+) ([\d.]+)', part)
        if m: out.append((m.group(1).strip().title(), cents(m.group(2)))); continue
        raise ValueError(f'precio no reconocido: {p!r} en {item["name"]}')
    return out

cats, seen, total = [], set(), 0
for c in data:
    items = []
    for it in c['items']:
        name = clean_name(it['name'])
        for opt, price in variants(it):
            full = f'{name} · {opt}' if opt else name
            base = slug(f"{c['id']}-{name}-{opt or ''}")
            iid, k = base, 2
            while iid in seen: iid, k = f'{base}-{k}', k + 1
            seen.add(iid)
            items.append({'id': iid, 'name': full, 'price_cents': price,
                          'group': it.get('group') or '', 'desc': (it.get('description') or '').strip()[:160],
                          'raw': bool(it.get('raw'))})
            total += 1
    if c['id'] == 'beverages':   # "Add ... for $1." (texto de la web, sección Fresh & More)
        items.append({'id': 'beverages-add-flavor', 'name': 'Add flavor (+ strawberry, mango, lychee…)', 'price_cents': 100,
                      'group': 'Fresh & More', 'desc': 'Add strawberry, dragon fruit, pomegranate, pineapple, mango, lychee or matcha for $1.', 'raw': False})
        total += 1
    cats.append({'id': c['id'], 'label': c['label'], 'items': items})

out = ('// GENERADO por tools/build_menu.py desde el menú oficial de sushisakemiami.com/menu\n'
       f'// Fecha: {date.today().isoformat()} · {total} botones. Precios en CENTAVOS. price_cents null = la web no muestra precio.\n'
       '// "Menu items, pricing and availability may vary by location." (aviso de la web)\n'
       'export const MENU_SOURCE = "https://sushisakemiami.com/menu";\n'
       'export const MENU = ' + json.dumps(cats, ensure_ascii=False, indent=1) + ';\n')
open('public/js/menu.js', 'w', encoding='utf-8').write(out)
print('categorías', len(cats), 'botones', total, 'sin precio', sum(1 for c in cats for i in c['items'] if i['price_cents'] is None))
