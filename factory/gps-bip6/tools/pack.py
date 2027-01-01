"""Takes the Bip 6 package out of what zeus built and makes it one the Zepp app installs from a QR code.
python3 tools/pack.py <file.zab> <out folder> <name> <address of the out folder, without https://>"""
import io, json, sys, zipfile
import qrcode
zab, out, name, base = sys.argv[1:]

def copy(data, change):
    o = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as a, zipfile.ZipFile(o, 'w') as b:
        for i in a.infolist():
            z = zipfile.ZipInfo(i.filename, i.date_time); z.compress_type = i.compress_type; z.external_attr = i.external_attr; z.create_system = i.create_system
            b.writestr(z, change(i.filename, a.read(i)))
    return o.getvalue()

def preview(n, d):  # the scanner takes preview packages only, and those end after two days unless told otherwise
    if n != 'app.json': return d
    j = json.loads(d); j.setdefault('packageInfo', {}).update(mode='preview', expiredTime=2147483647)
    return json.dumps(j, ensure_ascii=False, separators=(',', ':')).encode()

with zipfile.ZipFile(zab) as z:
    zpks = [n for n in z.namelist() if n.endswith('.zpk')]
    assert len(zpks) == 1, zpks
    data = copy(z.read(zpks[0]), lambda n, d: copy(d, preview) if n.endswith('.zip') else d)
open(f'{out}/{name}.zpk', 'wb').write(data)
url = f'zpkd1://{base}/{name}.zpk'
qrcode.make(url, box_size=14, border=4, error_correction=qrcode.constants.ERROR_CORRECT_M).save(f'{out}/{name}-qr.png')
print(url, len(data))
