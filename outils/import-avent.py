# -*- coding: utf-8 -*-
"""
Régénère avent-data.js (cartes du Love Calendrier) depuis Love-Calendrier.xlsx.

    python outils/import-avent.py

Colonnes : ID | Piments (1-3) | Icône | Titre | Texte | Action | Remarque.
Action = SUPPRIMER : la carte est ignorée. ID vide = nouvelle carte (id a01, a02…).
avent-data.js est EN CLAIR et n'est jamais publié : outils/Chiffrer le contenu.bat
le range chiffré dans hot/contenu.nd avec Plaisirs Intimes.
"""
import json, os, re, openpyxl

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
XLSX = os.path.join(RACINE, 'Love-Calendrier.xlsx')
SORTIE = os.path.join(RACINE, 'avent-data.js')

ws = openpyxl.load_workbook(XLSX, data_only=True)['Surprises']
cartes, vus, soucis = [], set(), []
for r in range(5, ws.max_row + 1):
    v = lambda c: ('' if ws.cell(row=r, column=c).value is None else str(ws.cell(row=r, column=c).value).strip())
    ident, piments, ic, titre, texte, action = v(1), v(2), v(3), v(4), v(5), v(6).upper()
    if not (ident or texte):
        continue
    if action.startswith('SUPPR'):
        continue
    if not texte or not titre:
        soucis.append((r, 'titre ou texte vide')); continue
    try:
        p = int(float(piments))
    except ValueError:
        p = 0
    if p not in (1, 2, 3):
        soucis.append((r, 'piments doit valoir 1, 2 ou 3')); continue
    cartes.append({'id': ident, 'p': p, 'ic': ic or '🎁', 't': titre, 'x': texte})

# IDs manquants ou en double : on en attribue de nouveaux (a01, a02…)
n = 0
for c in cartes:
    if not c['id'] or c['id'] in vus:
        while True:
            n += 1
            nid = 'a' + str(n).zfill(2)
            if nid not in vus and all(nid != x['id'] for x in cartes):
                break
        c['id'] = nid
    vus.add(c['id'])

with open(SORTIE, 'w', encoding='utf-8', newline='\n') as f:
    f.write('/**\n * Nous Deux — cartes du Love Calendrier (FICHIER GÉNÉRÉ, en clair, jamais publié).\n'
            ' * python outils/import-avent.py  ← Love-Calendrier.xlsx\n */\n'
            'window.AVENT_CLAIR = /*JSON*/' + json.dumps(cartes, ensure_ascii=False) + '/*FIN*/;\n')
for s in soucis:
    print('⚠️ ligne', *s)
print('cartes :', len(cartes), {k: sum(1 for c in cartes if c['p'] == k) for k in (1, 2, 3)})
