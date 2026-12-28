import os, re, subprocess, sys, time, xml.etree.ElementTree as ET
os.makedirs('shots', exist_ok=True)
PKG = 'mx.transport.app'
TRIP = '5eed0008-0000-4000-8000-000000000001'
def adb(*a, **k): return subprocess.run(['adb', *a], capture_output=True, text=True, **k).stdout
def sh(c): return adb('shell', c)
def nodes():
    for _ in range(8):
        sh('rm -f /sdcard/u.xml'); sh('uiautomator dump /sdcard/u.xml')
        x = adb('exec-out', 'cat', '/sdcard/u.xml')
        try: root = ET.fromstring(x)
        except ET.ParseError: time.sleep(1); continue
        out = []
        for n in root.iter('node'):
            b = list(map(int, re.findall(r'-?\d+', n.get('bounds'))))
            out.append(dict(t=n.get('text') or '', d=n.get('content-desc') or '', c=n.get('class'), r=n.get('resource-id') or '', b=b, on=n.get('enabled') == 'true', f=n.get('focused') == 'true'))
        return out
    return []
def match(n, pat): return re.fullmatch(pat, n['t'], re.S) or re.fullmatch(pat, n['d'], re.S)
def find(pat, ns=None): return next((n for n in reversed(ns if ns is not None else nodes()) if match(n, pat) and n['b'][3] > n['b'][1]), None)
def wait(pat, s=40, must=True):
    end = time.time() + s
    while time.time() < end:
        n = find(pat)
        if n: return n
        time.sleep(1)
    if must: shot('FALLO'); print('NOT FOUND', pat); print([(n['t'] or n['d']) for n in nodes() if n['t'] or n['d']]); sys.exit(1)
def tap(n): b = n['b']; sh(f'input tap {(b[0]+b[2])//2} {(b[1]+b[3])//2}'); time.sleep(1.5)
k = [0]
def shot(name):
    k[0] += 1
    with open(f'shots/{k[0]:02d}-{name}.png', 'wb') as f: f.write(subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True).stdout)
def swipe(up=True):
    a, b = (1500, 800) if up else (800, 1500)
    sh(f'input swipe 540 {a} 540 {b} 500'); time.sleep(1)
def scroll(pat, tries=14):
    for up in (True, False):
        for _ in range(tries):
            n = find(pat)
            if n and 250 < n['b'][1] < 1950: return n
            swipe(up)
    shot('FALLO'); print('NOT SCROLLED', pat); print([(n['t'] or n['d']) for n in nodes() if n['t'] or n['d']]); sys.exit(1)
def field(label, text):
    n = scroll(label) if label != 'Correo o teléfono' else wait(label)
    e = min((x for x in nodes() if x['c'].endswith('EditText') and x['b'][1] >= n['b'][1] - 60), key=lambda x: x['b'][1])
    tap(e); sh("input text '" + text.replace(' ', '%s') + "'"); time.sleep(1)
def sql(q):
    r = subprocess.run(['docker', 'exec', '-i', 'supabase_db_transport', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At', '-c', q], capture_output=True, text=True); print('sql', r.stdout.strip(), r.stderr.strip()); return r.stdout.strip()
def ok(cond, what):
    print(('OK   ' if cond else 'FAIL ') + what); fails.append(what) if not cond else None
fails = []
def bar():
    ns = nodes(); return find('Finalizar viaje', ns), find('Documentos', ns), find('Chat con tu coordinador.*', ns)
def launch(): sh(f'am force-stop {PKG}'); sh(f'monkey -p {PKG} -c android.intent.category.LAUNCHER 1'); time.sleep(6)

for s in ('window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'): sh(f'settings put global {s} 0')
for p in ('ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'ACCESS_BACKGROUND_LOCATION', 'CAMERA', 'POST_NOTIFICATIONS'): sh(f'pm grant {PKG} android.permission.{p}')
adb('emu', 'geo', 'fix', '-103.3560', '20.6280')
sh('settings put system screen_off_timeout 1800000')
print('screen', sh('wm size'))
ev = f"set session_replication_role=replica; "
sql(ev + f"update public.trips set status='in_transit' where id='{TRIP}'")
print(sql(f"select string_agg(event_type::text, ',' order by created_at) from public.trip_events where trip_id='{TRIP}'"))
launch(); wait('Entrar', 120)
field('Correo o teléfono', 'pedro.lopez@demo.test'); field('Contraseña', 'Demo1234'); sh('input keyevent 111'); time.sleep(1)
tap(wait('Entrar'))
wait('Tu siguiente paso|Revisar y aceptar', 60)
if find('Revisar y aceptar'):
    tap(find('Revisar y aceptar')); tap(scroll('Acepto compartir mi ubicación')); n = wait('Dar permiso', 15, False)
    if n: tap(n)
    time.sleep(3)
wait('Tu siguiente paso', 40)
f, d, c = bar(); shot('en-transito')
ok(all((f, d, c)), 'en transito: la barra tiene documentos, chat y finalizar')
if f:
    H = int(re.findall(r'x(\d+)', sh('wm size'))[-1]); ok(f['b'][3] <= H, f"la barra cabe en la pantalla ({f['b']} de {H})")
swipe(); swipe(); ok(all(bar()), 'la barra sigue fija al desplazar'); shot('desplazado')
tap(find('Finalizar viaje')); n = wait('Aún no puedes finalizar el viaje', 15, False); shot('finalizar-dice-que-falta'); ok(bool(n), 'finalizar antes de tiempo dice que falta')
n = find('Ir a mi siguiente paso'); ok(bool(n), 'ofrece ir al siguiente paso')
if n: tap(n)
else: sh('input keyevent 4')
time.sleep(2); tap(wait('Documentos')); time.sleep(3); shot('documentos'); ok(bool(find('Cerrar')), 'documentos se abre'); tap(wait('Cerrar'))
time.sleep(2); tap(wait('Chat con tu coordinador.*')); time.sleep(4); shot('chat'); ns = nodes(); ok(any(x['c'].endswith('EditText') for x in ns), 'chat se abre con campo para escribir')
sh('input keyevent 4'); time.sleep(2)
sql(ev + f"update public.trips set status='unloading' where id='{TRIP}'")
launch(); wait('Tu siguiente paso', 90); shot('descargando'); ok(all(bar()), 'descargando: la barra esta')
def count(): n = find(r'(\d+) de (\d+) fotos mínimas.*'); return n and (n['t'] or n['d'])
scroll('Fotos de entrega.*'); shot('fotos')
for i in range(3):
    n = scroll('Tomar foto'); tap(n)
    s = None
    for _ in range(25):
        ns = nodes(); s = next((x for x in ns if re.search('shutter', x['r'] + x['d'], re.I)), None)
        if s: break
        nx = next((x for x in ns if re.fullmatch('NEXT|Next|While using the app|Got it|OK', x['t'])), None)
        if nx: tap(nx)
        time.sleep(1)
    if not s: shot('camara-sin-disparador'); print([(x['t'], x['d'], x['r']) for x in ns]); break
    tap(s); time.sleep(3)
    dn = None
    for _ in range(15):
        ns = nodes(); dn = next((x for x in ns if re.search('done_button|Done', x['r'] + x['d'])), None)
        if dn: break
        time.sleep(1)
    if dn: tap(dn)
    time.sleep(6)
    if i == 1 and not find('[01] de 2 fotos mínimas.*'): break
shot('fotos-tomadas')
n = scroll('Nombre de quien recibe'); shot('quien-recibe')
e = min((x for x in nodes() if x['c'].endswith('EditText') and x['b'][1] >= n['b'][1] - 60), key=lambda x: x['b'][1])
tap(e); time.sleep(2); sh("input text 'Laura%sGomez%sRuiz'"); time.sleep(2); shot('teclado-abierto')
print('teclado', 'mInputShown=true' in sh('dumpsys input_method'))
sh('input keyevent 66'); time.sleep(3); shot('tecla-listo')
n = wait('Sí, confirmar', 8, False); ok(bool(n), 'la tecla Listo pide confirmar el fin del viaje')
if not n:
    sh('input keyevent 111'); time.sleep(1); tap(wait('Finalizar viaje')); n = wait('Sí, confirmar', 15)
tap(n); time.sleep(8); shot('entregado')
st = sql(f"select status from public.trips where id='{TRIP}'"); ok(st in ('delivered', 'closed', 'completed'), 'el viaje queda entregado: ' + st)
time.sleep(3); f = find('Finalizar viaje'); ok(f is None, 'la barra desaparece al entregar'); shot('final')
print('RESULT', 'ALL OK' if not fails else fails); sys.exit(1 if fails else 0)
