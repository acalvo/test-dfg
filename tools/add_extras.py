#!/usr/bin/env python3
"""
Añade a `build/preguntas.json` las explicaciones por opción de `extra/` (no se publica):

  extra/explicaciones/<id del test>.txt
      Por qué cada opción de los tests originales es correcta o incorrecta,
      basado solo en el temario (docs/).
      Formato:
          // comentario
          @<número de pregunta>
          a) explicación de la opción a
          b) explicación de la opción b
      Se guarda en la columna `explicaciones` de la hoja.
      Las de los tests de content/*/Generados/ las escribe tools/generados.py a partir
      de extra/generados/: no se editan a mano.

  SIN_EXPLICACIONES (abajo)
      Carpetas del menú (rutas de content/) que NO llevan explicaciones, por
      decisión expresa. No hay que generarlas; si se añaden, el script avisa y las ignora.

Uso:
    python3 tools/add_extras.py        # después de tools/parse_pdfs.py
(tools/parse_pdfs.py ya lo ejecuta al terminar.)
"""
import glob
import json
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXTRA = os.path.join(ROOT, 'extra')
RE_OPT = re.compile(r'^([a-h])\)\s*(.*)$')

# Carpetas sin explicaciones por decisión expresa (no generarlas):
#   'DFG/Batería': batería oficial de preguntas de la DFG (content/DFG/Batería.pdf), añadida en
#              diciembre de 2026 solo para practicar.
#   (Los exámenes de 'GV/Exámenes' estuvieron excluidos hasta que se añadió el temario
#   del Gobierno Vasco en docs/GV, en diciembre de 2026; ahora se explican con él.)
SIN_EXPLICACIONES = ('DFG/Batería',)


def sin_explicaciones(path):
    """True si la carpeta (columna `carpeta`) está excluida de las explicaciones."""
    return any(path == p or path.startswith(p + '/') for p in SIN_EXPLICACIONES)


def nfc(s):
    return unicodedata.normalize('NFC', s)


def read_explanations():
    """{test_id: {num: {letra: texto}}}"""
    out = {}
    for path in sorted(glob.glob(os.path.join(EXTRA, 'explicaciones', '*.txt'))):
        tid = os.path.splitext(os.path.basename(path))[0]
        cur = None
        notes = out.setdefault(tid, {})
        with open(path, encoding='utf-8') as fh:
            for ln, line in enumerate(fh, 1):
                line = nfc(line.strip())
                if not line or line.startswith('//'):
                    continue
                if line.startswith('@'):
                    cur = notes.setdefault(line[1:].strip(), {})
                    continue
                m = RE_OPT.match(line)
                if m and cur is not None:
                    cur[m.group(1)] = m.group(2).strip()
                elif cur is not None and cur:
                    last = sorted(cur)[-1]
                    cur[last] += ' ' + line
                else:
                    raise ValueError('%s:%d: línea no reconocida: %r' % (path, ln, line))
    return out


def notes_text(notes):
    return '\n'.join('%s) %s' % (k, notes[k]) for k in sorted(notes))


def apply(rows):
    """Rellena `explanations` en las filas de pregunta que tengan explicaciones."""
    expl = read_explanations()
    used = set()
    n_notes = 0
    n_excluded = 0
    for r in rows:
        r['explanations'] = ''
        if r['type'] != 'pregunta':
            continue
        tid = r['id'].split('-')[0]
        notes = expl.get(tid, {}).get(str(r['n']))
        if sin_explicaciones(r['path']):
            n_excluded += 1
            if notes:
                print('AVISO  explicaciones %s P%s: «%s» no lleva explicaciones (SIN_EXPLICACIONES); se ignoran'
                      % (tid, r['n'], r['path']))
            used.add((tid, str(r['n'])))
            continue
        if notes:
            letters = re.findall(r'^([a-h])\)', r['options'], flags=re.M)
            missing = [l for l in letters if l not in notes]
            if missing:
                print('AVISO  explicaciones %s P%s: faltan opciones %s' % (tid, r['n'], missing))
            r['explanations'] = notes_text(notes)
            used.add((tid, str(r['n'])))
            n_notes += 1
    for tid, qs in expl.items():
        for n in qs:
            if (tid, n) not in used:
                print('AVISO  explicaciones %s P%s: no existe esa pregunta' % (tid, n))
    print('Extras: %d preguntas con explicación por opción; %d sin explicaciones por decisión (%s).'
          % (n_notes, n_excluded, ', '.join(SIN_EXPLICACIONES)))
    return rows


def main():
    out = os.path.join(ROOT, 'build', 'preguntas.json')
    with open(out, encoding='utf-8') as fh:
        data = json.load(fh)
    data['rows'] = apply(data['rows'])
    with open(out, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, ensure_ascii=False, indent=0)


if __name__ == '__main__':
    try:
        main()
    except ValueError as e:
        print('ERROR  %s' % e)
        sys.exit(1)
