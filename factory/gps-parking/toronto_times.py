"""Reads the times and longest stays of Toronto's parking by-law (Municipal Code chapter 950) into the rules of parking.js.
when("8:00 a.m. to 6:00 p.m., Mon. to Fri., except public holidays") → [(hours, days, (first, last)), ...], [] for a time that is over, None when a word is
not understood: the caller then says "read the sign". Nothing is guessed."""
import re, time
D = dict(mon=0, tue=1, wed=2, thu=3, fri=4, sat=5, sun=6); M = dict(jan=1, feb=2, mar=3, apr=4, may=5, jun=6, jul=7, aug=8, sep=9, oct=10, nov=11, dec=12); LAST = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; ALL = 127
DAY = r'(?:mon|tue|wed|thu|fri|sat|sun)'; MON = r'(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)'; T = r'(\d{1,2})(?::(\d\d))? ?(am|pm|noon|midnight)'
def clean(s):
    s = ' ' + s.lower().replace('\u2019', "'").replace('\u2013', '-').replace('\xa0', ' ') + ' '
    s = re.sub(r'([ap])\.? ?m\b\.?', r'\1m', s); s = re.sub(r'\b(mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?\b\.?', lambda m: m[1][:3], s)
    s = re.sub(r'\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?', lambda m: m[1][:3], s)
    s = re.sub(r'\b(\d+)(?:st|nd|rd|th)\b', r'\1', s); s = re.sub(r'\bfirst day\b', '1 day', s); s = re.sub(r'\bof the (?:next )?following (day|year)|\bof the next (day|year)|\bof one (day|year)|\bof the same year|\bnext day', ' ', s)
    s = re.sub(r'12:00 (?:am )?midnight|\bmidnight\b(?<!12 midnight)', '12:00 midnight', s) if 'midnight' in s else s; s = re.sub(r'(?:12:00 )+12:00', '12:00', s); s = re.sub(r'12:00 (?:pm )?noon|(?<!\d )\bnoon\b', '12:00 noon', s); s = re.sub(r'(?:12:00 )+12:00', '12:00', s)
    s = re.sub(r'\bfrom and including\b', 'from', s); s = re.sub(r'\bto and including\b', 'to', s); return re.sub(r'\s+', ' ', re.sub(r'\binclusive\b|\bof each month\b|\bof every month\b|\beach month\b|\bon\b|\bfrom\b|\bbetween\b', ' ', s)).strip(' .,;')
def clock(h, m, x):
    h = int(h) % 12 + 12 * (x == 'pm'); h = 12 if x == 'noon' else 0 if x == 'midnight' else h; return h * 60 + int(m or 0)
def days(s): # "mon to fri", "sat, sun", "mon, wed and fri" → bits, or None
    b = 0
    for q in re.split(r'\s*(?:,|and|&)\s*', s.strip(' ,')):
        if not q: continue
        m = re.fullmatch(f'({DAY})(?: ?(?:to|-) ?({DAY}))?', q)
        if not m: return None
        i = D[m[1]]
        while True:
            b |= 1 << i
            if not m[2] or i == D[m[2]]: break
            i = (i + 1) % 7
    return b
def one(s): # one part between semicolons
    s = s.strip(' ,.'); hol = 'public holiday' in s; s = re.sub(r'[ ,]*\(?(?:except|excluding|excepting) (?:for )?(?:on )?(?:statutory |public )(?:and school )?holidays?\)?', '', s); s = re.sub(r',? ?(?:and|or|,) ?public holidays?', '', s)
    y = [int(q) for q in re.findall(r'\b((?:19|20)\d\d)\b', s)]
    if y: return [] if max(y) < time.localtime().tm_year else None # a fixed time that is over
    s = re.sub(r' ?\([^()]*(?:car-?share|bus|bicycle|taxi|delivery|ttc|streetcar)[^()]* excepted\)', '', s) # they may, other cars may not
    if re.search(r'excepted|only|vehicles|permit|school|parking', s): return None
    spans, month = [(101, 1231)], None
    m = re.search(rf',? ?({MON}) (\d+) ?(?:to|-) ?({MON}) (\d+)$', s)
    if m: spans = [(M[m[1]] * 100 + int(m[2]), M[m[3]] * 100 + int(m[4]))]; s = s[:m.start()].strip(' ,')
    m = re.fullmatch(rf'({MON}(?:(?:, ?| and |, and ){MON})+)', s)
    if m and spans == [(101, 1231)]: return [(((0, 1440),), ALL, (M[q] * 100 + 1, M[q] * 100 + LAST[M[q]])) for q in re.findall(MON, s)]
    m = re.search(r',? ?(?:the )?(\d+) day(?: to| -) (?:the )?(\d+|last)(?: day)?', s)
    if m: # half a month at a time
        a, b = int(m[1]), m[2]; s = (s[:m.start()] + s[m.end():]).strip(' ,'); f, l = spans[0]; out = []
        for k in range(1, 13):
            x, y = k * 100 + a, k * 100 + (LAST[k] if b == 'last' else min(int(b), LAST[k]))
            if f <= l and x >= f and y <= l + (1 if l % 100 == 30 else 0): out.append((x, min(y, l) if y // 100 == l // 100 else y))
            elif f > l: return None
        spans = out
    if s in ('', 'anytime', 'any time', 'at anytime', 'at any time', 'at all times'): return [(((0, 1440),), ALL, q) for q in spans]
    # groups of hours, each followed by its days
    out, pos, hours = [], 0, []
    tok = re.compile(rf'{T} ?(?:to|-) ?{T}|(anytime|any time)|({DAY}(?:(?: ?(?:to|-) ?| ?, ?(?:and )?| and | & ){DAY})*)|([ ,&]|and)+')
    while pos < len(s):
        m = tok.match(s, pos)
        if not m or m.end() == pos: return None
        pos = m.end()
        if m[1]:
            a, b = clock(*m.group(1, 2, 3)), clock(*m.group(4, 5, 6)); b = b or 1440
            if a == b: return None
            if out and not hours and out[-1][0] == 'days': pass
            hours.append(('h', (a, b)))
        elif m[7]: hours.append(('h', (0, 1440)))
        elif m[8]:
            d = days(m[8])
            if d is None: return None
            if not hours:
                if out: return None
                hours = [('h', (0, 1440))] if not re.search(T, s[pos:]) else [];
                if not hours: return None
            out.append((tuple(sorted(h[1] for h in hours)), d)); hours = []
    if hours:
        if out: return None
        out.append((tuple(sorted(h[1] for h in hours)), ALL))
    return [(h, d, q) for h, d in out for q in spans]
def when(s):
    s = clean(s); s = re.sub(r'\s*;\s*(?:and )?', ';', s); r = []
    tail = re.search(rf',? ?({MON} \d+ ?(?:to|-) ?{MON} \d+)$', s) # the season at the end counts for every part
    for q in s.split(';'):
        if not q.strip(): continue
        x = one(q + (', ' + tail[1] if tail and ';' in s and not re.search(rf'{MON} \d+$', q) else ''))
        if x is None: return None
        r += x
    return r
def most(s): # "1 hour", "30 mins.", "2 1/2 hours" → minutes, or None
    m = re.fullmatch(r'\s*(\d+)(?: ?(1/2))?(?:\.(\d+))? *(hours?|hrs?\.?|minutes?|mins?\.?)\s*', s or '', re.I)
    if not m: return None
    v = int(m[1]) + (.5 if m[2] else 0) + (float('0.' + m[3]) if m[3] else 0); return round(v * 60) if m[4][0].lower() == 'h' else round(v)
