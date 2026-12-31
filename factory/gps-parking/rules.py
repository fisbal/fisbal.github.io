"""Reads the words of Montréal's parking signs ("\\P 8h30-11h30 MARDI 1 AVRIL AU 1 DEC EXCEPTE S3R") into rules.
A rule: (kind, minutes, ((from, to), ...), days, (first day of the year, last day), except)
kind A no stopping, P no parking, L time limit (minutes), $ parking meter, X not understood: never guessed, always shown as "read the sign".
days = 7 bits, Monday first. Dates = month * 100 + day. except: '' nobody, S residents with a sticker, H disabled permit, E electric car charging,
D deliveries, O someone else (taxis, police, buses...)."""
import re, unicodedata
DAY = [('LUN', 0), ('MAR', 1), ('MER', 2), ('JEU', 3), ('VEN', 4), ('SAM', 5), ('DIM', 6)]
D = r'(?:LUNDI|MARDI|MERCREDI|JEUDI|VENDREDI|SAMEDI|DIMANCHE|LUN|MAR|MER|JEU|VEN|SAM|DIM)S?'
MON = {'JANVIER': 1, 'JANV': 1, 'JAN': 1, 'FEVRIER': 2, 'FEV': 2, 'MARS': 3, 'AVRIL': 4, 'AVR': 4, 'MAI': 5, 'JUIN': 6, 'JUILLET': 7, 'JUIL': 7, 'AOUT': 8, 'SEPTEMBRE': 9, 'SEPT': 9, 'OCTOBRE': 10, 'OCT': 10, 'NOVEMBRE': 11, 'NOV': 11, 'DECEMBRE': 12, 'DEC': 12}
M = '(' + '|'.join(sorted(MON, key=len, reverse=True)) + ')'
LAST = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
ALLDAY, ALLWEEK, ALLYEAR = ((0, 1440),), 127, (101, 1231)

def plain(s):
    s = unicodedata.normalize('NFD', s or ''); s = ''.join(c for c in s if not unicodedata.combining(c))
    return re.sub(r'\s+', ' ', s.upper().replace('.', ' ').replace(',', ' ').replace('–', '-')).strip()

def parse(text):
    s = plain(text); x = ('X', 0, ALLDAY, ALLWEEK, ALLYEAR, '')
    if re.search(r'PARCOMETRE|TARIF|PAYANT|PARCOJOUR|HORODATEUR', s): return [('$', 0, ALLDAY, ALLWEEK, ALLYEAR, '')]
    if s.startswith('PANONCEAU'): return [] # only softens the sign above it, which counts in full
    m = re.match(r'\\*\s*([AP])\b', s); bar = s.startswith('\\')
    if not m: return [x]
    if not bar and m[1] == 'A': return [x]
    kind, r = m[1] if bar else 'L', s[m.end():]
    r = re.sub(r'\((?:TEMPORAIRE|PANNEAU|FLEXIBLE)[^)]*\)|AVEC REMORQUAGE|REMORQUAGE|DES? (?:2|DEUX) COTES|(?:2|DEUX) COTES|\(2 SECTEURS\)', ' ', r)
    if re.search(r'ENTRETIEN|FLEXIBLE|PERMIS SECTEUR|PAIR|DENEIGE|NEIGE|SIGNAL|PANONCEAU|GYROPHARE|CONGE|FERIE|EVENEMENT|MATCH|MARCHE', s): return [x]
    exc = ''
    for k, w in (('S', r'S3R|SRRR|VIGNETTE|RESIDENT|DETENTEUR'), ('H', r'HANDICAP'), ('E', r'ELECTRIQUE|RECHARGE'), ('D', r'LIVRAISON|\bLIV\b|DEBARCADERE')):
        if re.search(w, r): exc = k; break
    who = re.search(r'EXCEPT|RESERV|SEULEMENT|AUTOBUS|TAXI|POLICE|POMPIER|URGENCE|HOTEL|GARDERIE|VEHICULE|CORPS|MINIBUS|AUTOCAR|MOTO|VELO|DIPLOMAT|CONSUL|AMBULANCE|PERSONNEL|VISITEUR|CLIENT|LIBRE SERVICE|AUTO-?PARTAGE|PICTO', r)
    if re.search(r'AUX CAMIONS|REMORQUES|CAMIONS? (?:DE )?PLUS|POIDS LOURD', r): return [] # says nothing to a car
    if who and not exc: exc = 'O'
    # what follows "except" only names people, once times and days are read; times there would change the sense
    if re.search(rf'EXCEPTE?S?\s+(?:DE\s+)?(?:\d|{D}\b)', re.sub(r'S3R|3R', 'SR', r)): return [x] # "except 9h-17h": the other way round
    r = re.sub(r"JOURS? D'?\s*ECOLE|JOURS? SCOLAIRES?|\bECOLE\b", ' ', r) # taken as every day: never says yes by mistake
    head, _, tail = r.partition('EXCEPT')
    if re.search(r'\d+\s*H', tail) and re.search(r'\d+\s*H', head): return [x]
    mins = 0
    if kind == 'L':
        q = re.match(r'\s*(\d+)\s*(MIN(?:UTES?)?|H(?:EURES?)?)\b(?!\s*\d*\s*-)', r)
        if not q: return [x]
        mins = int(q[1]) * (1 if q[2][0] == 'M' else 60); r = r[q.end():]
        if not 0 < mins <= 1440: return [x]
    # dates
    r = re.sub(r'\b1\s*ER\b', '1', r); year, n = ALLYEAR, 0
    q = re.search(rf'(\d{{1,2}})\s*{M}\s*(?:AU|A|-|ET)?\s*(\d{{1,2}})\s*{M}\b', r)
    if q and int(q[3]) <= 31 and 0 < int(q[1]) <= 31: year = (MON[q[2]] * 100 + int(q[1]), MON[q[4]] * 100 + int(q[3])); r = r[:q.start()] + ' ' + r[q.end():]
    else:
        q = re.search(rf'\b{M}\s*(?:AU|A|-)\s*{M}\b', r)
        if q: year = (MON[q[1]] * 100 + 1, MON[q[2]] * 100 + LAST[MON[q[2]]]); r = r[:q.start()] + ' ' + r[q.end():]
    # hours and days, in the order they are written: "9h-18h LUN MAR 9h-21h JEU VEN" is two rules
    H = r'(\d{1,2})\s*H\s*(\d{2})?'
    r = re.sub(r'(?<![\dH])(\d{1,2})\s*-\s*(\d{1,2})\s*H', r'\1H-\2H', r); r = re.sub(r'\bMINUIT\b', '24H', r); r = re.sub(r'\bMIDI\b', '12H', r)
    tok = []; i = lambda w: next(k for n, k in DAY if w.startswith(n))
    for q in re.finditer(rf'{H}\s*(?:-|A|AU|@)\s*{H}|({D})\s*(?:-|A|AU)\s*({D})(?!\w)|({D})(?!\w)', r):
        if q[1]:
            a, b = int(q[1]) * 60 + int(q[2] or 0), int(q[3]) * 60 + int(q[4] or 0); a = 0 if a == 1440 else a
            if a > 1440 or b > 1440 or a == b: return [x]
            tok.append(('T', (a, b)))
        elif q[5]: tok.append(('D', sum(1 << ((i(q[5]) + k) % 7) for k in range((i(q[6]) - i(q[5])) % 7 + 1))))
        else: tok.append(('D', 1 << i(q[7])))
    r = re.sub(rf'{H}\s*(?:-|A|AU|@)\s*{H}|({D})\s*(?:-|A|AU)\s*({D})(?!\w)|({D})(?!\w)', ' # ', r)
    sets = []
    for k, v in tok:
        if not sets or (k == 'T' and sets[-1][1] and sets[-1][0]): sets.append([[], 0])
        if k == 'T': sets[-1][0].append(v)
        else: sets[-1][1] |= v
    if len(sets) > 1 and (tok[0][0] == 'D' or not sets[-1][1]): return [x] # days written first, or left open at the end: not guessed
    if tok and tok[0][0] == 'D' and sum(k == 'T' for k, _ in tok) > 1 and [k for k, _ in tok] != sorted(k for k, _ in tok): return [x]
    if re.search(r'\d', re.sub(r'S3R|SECTEURS? ?\d*|3R|\(\d SECTEURS\)', '', r)): return [x] # a number that was not understood
    left = re.sub(r'#|EN TOUT TEMPS|TOUT TEMPS|\b(?:ET|A|AU|DE|LE|LES|TOUS|JOURS|OU|-)\b|[()/-]', ' ', r).strip()
    if left and not exc: return [x]
    if kind == 'L' and exc and exc != 'S': kind, mins = 'P', 0 # 'P 15 min, day care only': not for others
    return [(kind, mins, tuple(sorted(t)) or ALLDAY, d or ALLWEEK, year, exc) for t, d in sets or [[(), 0]]]
