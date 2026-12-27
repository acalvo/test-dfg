#!/usr/bin/env python3
"""
Genera las carpetas **Generados** del menú (DFG/Generados y GV/Generados): tests redactados a partir de lo resaltado
(negrita o subrayado de color) en el resumen de `resumen/` (no se publica).

Cada test se escribe en un único fichero fuente, con las preguntas, la respuesta y la
explicación de cada opción juntas:

    extra/generados/<DFG|GV>/<Tema>/<Test>.txt

y este script lo separa en los dos formatos que ya usa el resto de la web:

    content/<DFG|GV>/Generados/<Tema>/<Test>.txt   transcripción (formato de tools/txt_a_pdf.py)
    content/<DFG|GV>/Generados/<Tema>/<Test>.pdf   PDF que lee tools/parse_pdfs.py
    extra/explicaciones/<id>.txt                   explicaciones por opción (tools/add_extras.py)

Uso:
    .venv/bin/python tools/generados.py     # todos los ficheros de extra/generados
    .venv/bin/python tools/generados.py extra/generados/GV/<Tema>/<Test>.txt    # solo esos
    .venv/bin/python tools/parse_pdfs.py    # después, como siempre

Formato del fichero fuente (UTF-8):

    # comentario (se ignora)
    TÍTULO: TEMA 9 - NORMA FORAL 6/2005 - TEST 1
    SUBTÍTULO: Juntas Generales (arts. 1-14)
    > Párrafo del enunciado de un supuesto práctico (opcional; cada línea «>» es un párrafo).
    1.- Enunciado de la pregunta
    a) Opción a || Por qué es correcta o incorrecta.
    *b) Opción b || La correcta va marcada con un asterisco.
    c) Opción c || ...

  - Las preguntas van numeradas desde 1, sin saltos, y cada una tiene exactamente una
    opción marcada con «*».
  - El enunciado de un supuesto vale para las preguntas que lo siguen, hasta el próximo.
  - Las explicaciones se basan solo en el resumen; el fichero de explicaciones generado
    se sobrescribe cada vez, así que se corrigen en el fichero fuente.
"""
import glob
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rutas  # noqa: E402
SRC = os.path.join(ROOT, 'extra', 'generados')
CATEGORY = 'Generados'
ORGS = ('DFG', 'GV')  # primer nivel de extra/generados y de content

RE_Q = re.compile(r'^(\d+)\.-\s*(.+)$')
RE_O = re.compile(r'^(\*?)([a-h])\)\s*(.+?)\s*\|\|\s*(.+)$')


def nfc(s):
    return unicodedata.normalize('NFC', s)


def read_source(path):
    """Devuelve (cabecera, preguntas) o lanza ValueError."""
    head, qs, q, ctx = [], [], None, []
    with open(path, encoding='utf-8') as fh:
        for ln, raw in enumerate(fh, 1):
            line = nfc(raw.strip())
            where = '%s:%d' % (os.path.relpath(path, ROOT), ln)
            if not line or line.startswith('#'):
                continue
            if line.startswith(('TÍTULO:', 'SUBTÍTULO:')):
                head.append(line)
                continue
            if line.startswith('>'):
                ctx.append(line[1:].strip())
                q = None
                continue
            m = RE_Q.match(line)
            if m:
                q = {'n': int(m.group(1)), 'text': m.group(2), 'options': [], 'answer': None,
                     'context': ctx}
                ctx = []
                qs.append(q)
                if q['n'] != len(qs):
                    raise ValueError('%s: pregunta %d donde se esperaba la %d' % (where, q['n'], len(qs)))
                continue
            m = RE_O.match(line)
            if m and q is not None:
                star, letter, text, expl = m.groups()
                want = chr(ord('a') + len(q['options']))
                if letter != want:
                    raise ValueError('%s: se esperaba la opción %s)' % (where, want))
                q['options'].append((letter, text, expl))
                if star:
                    if q['answer']:
                        raise ValueError('%s: la pregunta %d tiene dos respuestas' % (where, q['n']))
                    q['answer'] = letter
                continue
            raise ValueError('%s: línea no reconocida: %r' % (where, line))
    for q in qs:
        if not q['answer']:
            raise ValueError('%s: la pregunta %d no tiene opción marcada con *' % (path, q['n']))
        if len(q['options']) < 2:
            raise ValueError('%s: la pregunta %d tiene menos de dos opciones' % (path, q['n']))
    if not qs:
        raise ValueError('%s: no tiene preguntas' % path)
    if ctx:
        raise ValueError('%s: hay un enunciado sin preguntas al final' % path)
    return head, qs


def main(paths):
    import txt_a_pdf
    sources = [os.path.abspath(p) for p in paths] or \
        sorted(glob.glob(os.path.join(SRC, '**', '*.txt'), recursive=True))
    if not sources:
        print('No hay ficheros en %s' % os.path.relpath(SRC, ROOT))
        return
    written, failed = [], False
    for src in sources:
        rel = nfc(os.path.relpath(src, SRC)).replace(os.sep, '/')
        org, _, sub = rel.partition('/')
        if org not in ORGS or not sub:
            print('ERROR  %s: tiene que estar en extra/generados/DFG/ o extra/generados/GV/' % rel)
            failed = True
            continue
        try:
            head, qs = read_source(src)
        except ValueError as e:
            print('ERROR  %s' % e)
            failed = True
            continue
        pdf_rel = '%s/%s/%s' % (org, CATEGORY, re.sub(r'\.txt$', '.pdf', sub))
        txt = os.path.join(ROOT, 'content', re.sub(r'\.pdf$', '.txt', pdf_rel))
        os.makedirs(os.path.dirname(txt), exist_ok=True)
        lines = ['# Generado por tools/generados.py desde extra/generados/%s: no editar aquí.' % rel]
        lines += head + ['']
        for q in qs:
            lines += ['> ' + p for p in q['context']]
            lines.append('%d.- %s' % (q['n'], q['text']))
            lines += ['%s) %s' % (l, t) for l, t, _ in q['options']]
            lines.append('')
        lines.append('SOLUCIONES')
        lines += ['%d %s' % (q['n'], q['answer']) for q in qs]
        with open(txt, 'w', encoding='utf-8') as fh:
            fh.write('\n'.join(lines) + '\n')
        # Mismo id que le dará tools/parse_pdfs.py (ruta del PDF dentro de content/)
        tid = rutas.test_id(pdf_rel)
        ex = ['// %s (%s)' % (os.path.splitext(os.path.basename(rel))[0], os.path.dirname(pdf_rel)),
              '// Generado por tools/generados.py desde extra/generados/%s: no editar aquí.' % rel]
        for q in qs:
            ex.append('@%d' % q['n'])
            ex += ['%s) %s' % (l, e) for l, _, e in q['options']]
        with open(os.path.join(ROOT, 'extra', 'explicaciones', tid + '.txt'), 'w', encoding='utf-8') as fh:
            fh.write('\n'.join(ex) + '\n')
        written.append(txt)
    # Quita los generados cuyo fichero fuente ya no existe (solo si se han procesado todos)
    keep = set(os.path.normcase(p) for p in written)
    olds = []
    for org in ORGS if not paths else ():
        olds += glob.glob(os.path.join(ROOT, 'content', org, CATEGORY, '**', '*.txt'), recursive=True)
    for old in olds:
        if os.path.normcase(old) not in keep and not failed:
            pdf = re.sub(r'\.txt$', '.pdf', old)
            print('Quitado %s (ya no está en extra/generados)' % os.path.relpath(old, ROOT))
            os.remove(old)
            if os.path.exists(pdf):
                os.remove(pdf)
            rel_old = os.path.relpath(pdf, os.path.join(ROOT, 'content')).replace(os.sep, '/')
            ex_old = os.path.join(ROOT, 'extra', 'explicaciones', rutas.test_id(rel_old) + '.txt')
            if os.path.exists(ex_old):
                os.remove(ex_old)
    if written:
        try:
            txt_a_pdf.main(written)
        except SystemExit as e:
            failed = failed or bool(e.code)
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main(sys.argv[1:])
