#!/usr/bin/env python3
"""
Convierte las transcripciones `content/**/*.txt` en PDFs con la misma maquetación que
los tests estándar, para que `tools/parse_pdfs.py` los lea sin casos especiales.

Se usa para los exámenes oficiales de `content/DFG/Exámenes/` y `content/GV/Exámenes/`: sus PDFs originales no
siguen el formato estándar (algunos están escaneados, otros son bilingües, y las
soluciones vienen en una plantilla aparte). Los originales se guardan en
`originales/` (no se publica) y lo que se corrige es la transcripción `.txt`.

Uso:
    .venv/bin/python tools/txt_a_pdf.py             # todas las transcripciones de content/
    .venv/bin/python tools/txt_a_pdf.py ruta.txt    # solo esas
    .venv/bin/python tools/parse_pdfs.py            # después, como siempre

El PDF se escribe junto al .txt, con el mismo nombre. Después de generarlo se vuelve a
leer con parse_pdfs.parse_pdf y se compara con la transcripción: si no coinciden, avisa.

Formato de la transcripción (UTF-8, una línea por elemento):

    # comentario (se ignora)
    TÍTULO: DIPUTACIÓN FORAL DE GIPUZKOA - ADMINISTRATIVO/A
    SUBTÍTULO: Ejercicio de conocimientos, modelo A (04/10/2019)
    > Párrafo del enunciado de un supuesto. Cada línea «>» es un párrafo.
    1.- Enunciado de la pregunta
    a) Opción a
    b) Opción b
    SOLUCIONES
    1 b
    2 X Anulada en la plantilla oficial.
    3 c Pregunta de reserva.

  - Las preguntas van numeradas desde 1, sin saltos.
  - En SOLUCIONES, una línea por pregunta: número, letra (o X si está anulada) y, si
    acaso, una nota que la web muestra como fundamento al corregir.
"""
import glob
import os
import re
import sys
import unicodedata

from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

FONT_DIR = '/System/Library/Fonts/Supplemental'
FONTS = {'R': 'Arial.ttf', 'B': 'Arial Bold.ttf', 'I': 'Arial Italic.ttf'}

# Maquetación de los tests estándar (ver tools/parse_pdfs.py)
W, H = A4
X_Q = 77          # preguntas y enunciados (margen izquierdo, x < 82)
X_OPT = 85        # opciones "a) ..."
X_OPT2 = 102      # continuación de las opciones
X_SOL = 110
RIGHT = W - 70
TOP = 70
BOTTOM = H * 0.88  # por encima del pie (parse_pdfs ignora números sueltos en el 10 % final)
SIZE = 11
LEAD = 14          # interlineado dentro de un párrafo (< 20: mismo párrafo)

RE_Q = re.compile(r'^(\d+)\.-\s*(.+)$')
RE_O = re.compile(r'^([a-h])\)\s*(.+)$')
RE_S = re.compile(r'^(\d+)\s+([a-hX])\b\s*(.*)$')


def register_fonts():
    for key, fname in FONTS.items():
        pdfmetrics.registerFont(TTFont('Arial-' + key, os.path.join(FONT_DIR, fname)))


def read_txt(path):
    """Devuelve {'title', 'subtitle', 'items', 'solutions'} o lanza ValueError."""
    doc = {'title': '', 'subtitle': '', 'items': [], 'solutions': []}
    q, ctx, in_sols = None, None, False
    with open(path, encoding='utf-8') as fh:
        for ln, raw in enumerate(fh, 1):
            line = unicodedata.normalize('NFC', raw.strip())
            if not line or line.startswith('#'):
                continue
            where = '%s:%d' % (os.path.basename(path), ln)
            if in_sols:
                m = RE_S.match(line)
                if not m:
                    raise ValueError('%s: solución no reconocida: %r' % (where, line))
                doc['solutions'].append((int(m.group(1)), m.group(2), m.group(3)))
                continue
            if line == 'SOLUCIONES':
                in_sols = True
                continue
            if line.startswith('TÍTULO:'):
                doc['title'] = line.split(':', 1)[1].strip()
                continue
            if line.startswith('SUBTÍTULO:'):
                doc['subtitle'] = line.split(':', 1)[1].strip()
                continue
            if line.startswith('>'):
                if ctx is None:
                    ctx = {'type': 'context', 'paragraphs': []}
                    doc['items'].append(ctx)
                ctx['paragraphs'].append(line[1:].strip())
                q = None
                continue
            m = RE_Q.match(line)
            if m:
                q = {'type': 'question', 'n': int(m.group(1)), 'text': m.group(2), 'options': []}
                doc['items'].append(q)
                ctx = None
                continue
            m = RE_O.match(line)
            if m and q is not None:
                want = chr(ord('a') + len(q['options']))
                if m.group(1) != want:
                    raise ValueError('%s: se esperaba la opción %s)' % (where, want))
                q['options'].append({'letter': m.group(1), 'text': m.group(2)})
                continue
            raise ValueError('%s: línea no reconocida: %r' % (where, line))
    qs = [i for i in doc['items'] if i['type'] == 'question']
    for i, it in enumerate(qs, 1):
        if it['n'] != i:
            raise ValueError('%s: pregunta %d donde se esperaba la %d' % (path, it['n'], i))
        if len(it['options']) < 2:
            raise ValueError('%s: la pregunta %d tiene %d opciones' % (path, i, len(it['options'])))
    sols = {n: (a, note) for n, a, note in doc['solutions']}
    missing = [i for i in range(1, len(qs) + 1) if i not in sols]
    extra = [n for n in sols if n > len(qs)]
    if missing or extra:
        raise ValueError('%s: soluciones que faltan %s / sobran %s' % (path, missing, extra))
    for it in qs:
        a = sols[it['n']][0]
        if a != 'X' and a not in [o['letter'] for o in it['options']]:
            raise ValueError('%s: la solución %d (%s) no es una opción' % (path, it['n'], a))
    return doc


def wrap(text, font, size, width):
    words, lines, cur = text.split(), [], ''
    for w in words:
        cand = (cur + ' ' + w) if cur else w
        if cur and pdfmetrics.stringWidth(cand, font, size) > width:
            lines.append(cur)
            cur = w
        else:
            cur = cand
    if cur:
        lines.append(cur)
    return lines


class Writer:
    def __init__(self, path):
        self.c = canvas.Canvas(path, pagesize=A4)
        self.y = TOP
        self.page_used = False

    def new_page(self):
        self.c.showPage()
        self.y = TOP
        self.page_used = False

    def text(self, x, y, s, font, size=SIZE):
        self.c.setFont(font, size)
        self.c.drawString(x, H - y - size, s)   # y = parte superior de la línea
        self.page_used = True

    def block(self, height):
        """Pasa de página si el bloque no cabe en la actual."""
        if self.page_used and self.y + height > BOTTOM:
            self.new_page()

    def centered(self, s, font, size, width=420):
        for line in wrap(s, font, size, width):
            w = pdfmetrics.stringWidth(line, font, size)
            self.text((W - w) / 2, self.y, line, font, size)
            self.y += size + 6

    def save(self):
        self.c.save()


def question_lines(q):
    """[(x, texto, fuente, espacio_antes)] de una pregunta."""
    out = []
    first = wrap('%d.- %s' % (q['n'], q['text']), 'Arial-B', SIZE, RIGHT - X_Q)
    for i, s in enumerate(first):
        out.append((X_Q, s, 'Arial-B', 0 if i == 0 else LEAD + 2))
    for o in q['options']:
        lines = wrap('%s) %s' % (o['letter'], o['text']), 'Arial-R', SIZE, RIGHT - X_OPT)
        rest = wrap(' '.join(lines[1:]), 'Arial-R', SIZE, RIGHT - X_OPT2) if len(lines) > 1 else []
        out.append((X_OPT, lines[0], 'Arial-R', 20 if o['letter'] == 'a' else 18))
        for s in rest:
            out.append((X_OPT2, s, 'Arial-R', LEAD + 1))
    return out


def context_lines(ctx):
    out = []
    for p in ctx['paragraphs']:
        for i, s in enumerate(wrap(p, 'Arial-R', SIZE, RIGHT - X_Q)):
            out.append((X_Q, s, 'Arial-R', LEAD if i else 26))
    return out


def render(doc, out_path):
    w = Writer(out_path)
    w.y = 110
    if doc['title']:
        w.centered(doc['title'], 'Arial-B', 13)
    if doc['subtitle']:
        w.y += 4
        w.centered(doc['subtitle'], 'Arial-I', 11)
    w.y += 30
    items = doc['items']
    i = 0
    while i < len(items):
        # Un enunciado va siempre en la misma página que su primera pregunta
        group = []
        while i < len(items) and items[i]['type'] == 'context':
            group.append(context_lines(items[i]))
            i += 1
        if i < len(items):
            group.append(question_lines(items[i]))
            i += 1
        lines = []
        for g in group:
            if lines:   # separación entre el enunciado y la pregunta
                g = [(g[0][0], g[0][1], g[0][2], 30)] + g[1:]
            lines += g
        gap = 30
        height = gap + sum(sp for _, _, _, sp in lines[1:]) + LEAD
        w.block(height)
        if w.page_used:
            w.y += gap
        for k, (x, s, font, sp) in enumerate(lines):
            if k:
                w.y += sp
            if w.y > BOTTOM:          # enunciado más largo que una página
                w.new_page()
            w.text(x, w.y, s, font)
        w.y += LEAD
    # Soluciones: tabla "Pregunta Respuesta Nota" (formato que lee parse_solutions)
    w.new_page()
    w.text((W - pdfmetrics.stringWidth('SOLUCIONES', 'Arial-B', 13)) / 2, w.y, 'SOLUCIONES', 'Arial-B', 13)
    w.y += 40
    w.text(X_SOL, w.y, 'Pregunta Respuesta Nota', 'Arial-B')
    for n, a, note in doc['solutions']:
        lines = wrap(note, 'Arial-R', SIZE, RIGHT - X_SOL - 60) if note else ['']
        w.y += 18
        if w.y + LEAD * (len(lines) - 1) > BOTTOM:
            w.new_page()
        w.text(X_SOL, w.y, '%d %s %s' % (n, a, lines[0]), 'Arial-R')
        for s in lines[1:]:
            w.y += LEAD
            w.text(X_SOL + 60, w.y, s, 'Arial-R')
    w.save()


def check(doc, pdf_path):
    """Lee el PDF generado con parse_pdfs y lo compara con la transcripción."""
    import parse_pdfs
    test, problems, _ = parse_pdfs.parse_pdf(pdf_path, os.path.relpath(pdf_path, ROOT))
    errs = list(problems)
    if test['title'] != doc['title']:
        errs.append('título leído: %r' % test['title'])
    if test['subtitle'] != doc['subtitle']:
        errs.append('subtítulo leído: %r' % test['subtitle'])
    sols = {n: (a, note) for n, a, note in doc['solutions']}
    got, want = test['items'], doc['items']
    if len(got) != len(want):
        errs.append('%d elementos leídos, %d en la transcripción' % (len(got), len(want)))
    for g, e in zip(got, want):
        if g['type'] != e['type']:
            errs.append('elemento %s leído como %s' % (e.get('n', 'contexto'), g['type']))
            break
        if e['type'] == 'context':
            if g['paragraphs'] != e['paragraphs']:
                errs.append('enunciado antes de un elemento distinto: %r' % g['paragraphs'][:1])
            continue
        n = e['n']
        if (g['text'], [o['text'] for o in g['options']]) != (e['text'], [o['text'] for o in e['options']]):
            errs.append('P%d no coincide' % n)
        if g['answer'] != (sols[n][0] if sols[n][0] == 'X' else sols[n][0]) or g['explanation'] != sols[n][1]:
            errs.append('solución %d no coincide: %r %r' % (n, g['answer'], g['explanation']))
    return errs


def main(paths):
    register_fonts()
    if not paths:
        paths = sorted(glob.glob(os.path.join(ROOT, 'content', '**', '*.txt'), recursive=True))
    failed = False
    for path in paths:
        rel = os.path.relpath(path, ROOT)
        try:
            doc = read_txt(path)
        except ValueError as e:
            print('ERROR  %s' % e)
            failed = True
            continue
        out = re.sub(r'\.txt$', '.pdf', path)
        render(doc, out)
        errs = check(doc, out)
        nq = sum(1 for i in doc['items'] if i['type'] == 'question')
        print('%s %3d preguntas  %s' % ('OK   ' if not errs else 'AVISO', nq, rel))
        for e in errs[:10]:
            print('         - ' + e)
        failed = failed or bool(errs)
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main(sys.argv[1:])
