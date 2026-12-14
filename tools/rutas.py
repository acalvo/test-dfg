"""
Identificadores de los tests a partir de la ruta de su PDF dentro de `content/`.

El id de un test son los 10 primeros caracteres del SHA-1 de la ruta del PDF, y de él
dependen las preguntas falladas, el historial de respuestas (hoja de Google) y los
ficheros de explicaciones (`extra/explicaciones/<id>.txt`).

En diciembre de 2026 `content/` se reorganizó en dos carpetas, DFG/ y GV/. Para que los
ids no cambiasen, el hash se sigue calculando con la ruta que tenía cada PDF antes:

    DFG/Exámenes/...                       -> Exámenes/DFG OPES/...
    GV/Exámenes/...                        -> Exámenes/GV OPES/...
    GV/Generados/Simulacros de examen/...  -> Generados/Simulacros de examen GV/...
    DFG/...  (lo demás: Batería, Test...)  -> ...  (sin el DFG/ inicial)

Las rutas que no encajan (p. ej. una carpeta nueva dentro de GV/) se usan tal cual. La
correspondencia es biyectiva, así que dos PDFs nunca comparten id.
"""

import hashlib
import unicodedata

RUTAS_ANTERIORES = (
    ('DFG/Exámenes/', 'Exámenes/DFG OPES/'),
    ('GV/Exámenes/', 'Exámenes/GV OPES/'),
    ('GV/Generados/Simulacros de examen/', 'Generados/Simulacros de examen GV/'),
    ('DFG/', ''),
)


def ruta_para_id(rel):
    """Ruta (relativa a content/, con /) con la que se calcula el id."""
    rel = unicodedata.normalize('NFC', rel.replace('\\', '/'))
    for nueva, antigua in RUTAS_ANTERIORES:
        if rel.startswith(nueva):
            return antigua + rel[len(nueva):]
    return rel


def hash_id(key):
    return hashlib.sha1(key.encode('utf-8')).hexdigest()[:10]


def test_id(rel, sufijo=''):
    """Id del test del PDF `rel`; `sufijo` distingue varios tests de un PDF (p. ej. '#tema3')."""
    return hash_id(ruta_para_id(rel) + sufijo)
