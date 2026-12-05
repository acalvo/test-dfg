#!/usr/bin/env python3
"""
Convierte los PDFs de `content/` en `build/preguntas.json`, el fichero que se
importa a la hoja de Google desde la pantalla "Administración" de la web.

Uso:
    python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt
    .venv/bin/python tools/parse_pdfs.py            # content/ -> build/preguntas.json

Se basa en la maquetación de los PDFs:
  * Enunciados y textos de los supuestos: margen izquierdo (x ~ 77).
  * Opciones "a) ..." sangradas (x ~ 85); sus líneas de continuación más (x ~ 102).
  * Última página: "SOLUCIONES" en alguno de estos formatos:
      "1. a 2. c 3. b ..."                      (rejilla)
      "Pregunta Respuesta Artículo" + "1 c Art. 5.7"   (tabla con fundamento)
      "1.- Sí hay abstención."                  (respuesta abierta Sí/No)

La batería oficial de la DFG ("CONJUNTO DE PREGUNTAS", bilingüe) tiene otro formato:
ver parse_bateria(). Solo se usa la columna en castellano y se crea una carpeta con
un test por tema.
"""
import hashlib
import json
import os
import re
import sys
import unicodedata

import pdfplumber

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import add_extras  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LEFT_MAX = 82  # x0 por debajo de esto = margen izquierdo (enunciado / contexto)

RE_QUESTION = re.compile(r'^(\d+)\s*\.\s*-\s*(.*)$')
RE_RESERVE = re.compile(r'^RESERVA\s*(\d*)\s*\.?\s*-\s*(.*)$')
MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
          'septiembre', 'octubre', 'noviembre', 'diciembre']
RE_OPTION = re.compile(r'^([a-h])\s*\)\s*(.*)$')
RE_FOOTER = re.compile(r'opebide\.com|^\s*\d+\s*$')
RE_COPYRIGHT = re.compile(r'Todos los derechos reservados')


def natural_key(s):
    s = unicodedata.normalize('NFC', s)
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r'(\d+)', s)]


def clean(s):
    s = re.sub(r'\*{2,}', '', s)          # restos de negrita "****texto****"
    s = s.replace(' ', ' ')
    s = re.sub(r'[ \t]+', ' ', s)
    return s.strip()


def join(a, b):
    if not a:
        return b
    return a + ' ' + b


def calendar_marker(page, lines, hi):
    """Calendario mensual dibujado como tabla (cabecera "Lu. Ma. Mi. ..." en lines[hi]).

    Devuelve (marcador, indice_ultima_linea). El marcador es texto legible que la web
    dibuja como calendario:  "[calendario] 2026-03; 2026-04 festivos 2,3,28"
    Los festivos son las celdas rellenas de color (no gris) de la tabla original.
    """
    month_words = re.findall(r'([a-záéíóú]+)\s+(\d{4})', lines[hi - 1]['text'].lower())
    months = [(int(y), MONTHS.index(m) + 1) for m, y in month_words]
    head = lines[hi]
    starts = sorted(w['x0'] for w in page.extract_words()
                    if w['text'] == 'Lu.' and abs(w['top'] - head['top']) < 5)
    end = hi + 1
    while end < len(lines) and re.match(r'^[\d\s]+$', lines[end]['text']):
        end += 1
    bottom = lines[end - 1]['bottom']
    holidays = [set() for _ in months]
    for r in page.rects:
        col = r.get('non_stroking_color')
        if not r.get('fill') or not isinstance(col, (tuple, list)) or len(col) != 3:
            continue
        if not (col[0] > 0.9 and col[2] < 0.8):        # amarillo = festivo
            continue
        if r['top'] < head['bottom'] or r['top'] > bottom:
            continue
        digits = ''.join(c['text'] for c in page.chars
                         if r['x0'] - 1 <= (c['x0'] + c['x1']) / 2 <= r['x1'] + 1
                         and r['top'] - 1 <= (c['top'] + c['bottom']) / 2 <= r['bottom'] + 1
                         and c['text'].isdigit())
        block = max([i for i, x in enumerate(starts) if x <= r['x0'] + 2] or [0])
        if digits and block < len(holidays):
            holidays[block].add(int(digits))
    parts = []
    for (y, m), hol in zip(months, holidays):
        part = '%04d-%02d' % (y, m)
        if hol:
            part += ' festivos ' + ','.join(str(d) for d in sorted(hol))
        parts.append(part)
    return '[calendario] ' + '; '.join(parts), end - 1


def read_lines(pdf):
    """Devuelve (lineas_cabecera, lineas_cuerpo, lineas_soluciones)."""
    header, body, sols = [], [], []
    in_header, in_sols = True, False
    for pno, page in enumerate(pdf.pages):
        h = page.height
        lines = page.extract_text_lines(return_chars=True)
        skip_to = -1
        for li, ln in enumerate(lines):
            if li <= skip_to:
                continue
            if li + 1 < len(lines) and lines[li + 1]['text'].startswith('Lu. Ma. Mi.'):
                marker, skip_to = calendar_marker(page, lines, li + 1)
                body.append({'text': marker, 'x0': 0, 'top': ln['top'], 'page': pno,
                             'bold': True, 'italic': False, 'new_par': True})
                continue
            text = clean(ln['text'])
            if not text:
                continue
            if RE_COPYRIGHT.search(text):
                continue
            if ln['top'] > h * 0.9 and RE_FOOTER.search(text):
                continue
            fonts = {}
            for c in ln['chars']:
                f = c['fontname'].split('+')[-1]
                fonts[f] = fonts.get(f, 0) + 1
            font = max(fonts, key=fonts.get)
            item = {
                'text': text, 'x0': ln['x0'], 'top': ln['top'], 'page': pno,
                'bold': 'Bold' in font, 'italic': 'Italic' in font,
            }
            if text == 'SOLUCIONES':
                in_sols = True
                continue
            if in_sols:
                sols.append(item)
            elif in_header and pno == 0 and ln['x0'] >= LEFT_MAX:
                header.append(item)
            else:
                in_header = False
                body.append(item)
    return header, body, sols


def parse_header(header):
    """Título (ley) y subtítulo (tema) a partir de las líneas centradas."""
    title, subtitle = [], []
    for it in header:
        t = it['text']
        if re.match(r'^\d{4}\.\d+$', t):           # "2026.1"
            continue
        if re.match(r'^([A-ZÁÉÍÓÚ] ){2,}', t + ' ') and t.replace(' ', '').isupper():
            continue                                 # "T E S T", "S U P U E S T O S"
        (subtitle if it['italic'] else title).append(t)
    return ' '.join(title), ' '.join(subtitle)


def parse_body(body):
    items = []           # en orden: {'type':'context'} / {'type':'question'}
    q = None             # pregunta en curso
    ctx = None           # bloque de contexto en curso
    expected = 1
    prev = None
    for it in body:
        t, x = it['text'], it['x0']
        left = x < LEFT_MAX
        mq = RE_QUESTION.match(t)
        mr = RE_RESERVE.match(t)
        if left and ((mq and int(mq.group(1)) == expected) or mr):
            if mq:
                n, qtext = expected, mq.group(2)
                expected += 1
            else:
                n, qtext = 'R' + mr.group(1), mr.group(2)
            q = {'type': 'question', 'n': n, 'text': qtext, 'options': []}
            items.append(q)
            ctx = None
            prev = it
            continue
        mo = RE_OPTION.match(t)
        if q is not None and not left and mo:
            letter = mo.group(1)
            want = chr(ord('a') + len(q['options']))
            if letter == want:
                q['options'].append({'letter': letter, 'text': mo.group(2)})
                prev = it
                continue
        closed = q is None or bool(q['options'])
        if closed and (left or it['bold']):
            # Texto que no es pregunta ni opción: enunciado del supuesto
            new_par = True
            if it.get('new_par') or (prev is not None and prev.get('new_par')):
                new_par = True
            elif ctx is not None and prev is not None:
                same_page = prev['page'] == it['page']
                gap = it['top'] - prev['top'] if same_page else 0
                ends = ctx['paragraphs'][-1].rstrip().endswith(('.', ':', '?', '…'))
                new_par = (same_page and gap > 20) or (not same_page and ends)
            if ctx is None:
                ctx = {'type': 'context', 'paragraphs': [t]}
                items.append(ctx)
            elif new_par:
                ctx['paragraphs'].append(t)
            else:
                ctx['paragraphs'][-1] = join(ctx['paragraphs'][-1], t)
            q = None  # la pregunta anterior queda cerrada
            prev = it
            continue
        if q is None:
            raise ValueError('Línea sin asignar: %r' % t)
        if q['options']:
            q['options'][-1]['text'] = join(q['options'][-1]['text'], t)
        else:
            q['text'] = join(q['text'], t)
        prev = it
    return items


def parse_solutions(sols):
    text_lines = [s['text'] for s in sols]
    answers = {}
    explanations = {}
    open_answers = {}
    table = bool(text_lines) and re.match(r'^Pregunta\s+Respuesta', text_lines[0])
    last = None
    for line in (text_lines[1:] if table else text_lines):
        m_open = re.match(r'^(\d+)\s*\.\s*-\s*(.+)$', line)
        if m_open:
            n = int(m_open.group(1))
            open_answers[n] = m_open.group(2).strip()
            last = ('open', n)
            continue
        if table:
            m = re.match(r'^(\d+)\s+([a-hA-HX])\b\s*(.*)$', line)
            if m:
                n = int(m.group(1))
                answers[n] = m.group(2).lower() if m.group(2) != 'X' else 'X'
                if m.group(3):
                    explanations[n] = m.group(3).strip()
                last = ('table', n)
                continue
            if last and last[0] == 'table':
                explanations[last[1]] = join(explanations.get(last[1], ''), line)
                continue
        found = re.findall(r'(\d+|R\d*)\s*\.\s*([a-hA-HX])\b', line)
        if found:
            for n, a in found:
                key = int(n) if n.isdigit() else n
                answers[key] = a.lower() if a != 'X' else 'X'
            continue
        if last and last[0] == 'open':
            open_answers[last[1]] = join(open_answers[last[1]], line)
            continue
        raise ValueError('Línea de soluciones no reconocida: %r' % line)
    return answers, explanations, open_answers


def yes_no_answer(text):
    """Convierte una solución abierta "Sí hay ... / No hay ..." en opción a/b."""
    t = text.strip().lower()
    if t.startswith('sí') or t.startswith('si '):
        return 'a'
    if t.startswith('no'):
        return 'b'
    return None


def parse_pdf(path, rel):
    with pdfplumber.open(path) as pdf:
        header, body, sols = read_lines(pdf)
    title, subtitle = parse_header(header)
    items = parse_body(body)
    answers, explanations, open_answers = parse_solutions(sols)
    questions = [i for i in items if i['type'] == 'question']
    problems = []

    if open_answers and not answers:
        # Supuestos de respuesta abierta Sí/No (p. ej. abstención y recusación)
        for q in questions:
            sol = open_answers.get(q['n'])
            letter = yes_no_answer(sol or '')
            if not q['options'] and letter:
                # Etiqueta de las opciones a partir del tipo de solución
                noun = re.sub(r'^(sí|si|no)\s+hay\s+(causa de\s+)?', '', sol, flags=re.I)
                noun = re.split(r'[\s.,(]', noun.strip())[0] or 'causa'
                q['options'] = [{'letter': 'a', 'text': 'Sí hay ' + noun},
                                {'letter': 'b', 'text': 'No hay ' + noun}]
                answers[q['n']] = letter
                explanations[q['n']] = sol
            else:
                problems.append('P%s: solución abierta no convertible: %r' % (q['n'], sol))
    for q in questions:
        a = answers.get(q['n'])
        if a is None:
            problems.append('P%s sin solución' % q['n'])
        elif a != 'X' and a not in [o['letter'] for o in q['options']]:
            problems.append('P%s: respuesta %r fuera de opciones' % (q['n'], a))
        if len(q['options']) < 2:
            problems.append('P%s con %d opciones' % (q['n'], len(q['options'])))
        q['answer'] = a
        q['explanation'] = explanations.get(q['n'], '')
    extra = sorted(set(answers) - set(q['n'] for q in questions), key=str)
    if extra:
        problems.append('Soluciones sin pregunta: %s' % extra)
    return {'title': title, 'subtitle': subtitle, 'items': items}, problems, len(questions)


# ---------------------------------------------------------------------------
# Batería de preguntas oficial de la DFG ("GALDERA-SORTA / CONJUNTO DE PREGUNTAS")
#
# Formato bilingüe a dos columnas: euskera a la izquierda (x < 295) y castellano a la
# derecha (x >= 296). Solo se usa el castellano. Índice de temas al principio
# ("1. Gaia / Tema 1" + descripción + "De la 1 a la 30") y plantilla de respuestas
# al final ("ERANTZUN ZUZENEN ZERRENDA": "1 B 2 A ..."). Las opciones son "A - texto".
# El PDF se convierte en una carpeta (con el nombre del PDF) con un test por tema;
# las preguntas conservan su número original.
# ---------------------------------------------------------------------------
BAT_MARK = 'CONJUNTO DE PREGUNTAS'
BAT_ES_X = 296
RE_BAT_RANGE = re.compile(r'\s*De la (\d+) a la (\d+)\s*')
RE_BAT_TEMA = re.compile(r'Gaia / Tema (\d+)')
RE_BAT_Q = re.compile(r'^(\d+)\s*\.\s*(.*)$')
RE_BAT_OPT = re.compile(r'^([A-D])\s*-\s*(.*)$')


def bjoin(a, b):
    """Como join, pero sin espacio tras un guion de final de línea ("contencioso-" + "administrativo")."""
    if a and a.endswith('-') and a[-2:-1].isalpha():
        return a + b
    return join(a, b)


def is_bateria(pdf):
    return BAT_MARK in (pdf.pages[0].extract_text() or '')


def parse_bateria(pdf):
    """Devuelve una lista de temas: {'n', 'first', 'last', 'desc', 'items', 'problems'}."""
    temas, questions, answers = [], [], {}
    cur_tema, in_es, in_answers = None, False, False
    q, expected = None, 1
    for page in pdf.pages:
        text = page.extract_text() or ''
        if 'ERANTZUN ZUZENEN ZERRENDA' in text or in_answers:
            in_answers = True
            for n, a in re.findall(r'\b(\d+)\s+([A-D])\b', text.split('ERANTZUN ZUZENEN ZERRENDA')[-1]):
                answers[int(n)] = a.lower()
            continue
        if RE_BAT_TEMA.search(text) or not questions and 'ÍNDICE' in text:
            # Páginas del índice
            in_es = False
            for ln in page.extract_text_lines():
                t = clean(ln['text'])
                mt = RE_BAT_TEMA.search(t)
                if mt:
                    cur_tema = {'n': int(mt.group(1)), 'desc': '', 'items': [], 'problems': []}
                    temas.append(cur_tema)
                    in_es = False
                    continue
                mr = RE_BAT_RANGE.search(t)
                if cur_tema is not None and mr:
                    cur_tema['first'], cur_tema['last'] = int(mr.group(1)), int(mr.group(2))
                    cur_tema['desc'] = RE_BAT_RANGE.sub(' ', t).strip()
                    in_es = True
                    continue
                if in_es and ln['top'] < page.height * 0.9 and not t.startswith(('ERANTZUN', 'Dokumentu')):
                    cur_tema['desc'] = join(cur_tema['desc'], t)
                else:
                    in_es = False
            continue
        if not temas:
            continue                                   # portada
        es = page.filter(lambda o: o.get('x0', 0) >= BAT_ES_X)
        for ln in es.extract_text_lines():
            if ln['top'] < 95 or ln['top'] > page.height * 0.93:
                continue                               # cabecera y pie de página
            t = clean(ln['text'])
            if not t:
                continue
            mq = RE_BAT_Q.match(t)
            # el número va en x ~ 300; el texto y sus continuaciones, en x >= 320
            if mq and int(mq.group(1)) == expected and ln['x0'] < BAT_ES_X + 14:
                q = {'type': 'question', 'n': expected, 'text': mq.group(2), 'options': []}
                questions.append(q)
                expected += 1
                continue
            mo = RE_BAT_OPT.match(t)
            if q is not None and mo and mo.group(1).lower() == chr(ord('a') + len(q['options'])):
                q['options'].append({'letter': mo.group(1).lower(), 'text': mo.group(2)})
                continue
            if q is None:
                raise ValueError('Línea sin asignar: %r' % t)
            if q['options']:
                q['options'][-1]['text'] = bjoin(q['options'][-1]['text'], t)
            else:
                q['text'] = bjoin(q['text'], t)
    if not temas:
        raise ValueError('No se ha encontrado el índice de temas')
    for q in questions:
        tema = None
        for tm in temas:
            if tm.get('first', 0) <= q['n'] <= tm.get('last', -1):
                tema = tm
        if tema is None:
            raise ValueError('P%d fuera de los temas del índice' % q['n'])
        q['answer'] = answers.get(q['n'])
        q['explanation'] = ''
        if q['answer'] is None:
            tema['problems'].append('P%d sin solución' % q['n'])
        elif q['answer'] not in [o['letter'] for o in q['options']]:
            tema['problems'].append('P%d: respuesta %r fuera de opciones' % (q['n'], q['answer']))
        if len(q['options']) != 4:
            tema['problems'].append('P%d con %d opciones' % (q['n'], len(q['options'])))
        tema['items'].append(q)
    for tm in temas:
        want = tm.get('last', -1) - tm.get('first', 0) + 1
        if len(tm['items']) != want:
            tm['problems'].append('%d preguntas, el índice dice %d' % (len(tm['items']), want))
    extra = sorted(set(answers) - set(q['n'] for q in questions))
    if extra:
        temas[-1]['problems'].append('Soluciones sin pregunta: %s' % extra)
    return temas


def load_tests(rel):
    """Lista de tests de un PDF: {'id', 'path', 'name', 'title', 'subtitle', 'items', 'problems'}."""
    folder, fname = os.path.split(rel)
    name = re.sub(r'\.pdf$', '', fname, flags=re.I)
    folder = folder.replace(os.sep, '/')
    test_id = hashlib.sha1(rel.encode('utf-8')).hexdigest()[:10]
    with pdfplumber.open(os.path.join(ROOT, 'content', rel)) as pdf:
        bateria = is_bateria(pdf)
        temas = parse_bateria(pdf) if bateria else None
    if not bateria:
        test, problems, _ = parse_pdf(os.path.join(ROOT, 'content', rel), rel)
        return [{'id': test_id, 'path': folder, 'name': name, 'title': test['title'],
                 'subtitle': test['subtitle'], 'items': test['items'], 'problems': problems}]
    path = (folder + '/' + name) if folder else name
    out = []
    for tm in temas:
        key = '%s#tema%d' % (rel, tm['n'])
        out.append({'id': hashlib.sha1(key.encode('utf-8')).hexdigest()[:10], 'path': path,
                    'name': 'Tema %d' % tm['n'],
                    'title': 'Preguntas %d a %d' % (tm.get('first', 0), tm.get('last', 0)),
                    'subtitle': tm['desc'], 'items': tm['items'], 'problems': tm['problems']})
    return out


def main():
    content = os.path.join(ROOT, 'content')
    out_dir = os.path.join(ROOT, 'build')
    os.makedirs(out_dir, exist_ok=True)
    pdfs = []
    for d, dirs, files in os.walk(content):
        for f in files:
            if f.lower().endswith('.pdf'):
                rel = os.path.relpath(os.path.join(d, f), content)
                pdfs.append(unicodedata.normalize('NFC', rel))
    pdfs.sort(key=lambda r: [natural_key(p) for p in r.split(os.sep)])

    rows = []
    total_q = 0
    n_tests = 0
    failed = False
    for rel in pdfs:
        try:
            tests = load_tests(rel)
        except Exception as e:  # noqa
            print('ERROR  %s: %s' % (rel, e))
            failed = True
            continue
        for test in tests:
            n_tests += 1
            total_q += emit_test(rows, test, rel if len(tests) == 1 else
                                 '%s · %s' % (rel, test['name']))

    rows = add_extras.apply(rows)  # explicaciones por opción (extra/explicaciones)
    out = os.path.join(out_dir, 'preguntas.json')
    with open(out, 'w', encoding='utf-8') as fh:
        json.dump({'version': 1, 'rows': rows}, fh, ensure_ascii=False, indent=0)
    print('\n%d tests, %d preguntas -> %s' % (n_tests, total_q, os.path.relpath(out, ROOT)))
    if failed:
        sys.exit(1)


def emit_test(rows, test, label):
    """Añade a rows las filas de un test (título, contextos y preguntas)."""
    test_id, path, name = test['id'], test['path'], test['name']
    nq = sum(1 for it in test['items'] if it['type'] == 'question')
    status = 'OK   ' if not test['problems'] else 'AVISO'
    print('%s %3d preguntas  %s' % (status, nq, label))
    for p in test['problems']:
        print('         - ' + p)
    rows.append({'id': test_id, 'path': path, 'test': name, 'order': 0,
                 'type': 'titulo', 'n': '', 'text': test['title'],
                 'options': test['subtitle'], 'answer': '', 'explanation': ''})
    ci = 0
    for order, it in enumerate(test['items'], 1):
        if it['type'] == 'context':
            ci += 1
            rows.append({'id': '%s-c%d' % (test_id, ci), 'path': path, 'test': name,
                         'order': order, 'type': 'contexto', 'n': '',
                         'text': '\n\n'.join(it['paragraphs']), 'options': '',
                         'answer': '', 'explanation': ''})
        elif it['type'] == 'question':
            rows.append({'id': '%s-%s' % (test_id, it['n']), 'path': path, 'test': name,
                         'order': order, 'type': 'pregunta', 'n': it['n'],
                         'text': it['text'],
                         'options': '\n'.join('%s) %s' % (o['letter'], o['text'])
                                              for o in it['options']),
                         'answer': it['answer'] or '', 'explanation': it['explanation']})
    return nq


if __name__ == '__main__':
    main()
