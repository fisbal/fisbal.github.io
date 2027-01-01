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
    head: (d, on) => `Dirigez-vous vers ${/^[eo]/.test(d) ? "l’" : "le "}${d}${on}`, dirs: ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'],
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

/* ---------- the whole app in French ----------
   gpsL(english, french) gives the words to show; pages built in code use it (or their own L()).
   The fixed words of index.html are swapped here, from the list below. */
const isFr = () => /^fr/.test(lang);
window.gpsL = (en, fr) => (isFr() && fr != null ? fr : en);
window.gpsDec = s => (isFr() ? String(s).replace('.', ',') : String(s)); // 1.2 km is written (and spoken) 1,2 km in French
const PAGE = {
  'Offline · using saved maps': 'Hors ligne · cartes enregistrées', 'Map': 'Carte', 'Free navigation for every screen': 'La navigation gratuite sur tous vos écrans',
  'Search places or addresses': 'Chercher un lieu ou une adresse', 'Search places': 'Chercher un lieu', 'Clear search': 'Effacer la recherche',
  'Navigation': 'Navigation', 'Start': 'Départ', 'Junction view': 'Vue de l’intersection', 'Re-center': 'Recentrer', 'Route overview': 'Vue de tout le trajet', 'Overview': 'Vue d’ensemble',
  'Voice on or off': 'Activer ou couper la voix', 'Voice': 'Voix', 'End navigation': 'Terminer la navigation', 'End': 'Fin',
  'Map style': 'Style de carte', 'Toggle 3D view': 'Activer ou couper la vue 3D', '3D view': 'Vue 3D', 'Reset north': 'Remettre le nord en haut', 'North up': 'Nord en haut', 'Show my location': 'Voir ma position', 'My location': 'Ma position',
  'Streets 3D': 'Rues 3D', 'Satellite': 'Satellite', 'Hybrid': 'Hybride', 'Night': 'Nuit', 'Your marker': 'Votre marqueur', 'Show': 'Afficher',
  '3D terrain and hillshade': 'Relief 3D et ombrage', '3D buildings': 'Bâtiments 3D', 'Voice guidance': 'Guidage vocal', 'Show turns from far': 'Montrer les virages de loin', 'Language and voice': 'Langue et voix', 'Language': 'Langue', 'Speed': 'Vitesse', 'Voice speed': 'Vitesse de la voix', '▶ Test the voice': '▶ Tester la voix',
  'Offline maps': 'Cartes hors ligne', 'Save one area with every detail': 'Enregistrer un secteur avec tous les détails', 'Include terrain': 'Inclure le relief', 'Include satellite photos (bigger)': 'Inclure les photos satellite (plus gros)',
  'Download this area': 'Télécharger ce secteur', 'Start download': 'Télécharger', 'Not now': 'Pas maintenant', 'Cancel': 'Annuler', 'Update all saved maps': 'Mettre à jour toutes les cartes',
  'Drive report': 'Rapport de conduite', 'Kelali OS keeps a record of your last drives on this phone only. After a drive, save it and send the file in the chat so it can be replayed and fixed exactly.': 'Kelali OS garde vos derniers trajets sur ce téléphone seulement. Après un trajet, enregistrez-le et envoyez le fichier dans la conversation pour qu’il soit rejoué et corrigé avec précision.',
  'Save drive report': 'Enregistrer le rapport', 'Clear drive report': 'Effacer le rapport', 'Install app on this device': 'Installer l’appli sur cet appareil', 'Panel': 'Panneau',
  'Free drive': 'Conduite libre', 'Free walk': 'Marche libre', 'Train': 'Train', 'Location off': 'Position désactivée', 'tap the target': 'touchez la cible', 'Latitude': 'Latitude', 'Longitude': 'Longitude', 'Altitude': 'Altitude', 'Heading': 'Direction', 'Fix age': 'Dernier signal',
  'Precision grade appears once your position is found.': 'La précision s’affiche dès que votre position est trouvée.', 'Set my exact spot': 'Placer ma position exacte', 'Remove my spot': 'Retirer ma position',
  'Car': 'Auto', 'Walk': 'À pied', 'Bike': 'Vélo', 'Transit': 'Transport', 'Plane': 'Avion', 'Directions': 'Itinéraire', 'Close': 'Fermer',
  'Map data ©': 'Données de carte ©', 'contributors · Tiles': '(contributeurs) · Tuiles', '· Imagery': '· Images', 'Sentinel-2 cloudless by EOX': 'Sentinel-2 cloudless par EOX', '· Routes': '· Itinéraires', '& Valhalla · Closures and road works': 'et Valhalla · Fermetures et travaux', '& Valhalla · Live trains': 'et Valhalla · Trains en direct', '& Valhalla · Truck roads': 'et Valhalla · Camionnage', '(CC BY 4.0) · Live trains': '(CC BY 4.0) · Trains en direct', '(ODC-By 1.0) · Closures and road works': '(ODC-By 1.0) · Fermetures et travaux',
  '(Open Government Licence – British Columbia),': '(Licence du gouvernement ouvert – Colombie-Britannique),', '(Open Government Licence – Ontario),': '(Licence du gouvernement ouvert – Ontario),',
  '(CC BY 4.0) · Live traffic © TomTom · Charging stations': '(CC BY 4.0) · Trafic en direct © TomTom · Bornes de recharge', '(CC BY 4.0), US Department of Energy and Natural Resources Canada · Stop signs': '(CC BY 4.0), département de l’Énergie des États-Unis et Ressources naturelles Canada · Panneaux d’arrêt', '(CC BY 4.0, reworked), City of Calgary, City of Ottawa · Parking': '(CC BY 4.0, adapté), Ville de Calgary, Ville d’Ottawa · Stationnement', 'Ville de Montréal, Agence de mobilité durable': 'Ville de Montréal, Agence de mobilité durable', '(CC BY 4.0), Sherbrooke and Rimouski (CC BY 4.0). Contains information licensed under the Open Government Licence – City of Calgary, – Toronto, – Vancouver and – Winnipeg, the City of Ottawa Open Data Licence and the City of Edmonton Open Data Terms of Use. Overture Maps · Transit': '(CC BY 4.0), Sherbrooke et Rimouski (CC BY 4.0). Contient de l’information sous licence ouverte des villes de Calgary, Toronto, Vancouver et Winnipeg (Open Government Licence), d’Ottawa et d’Edmonton. Overture Maps · Transport en commun', '(MOTIS) · House numbers and outlines': '(MOTIS) · Numéros et contours des maisons',
  ', Données Québec (CC BY 4.0), Statistics Canada, Microsoft · Airports': ', Données Québec (CC BY 4.0), Statistique Canada, Microsoft · Aéroports', '(public domain) · Search': '(domaine public) · Recherche'
};
const spots = []; // [write, english, french, read]
function collect() {
  const add = (raw, read, write) => { const k = raw.trim().replace(/\s+/g, ' '), f = PAGE[k]; if (f) spots.push([write, raw, raw.replace(raw.trim(), () => f), read]); };
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = tw.nextNode())) { const t = n; if (!t.parentElement.closest('script,style')) add(t.data, () => t.data, v => { t.data = v; }); }
  for (const el of document.body.querySelectorAll('[aria-label],[title],[placeholder]')) for (const a of ['aria-label', 'title', 'placeholder'])
    if (el.hasAttribute(a)) add(el.getAttribute(a), () => el.getAttribute(a), v => el.setAttribute(a, v));
}
function page() { // only what still says the original words: text the app has changed since is left alone
  for (const [write, en, f, read] of spots) { const now = read(); if (now === en || now === f) { const v = isFr() ? f : en; if (v !== now) write(v); } }
  const lim = document.querySelector('#hudLimit small'); if (lim) lim.innerHTML = isFr() ? 'MAXIMUM' : 'SPEED<br>LIMIT'; // the words on the real signs
}
// kinds of places from the map data, for the search list (saved maps)
const KINDS = { food_court: 'aire de restauration', beach: 'plage', nature_reserve: 'réserve naturelle', national_park: 'parc national', marketplace: 'marché', arts_centre: 'centre d’art', artwork: 'œuvre d’art', guest_house: 'maison d’hôtes', bed_and_breakfast: 'gîte', chalet: 'chalet', souvenir: 'souvenirs', bus_station: 'gare d’autobus', station: 'gare', place: 'lieu', ruins: 'ruines', theme_park: 'parc d’attractions', aquarium: 'aquarium', hostel: 'auberge', nightclub: 'boîte de nuit', convenience: 'dépanneur', biergarten: 'jardin à bière', clothes: 'vêtements', mall: 'centre commercial', department_store: 'grand magasin', restaurant: 'restaurant', fast_food: 'restauration rapide', cafe: 'café', bar: 'bar', beer: 'bar', pub: 'pub', bakery: 'boulangerie', grocery: 'épicerie', supermarket: 'supermarché', shop: 'magasin', clothing_store: 'vêtements', alcohol_shop: 'alcool', ice_cream: 'crème glacée', butcher: 'boucherie', hairdresser: 'coiffeur', laundry: 'buanderie', furniture: 'meubles', toys: 'jouets', gift: 'cadeaux', books: 'librairie', bookstore: 'librairie', music: 'musique', mobile_phone: 'téléphonie', car: 'automobile', bicycle: 'vélo', motorcycle: 'moto', fuel: 'station-service', charging_station: 'borne de recharge', parking: 'stationnement', bicycle_parking: 'stationnement à vélos', bus: 'arrêt d’autobus', bus_stop: 'arrêt d’autobus', railway: 'gare', subway: 'métro', tram_stop: 'tramway', ferry_terminal: 'traversier', aerialway: 'téléphérique', airport: 'aéroport', aerodrome: 'aéroport', hospital: 'hôpital', doctors: 'médecin', doctor: 'médecin', dentist: 'dentiste', pharmacy: 'pharmacie', clinic: 'clinique', veterinary: 'vétérinaire', school: 'école', college: 'collège', university: 'université', kindergarten: 'garderie', library: 'bibliothèque', museum: 'musée', art_gallery: 'galerie d’art', gallery: 'galerie', theatre: 'théâtre', cinema: 'cinéma', attraction: 'attrait', monument: 'monument', castle: 'château', zoo: 'zoo', park: 'parc', garden: 'jardin', playground: 'terrain de jeu', pitch: 'terrain de sport', stadium: 'stade', sports_centre: 'centre sportif', swimming: 'piscine', swimming_pool: 'piscine', ice_rink: 'patinoire', golf: 'golf', campsite: 'camping', camp_site: 'camping', lodging: 'hébergement', hotel: 'hôtel', motel: 'motel', bank: 'banque', atm: 'guichet automatique', post: 'poste', post_office: 'bureau de poste', police: 'police', fire_station: 'caserne de pompiers', town_hall: 'mairie', courthouse: 'palais de justice', embassy: 'ambassade', office: 'bureau', information: 'information', toilets: 'toilettes', place_of_worship: 'lieu de culte', cemetery: 'cimetière', recycling: 'recyclage', picnic_site: 'aire de pique-nique', viewpoint: 'point de vue', city: 'ville', town: 'ville', village: 'village', hamlet: 'hameau', suburb: 'secteur', quarter: 'quartier', neighbourhood: 'quartier', neighborhood: 'quartier', isolated_dwelling: 'lieu-dit', locality: 'lieu-dit', island: 'île', country: 'pays', state: 'province', province: 'province', lake: 'lac', river: 'rivière', bay: 'baie', sea: 'mer', ocean: 'océan', peak: 'sommet', swimming_area: 'baignade', dog_park: 'parc à chiens', marina: 'marina', harbor: 'port', entrance: 'entrée', gate: 'barrière', community_centre: 'centre communautaire', prison: 'prison',
  pizza: 'pizza', burger: 'hamburgers', sandwich: 'sandwichs', chicken: 'poulet', coffee_shop: 'café', chinese: 'chinois', japanese: 'japonais', italian: 'italien', indian: 'indien', mexican: 'mexicain', thai: 'thaï', vietnamese: 'vietnamien', lebanese: 'libanais', greek: 'grec', french: 'français', american: 'américain', asian: 'asiatique', korean: 'coréen', portuguese: 'portugais', spanish: 'espagnol', mediterranean: 'méditerranéen', middle_eastern: 'moyen-oriental', seafood: 'fruits de mer', steak_house: 'grillades', barbecue: 'grillades', breakfast: 'déjeuner', regional: 'cuisine régionale', local: 'cuisine locale', donut: 'beignes', dessert: 'desserts', juice: 'jus', salad: 'salades', noodle: 'nouilles', sushi: 'sushis', poutine: 'poutine', turkish: 'turc', persian: 'persan', african: 'africain', caribbean: 'antillais', diner: 'casse-croûte', bubble_tea: 'thé aux perles', tea: 'thé', pasta: 'pâtes', soup: 'soupes', chocolate: 'chocolat', crepe: 'crêpes', kebab: 'kebab', fish_and_chips: 'fish and chips', wings: 'ailes de poulet' };
window.gpsKind = k => (isFr() && KINDS[k]) || String(k || '').replace(/_/g, ' ');
// messages that come from the route planners in English
const ERRS = [[/Failed to fetch|NetworkError|Load failed|unreachable|not valid JSON|Unexpected token|timed? ?out/i, 'le serveur d’itinéraires ne répond pas.'], [/Plan it once with internet/, 'Ce trajet est trop long pour être planifié hors ligne. Planifiez-le une fois avec Internet.'],
  [/too long to plan offline/, 'Ce trajet est trop long pour être planifié hors ligne.'], [/This trip is outside your saved/, 'Ce trajet est en dehors de vos secteurs enregistrés.'], [/Part of this trip is outside/, 'Une partie de ce trajet est en dehors de vos secteurs enregistrés.'], [/No route found in your saved map/, 'Aucun itinéraire trouvé dans votre carte enregistrée.'],
  [/No saved road near your start/, 'Aucune route enregistrée près de votre départ. Enregistrez d’abord ce secteur.'], [/No saved road near the destination/, 'Aucune route enregistrée près de la destination. Enregistrez d’abord ce secteur.'], [/Impossible route|No route|No path/i, 'aucun chemin entre ces deux points.']];
window.gpsErr = m => { m = String(m || ''); if (!isFr()) return m; const e = ERRS.find(x => x[0].test(m)); return e ? e[1] : m; };
collect(); page();
window.gpsI18n = {
  page,
  langs: Object.entries(P).map(([k, v]) => [k, v.name]),
  get lang() { return lang; }, set lang(v) { if (P[v]) { lang = v; store.set('lang', v); document.documentElement.lang = v; page(); } },
  tts: () => L().tts, t: get, stepText,
  alert: k => get(k) || ['', '']
};
document.documentElement.lang = lang;
})();
