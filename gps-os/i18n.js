/* GPS OS languages: spoken and written directions, alerts and the navigation screen.
   Add a language by adding one block below; every phrase falls back to English. */
(() => {
const P = {
  en: { name: 'English', tts: 'en-US',
    turn: { left: 'Turn left', right: 'Turn right', 'slight left': 'Turn slightly left', 'slight right': 'Turn slightly right', 'sharp left': 'Turn sharp left', 'sharp right': 'Turn sharp right', straight: 'Go straight', uturn: 'Make a U-turn' },
    side: { left: 'left', right: 'right' }, onto: r => ` onto ${r}`, on: r => ` on ${r}`,
    head: (d, on) => `Head ${d}${on}`, dirs: ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'],
    arrive: 'Arrive at your destination', arrived: 'You have arrived', rerouting: 'Rerouting',
    roundabout: (n, o) => `At the roundabout, take exit ${n}${o}`, merge: o => `Merge${o}`, ramp: o => `Take the ramp${o}`, exit: o => `Take the exit${o}`,
    fork: (s, o) => `Keep ${s} at the fork${o}`, endroad: (t, o) => `At the end of the road, ${t.toLowerCase()}${o}`, cont: o => `Continue${o}`, in: (d, t) => `In ${d}, ${t}`, min: n => n === 1 ? 'one minute' : n + ' minutes', skip: (n, x) => `Not the first ${x ? 'exit' : 'street'}: take the ${['', '', 'second', 'third', 'fourth'][n]} one`,
    then: 'Then', keep: s => `Keep ${s}`, takeExit: 'Take the exit', takeRamp: 'Take the ramp', dest: 'Your destination', toward: 'toward',
    camera: ['Speed camera', 'Speed camera ahead'], redlight: ['Red-light camera', 'Red light camera ahead'], rail: ['Railway crossing', 'Railway crossing ahead'],
    bump: ['Speed bump', 'Speed bump ahead'], hazard: ['Hazard', 'Hazard ahead'], school: ['School zone', 'School zone, slow down'], test: 'Voice guidance is on. Drive safely.' },
  fr: { name: 'Français', tts: 'fr-CA',
    turn: { left: 'Tournez à gauche', right: 'Tournez à droite', 'slight left': 'Tournez légèrement à gauche', 'slight right': 'Tournez légèrement à droite', 'sharp left': 'Tournez franchement à gauche', 'sharp right': 'Tournez franchement à droite', straight: 'Continuez tout droit', uturn: 'Faites demi-tour' },
    side: { left: 'à gauche', right: 'à droite' }, onto: r => ` sur ${r}`, on: r => ` sur ${r}`,
    head: (d, on) => `Dirigez-vous vers le ${d}${on}`, dirs: ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'],
    arrive: 'Vous arrivez à destination', arrived: 'Vous êtes arrivé', rerouting: 'Recalcul de l’itinéraire',
    roundabout: (n, o) => `Au rond-point, prenez la sortie ${n}${o}`, merge: o => `Insérez-vous${o}`, ramp: o => `Prenez la bretelle${o}`, exit: o => `Prenez la sortie${o}`,
    fork: (s, o) => `À l’embranchement, restez ${s}${o}`, endroad: (t, o) => `Au bout de la route, ${t.toLowerCase()}${o}`, cont: o => `Continuez${o}`, in: (d, t) => `Dans ${d}, ${t.charAt(0).toLowerCase() + t.slice(1)}`, min: n => n === 1 ? 'une minute' : n + ' minutes', skip: (n, x) => x ? `Pas la première sortie : prenez la ${['', '', 'deuxième', 'troisième', 'quatrième'][n]}` : `Pas la première rue : la ${['', '', 'deuxième', 'troisième', 'quatrième'][n]}`,
    then: 'Puis', keep: s => `Restez ${s}`, takeExit: 'Prenez la sortie', takeRamp: 'Prenez la bretelle', dest: 'Votre destination', toward: 'vers',
    camera: ['Radar photo', 'Radar photo devant'], redlight: ['Caméra feu rouge', 'Caméra de feu rouge devant'], rail: ['Passage à niveau', 'Passage à niveau devant'],
    bump: ['Dos d’âne', 'Dos d’âne devant'], hazard: ['Danger', 'Danger devant'], school: ['Zone scolaire', 'Zone scolaire, ralentissez'], test: 'Le guidage vocal est activé. Bonne route.' },
  es: { name: 'Español', tts: 'es-ES',
    turn: { left: 'Gire a la izquierda', right: 'Gire a la derecha', 'slight left': 'Gire ligeramente a la izquierda', 'slight right': 'Gire ligeramente a la derecha', 'sharp left': 'Gire bruscamente a la izquierda', 'sharp right': 'Gire bruscamente a la derecha', straight: 'Siga recto', uturn: 'Dé la vuelta' },
    side: { left: 'a la izquierda', right: 'a la derecha' }, onto: r => ` hacia ${r}`, on: r => ` por ${r}`,
    head: (d, on) => `Diríjase al ${d}${on}`, dirs: ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'],
    arrive: 'Llegue a su destino', arrived: 'Ha llegado', rerouting: 'Recalculando la ruta',
    roundabout: (n, o) => `En la rotonda, tome la salida ${n}${o}`, merge: o => `Incorpórese${o}`, ramp: o => `Tome la rampa${o}`, exit: o => `Tome la salida${o}`,
    fork: (s, o) => `En la bifurcación, manténgase ${s}${o}`, endroad: (t, o) => `Al final de la calle, ${t.toLowerCase()}${o}`, cont: o => `Continúe${o}`, in: (d, t) => `En ${d}, ${t.charAt(0).toLowerCase() + t.slice(1)}`, min: n => n === 1 ? 'un minuto' : n + ' minutos', skip: (n, x) => `No la primera ${x ? 'salida' : 'calle'}: tome la ${['', '', 'segunda', 'tercera', 'cuarta'][n]}`,
    then: 'Luego', keep: s => `Manténgase ${s}`, takeExit: 'Tome la salida', takeRamp: 'Tome la rampa', dest: 'Su destino', toward: 'hacia',
    camera: ['Radar de velocidad', 'Radar de velocidad adelante'], redlight: ['Cámara de semáforo', 'Cámara de semáforo adelante'], rail: ['Paso a nivel', 'Paso a nivel adelante'],
    bump: ['Reductor de velocidad', 'Reductor de velocidad adelante'], hazard: ['Peligro', 'Peligro adelante'], school: ['Zona escolar', 'Zona escolar, reduzca la velocidad'], test: 'La guía por voz está activada. Conduzca con cuidado.' },
  pt: { name: 'Português', tts: 'pt-BR',
    turn: { left: 'Vire à esquerda', right: 'Vire à direita', 'slight left': 'Vire levemente à esquerda', 'slight right': 'Vire levemente à direita', 'sharp left': 'Vire acentuadamente à esquerda', 'sharp right': 'Vire acentuadamente à direita', straight: 'Siga em frente', uturn: 'Faça o retorno' },
    side: { left: 'à esquerda', right: 'à direita' }, onto: r => ` para ${r}`, on: r => ` pela ${r}`,
    head: (d, on) => `Siga para ${d}${on}`, dirs: ['norte', 'nordeste', 'leste', 'sudeste', 'sul', 'sudoeste', 'oeste', 'noroeste'],
    arrive: 'Chegue ao seu destino', arrived: 'Você chegou', rerouting: 'Recalculando a rota',
    roundabout: (n, o) => `Na rotatória, pegue a saída ${n}${o}`, merge: o => `Entre${o}`, ramp: o => `Pegue a rampa${o}`, exit: o => `Pegue a saída${o}`,
    fork: (s, o) => `Na bifurcação, mantenha-se ${s}${o}`, endroad: (t, o) => `No fim da rua, ${t.toLowerCase()}${o}`, cont: o => `Continue${o}`, in: (d, t) => `Em ${d}, ${t.charAt(0).toLowerCase() + t.slice(1)}`, min: n => n === 1 ? 'um minuto' : n + ' minutos', skip: (n, x) => `Não a primeira ${x ? 'saída' : 'rua'}: pegue a ${['', '', 'segunda', 'terceira', 'quarta'][n]}`,
    then: 'Depois', keep: s => `Mantenha-se ${s}`, takeExit: 'Pegue a saída', takeRamp: 'Pegue a rampa', dest: 'Seu destino', toward: 'sentido',
    camera: ['Radar', 'Radar à frente'], redlight: ['Câmera de semáforo', 'Câmera de semáforo à frente'], rail: ['Passagem de nível', 'Passagem de nível à frente'],
    bump: ['Lombada', 'Lombada à frente'], hazard: ['Perigo', 'Perigo à frente'], school: ['Zona escolar', 'Zona escolar, reduza a velocidade'], test: 'A orientação por voz está ativada. Dirija com segurança.' },
  it: { name: 'Italiano', tts: 'it-IT',
    turn: { left: 'Svolta a sinistra', right: 'Svolta a destra', 'slight left': 'Svolta leggermente a sinistra', 'slight right': 'Svolta leggermente a destra', 'sharp left': 'Svolta decisamente a sinistra', 'sharp right': 'Svolta decisamente a destra', straight: 'Prosegui dritto', uturn: 'Fai inversione' },
    side: { left: 'a sinistra', right: 'a destra' }, onto: r => ` su ${r}`, on: r => ` su ${r}`,
    head: (d, on) => `Procedi verso ${d}${on}`, dirs: ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ovest', 'ovest', 'nord-ovest'],
    arrive: 'Arriva a destinazione', arrived: 'Sei arrivato', rerouting: 'Ricalcolo del percorso',
    roundabout: (n, o) => `Alla rotonda, prendi l’uscita ${n}${o}`, merge: o => `Immettiti${o}`, ramp: o => `Prendi la rampa${o}`, exit: o => `Prendi l’uscita${o}`,
    fork: (s, o) => `Al bivio, mantieni ${s}${o}`, endroad: (t, o) => `In fondo alla strada, ${t.toLowerCase()}${o}`, cont: o => `Prosegui${o}`, in: (d, t) => `Tra ${d}, ${t.charAt(0).toLowerCase() + t.slice(1)}`, min: n => n === 1 ? 'un minuto' : n + ' minuti', skip: (n, x) => `Non la prima ${x ? 'uscita' : 'strada'}: prendi la ${['', '', 'seconda', 'terza', 'quarta'][n]}`,
    then: 'Poi', keep: s => `Mantieni ${s}`, takeExit: 'Prendi l’uscita', takeRamp: 'Prendi la rampa', dest: 'La tua destinazione', toward: 'direzione',
    camera: ['Autovelox', 'Autovelox più avanti'], redlight: ['Telecamera semaforo', 'Telecamera semaforo più avanti'], rail: ['Passaggio a livello', 'Passaggio a livello più avanti'],
    bump: ['Dosso', 'Dosso più avanti'], hazard: ['Pericolo', 'Pericolo più avanti'], school: ['Zona scolastica', 'Zona scolastica, rallenta'], test: 'La guida vocale è attiva. Buon viaggio.' },
  de: { name: 'Deutsch', tts: 'de-DE',
    turn: { left: 'Links abbiegen', right: 'Rechts abbiegen', 'slight left': 'Leicht links abbiegen', 'slight right': 'Leicht rechts abbiegen', 'sharp left': 'Scharf links abbiegen', 'sharp right': 'Scharf rechts abbiegen', straight: 'Geradeaus weiterfahren', uturn: 'Wenden' },
    side: { left: 'links', right: 'rechts' }, onto: r => ` auf ${r}`, on: r => ` auf ${r}`,
    head: (d, on) => `Richtung ${d} fahren${on}`, dirs: ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'],
    arrive: 'Ziel erreichen', arrived: 'Sie haben Ihr Ziel erreicht', rerouting: 'Route wird neu berechnet',
    roundabout: (n, o) => `Im Kreisverkehr die ${n}. Ausfahrt nehmen${o}`, merge: o => `Einfädeln${o}`, ramp: o => `Auffahrt nehmen${o}`, exit: o => `Ausfahrt nehmen${o}`,
    fork: (s, o) => `An der Gabelung ${s} halten${o}`, endroad: (t, o) => `Am Ende der Straße ${t.toLowerCase()}${o}`, cont: o => `Weiterfahren${o}`, in: (d, t) => `In ${d} ${t.charAt(0).toLowerCase() + t.slice(1)}`, min: n => n === 1 ? 'einer Minute' : n + ' Minuten', skip: (n, x) => `Nicht die erste ${x ? 'Ausfahrt' : 'Straße'}: nehmen Sie die ${['', '', 'zweite', 'dritte', 'vierte'][n]}`,
    then: 'Dann', keep: s => `${s.charAt(0).toUpperCase() + s.slice(1)} halten`, takeExit: 'Ausfahrt nehmen', takeRamp: 'Auffahrt nehmen', dest: 'Ihr Ziel', toward: 'Richtung',
    camera: ['Blitzer', 'Blitzer voraus'], redlight: ['Rotlichtkamera', 'Rotlichtkamera voraus'], rail: ['Bahnübergang', 'Bahnübergang voraus'],
    bump: ['Bodenwelle', 'Bodenwelle voraus'], hazard: ['Gefahr', 'Gefahr voraus'], school: ['Schulzone', 'Schulzone, bitte langsam'], test: 'Die Sprachführung ist an. Gute Fahrt.' },
  zh: { name: '中文', tts: 'zh-CN',
    turn: { left: '左转', right: '右转', 'slight left': '向左前方行驶', 'slight right': '向右前方行驶', 'sharp left': '向左后方转', 'sharp right': '向右后方转', straight: '直行', uturn: '掉头' },
    side: { left: '靠左', right: '靠右' }, onto: r => `，进入${r}`, on: r => `，沿${r}`,
    head: (d, on) => `向${d}出发${on}`, dirs: ['北', '东北', '东', '东南', '南', '西南', '西', '西北'],
    arrive: '到达目的地', arrived: '您已到达目的地', rerouting: '正在重新规划路线',
    roundabout: (n, o) => `进入环岛，从第${n}出口驶出${o}`, merge: o => `汇入${o}`, ramp: o => `进入匝道${o}`, exit: o => `从出口驶出${o}`,
    fork: (s, o) => `在岔路口${s}行驶${o}`, endroad: (t, o) => `在道路尽头${t}${o}`, cont: o => `继续行驶${o}`, in: (d, t) => `${d}后，${t}`, min: n => n + '分钟', skip: (n, x) => `不是第一个${x ? '出口' : '路口'}，走第${['', '', '二', '三', '四'][n]}个`,
    then: '然后', keep: s => `${s}行驶`, takeExit: '从出口驶出', takeRamp: '进入匝道', dest: '目的地', toward: '前往',
    camera: ['测速摄像头', '前方有测速摄像头'], redlight: ['闯红灯摄像头', '前方有闯红灯摄像头'], rail: ['铁路道口', '前方铁路道口'],
    bump: ['减速带', '前方减速带'], hazard: ['危险', '前方危险'], school: ['学校区域', '学校区域，请减速'], test: '语音导航已开启，祝您一路平安。' },
  ar: { name: 'العربية', tts: 'ar-SA', rtl: true,
    turn: { left: 'انعطف يسارًا', right: 'انعطف يمينًا', 'slight left': 'انعطف قليلًا إلى اليسار', 'slight right': 'انعطف قليلًا إلى اليمين', 'sharp left': 'انعطف بحدة إلى اليسار', 'sharp right': 'انعطف بحدة إلى اليمين', straight: 'تابع مباشرة', uturn: 'استدر للخلف' },
    side: { left: 'يسارًا', right: 'يمينًا' }, onto: r => ` إلى ${r}`, on: r => ` على ${r}`,
    head: (d, on) => `اتجه نحو ${d}${on}`, dirs: ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي'],
    arrive: 'الوصول إلى وجهتك', arrived: 'لقد وصلت', rerouting: 'جارٍ إعادة حساب المسار',
    roundabout: (n, o) => `عند الدوار، اسلك المخرج ${n}${o}`, merge: o => `اندمج${o}`, ramp: o => `اسلك المنحدر${o}`, exit: o => `اسلك المخرج${o}`,
    fork: (s, o) => `عند التفرع، ابقَ ${s}${o}`, endroad: (t, o) => `في نهاية الطريق، ${t}${o}`, cont: o => `تابع${o}`, in: (d, t) => `بعد ${d}، ${t}`, min: n => n === 1 ? 'دقيقة' : n === 2 ? 'دقيقتين' : n + ' دقائق', skip: (n, x) => `${x ? 'ليس المخرج الأول، خذ المخرج' : 'ليس الشارع الأول، بل'} ${['', '', 'الثاني', 'الثالث', 'الرابع'][n]}`,
    then: 'ثم', keep: s => `ابقَ ${s}`, takeExit: 'اسلك المخرج', takeRamp: 'اسلك المنحدر', dest: 'وجهتك', toward: 'باتجاه',
    camera: ['كاميرا سرعة', 'كاميرا سرعة أمامك'], redlight: ['كاميرا إشارة', 'كاميرا إشارة أمامك'], rail: ['تقاطع سكة حديد', 'تقاطع سكة حديد أمامك'],
    bump: ['مطب', 'مطب أمامك'], hazard: ['خطر', 'خطر أمامك'], school: ['منطقة مدرسية', 'منطقة مدرسية، خفف السرعة'], test: 'الإرشاد الصوتي مفعّل. قد بأمان.' }
};
const store = { get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} } };
const guess = (navigator.language || 'en').slice(0, 2);
let lang = store.get('lang', P[guess] ? guess : 'en');
const L = () => P[lang] || P.en;
const get = k => (L()[k] !== undefined ? L()[k] : P.en[k]);

function stepText(s) {
  const m = s.maneuver, road = s.name || s.ref || '', mod = m.modifier || 'straight', o = road ? get('onto')(road) : '';
  const turn = get('turn'), side = get('side');
  switch (m.type) {
    case 'depart': return get('head')(get('dirs')[Math.round((m.bearing_after || 0) / 45) % 8], road ? get('on')(road) : '');
    case 'arrive': return get('arrive');
    case 'roundabout': case 'rotary': return get('roundabout')(m.exit || 1, o);
    case 'merge': return get('merge')(o);
    case 'on ramp': return get('ramp')(o);
    case 'off ramp': return get('exit')(o);
    case 'fork': return get('fork')(side[/left/.test(mod) ? 'left' : 'right'], o);
    case 'end of road': return get('endroad')(turn[mod] || turn.right, o);
    case 'continue': case 'new name': return mod === 'straight' ? get('cont')(o) : (turn[mod] || turn.straight) + o;
    default: return (turn[mod] || turn.straight) + (mod === 'uturn' ? '' : o);
  }
}
window.gpsI18n = {
  langs: Object.entries(P).map(([k, v]) => [k, v.name]),
  get lang() { return lang; }, set lang(v) { if (P[v]) { lang = v; store.set('lang', v); document.documentElement.lang = v; } },
  tts: () => L().tts, t: get, stepText,
  alert: k => get(k) || ['', '']
};
document.documentElement.lang = lang;
})();
