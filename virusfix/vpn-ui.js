/* VirusFix VPN screen: window.VFVpn.mount(element, { lang, owner }) draws it, window.VFVpn.unmount() stops it.
   Everything shown comes from the state the device reports (VirusFixVpnBridge.java, native/vpn.js). */
(function () {
  "use strict";
  // Order in every row: en, fr, es, pt, de.
  const LANGS = ["en", "fr", "es", "pt", "de"];
  const T = {
    offTitle: ["You are not protected on the network", "Tu n'es pas protégé sur le réseau", "No estás protegido en la red", "Você não está protegido na rede", "Du bist im Netz nicht geschützt"],
    offText: ["Turn on the Guard to block dangerous sites in all your apps.", "Active le Guard pour bloquer les sites dangereux dans toutes tes apps.", "Activa el Guard para bloquear los sitios peligrosos en todas tus apps.", "Ative o Guard para bloquear sites perigosos em todos os seus apps.", "Schalte den Guard ein, um gefährliche Seiten in allen Apps zu blockieren."],
    guardTitle: ["Dangerous sites are blocked", "Les sites dangereux sont bloqués", "Los sitios peligrosos están bloqueados", "Sites perigosos estão bloqueados", "Gefährliche Seiten werden blockiert"],
    guardText: ["Websites can still see your location. The private tunnel hides it.", "Les sites voient encore où tu es. Le tunnel privé le cache.", "Los sitios aún ven tu ubicación. El túnel privado la oculta.", "Os sites ainda veem sua localização. O túnel privado a esconde.", "Webseiten sehen noch, wo du bist. Der private Tunnel verbirgt es."],
    tunTitle: ["Your connection goes through your VPN server", "Ta connexion passe par ton serveur VPN", "Tu conexión pasa por tu servidor VPN", "Sua conexão passa pelo seu servidor VPN", "Deine Verbindung läuft über deinen VPN-Server"],
    tunText: ["Websites see the server's address instead of yours.", "Les sites voient l'adresse du serveur au lieu de la tienne.", "Los sitios ven la dirección del servidor en vez de la tuya.", "Os sites veem o endereço do servidor em vez do seu.", "Webseiten sehen die Adresse des Servers statt deiner."],
    tunPart: ["Your file sends only part of your traffic through the server, so many websites still see your address.", "Ton fichier n'envoie qu'une partie du trafic par le serveur : beaucoup de sites voient encore ton adresse.", "Tu archivo solo envía parte del tráfico por el servidor: muchos sitios aún ven tu dirección.", "Seu arquivo envia só parte do tráfego pelo servidor: muitos sites ainda veem seu endereço.", "Deine Datei leitet nur einen Teil über den Server: Viele Webseiten sehen weiter deine Adresse."],
    lostTitle: ["Your VPN server is not answering", "Ton serveur VPN ne répond pas", "Tu servidor VPN no responde", "Seu servidor VPN não responde", "Dein VPN-Server antwortet nicht"],
    lostText: ["You may have no internet until it answers. Turn the tunnel off to go back to normal.", "Tu n'as peut-être plus internet tant qu'il ne répond pas. Arrête le tunnel pour revenir à la normale.", "Puede que no tengas internet hasta que responda. Apaga el túnel para volver a la normalidad.", "Você pode ficar sem internet até ele responder. Desligue o túnel para voltar ao normal.", "Bis er antwortet, hast du vielleicht kein Internet. Schalte den Tunnel aus, um zurückzukehren."],
    guard: ["Guard", "Guard", "Guard", "Guard", "Guard"],
    guardWhat: ["Checks every site your apps ask for, on this device, and blocks the dangerous ones. Free, with no account.", "Vérifie sur cet appareil chaque site demandé par tes apps et bloque les dangereux. Gratuit, sans compte.", "Revisa en este dispositivo cada sitio que piden tus apps y bloquea los peligrosos. Gratis, sin cuenta.", "Verifica neste aparelho cada site que seus apps pedem e bloqueia os perigosos. Grátis, sem conta.", "Prüft auf diesem Gerät jede Seite, die deine Apps aufrufen, und blockiert gefährliche. Kostenlos, ohne Konto."],
    guardWhatPc: ["Blocks dangerous sites for every program on this PC, using Quad9. Windows asks for your approval once.", "Bloque les sites dangereux pour tous les programmes de ce PC, avec Quad9. Windows demande ton accord une fois.", "Bloquea los sitios peligrosos para todos los programas de este PC, con Quad9. Windows pide tu permiso una vez.", "Bloqueia sites perigosos para todos os programas deste PC, com o Quad9. O Windows pede sua permissão uma vez.", "Blockiert gefährliche Seiten für alle Programme auf diesem PC, mit Quad9. Windows fragt einmal um Erlaubnis."],
    on: ["On", "Actif", "Activo", "Ativo", "An"], off: ["Off", "Arrêté", "Apagado", "Desligado", "Aus"],
    working: ["Working…", "En cours…", "En curso…", "Processando…", "Läuft…"],
    waiting: ["Accept Android's question to continue", "Accepte la question d'Android pour continuer", "Acepta la pregunta de Android para continuar", "Aceite a pergunta do Android para continuar", "Bestätige die Android-Abfrage, um fortzufahren"],
    connecting: ["Connecting…", "Connexion…", "Conectando…", "Conectando…", "Verbindet…"],
    idle: ["On, waiting for traffic", "Actif, en attente de trafic", "Activo, esperando tráfico", "Ativo, aguardando tráfego", "An, wartet auf Datenverkehr"],
    lost: ["No answer", "Pas de réponse", "Sin respuesta", "Sem resposta", "Keine Antwort"],
    part: ["Only on some connections. Turn it on again to cover all.", "Seulement sur certaines connexions. Réactive-le pour tout couvrir.", "Solo en algunas conexiones. Actívalo de nuevo para cubrir todas.", "Só em algumas conexões. Ative de novo para cobrir todas.", "Nur auf manchen Verbindungen. Schalte ihn erneut ein, um alle abzudecken."],
    unread: ["Windows did not answer, so the state is unknown.", "Windows n'a pas répondu : l'état est inconnu.", "Windows no respondió: el estado es desconocido.", "O Windows não respondeu: o estado é desconhecido.", "Windows hat nicht geantwortet: Der Zustand ist unbekannt."],
    asked: ["sites checked", "sites vérifiés", "sitios revisados", "sites verificados", "Seiten geprüft"],
    refused: ["blocked", "bloqués", "bloqueados", "bloqueados", "blockiert"],
    speed: ["typical check time", "durée typique", "tiempo típico", "tempo típico", "typische Prüfzeit"],
    plain: ["This network blocks encrypted look-ups. Dangerous sites on the VirusFix list are still blocked, but the network can see which sites you visit.", "Ce réseau bloque les requêtes chiffrées. Les sites dangereux de la liste VirusFix restent bloqués, mais le réseau peut voir les sites que tu visites.", "Esta red bloquea las consultas cifradas. Los sitios peligrosos de la lista de VirusFix siguen bloqueados, pero la red puede ver qué sitios visitas.", "Esta rede bloqueia consultas criptografadas. Os sites perigosos da lista do VirusFix continuam bloqueados, mas a rede pode ver quais sites você visita.", "Dieses Netz blockiert verschlüsselte Anfragen. Gefährliche Seiten der VirusFix-Liste bleiben blockiert, aber das Netz sieht, welche Seiten du besuchst."],
    noList: ["The list of dangerous sites could not be downloaded yet. Quad9 is still filtering.", "La liste des sites dangereux n'a pas encore pu être téléchargée. Quad9 filtre quand même.", "La lista de sitios peligrosos aún no se pudo descargar. Quad9 sigue filtrando.", "A lista de sites perigosos ainda não pôde ser baixada. O Quad9 continua filtrando.", "Die Liste gefährlicher Seiten konnte noch nicht geladen werden. Quad9 filtert weiter."],
    noBoth: ["The list could not be downloaded and this network blocks Quad9. Nothing is being filtered right now.", "La liste n'a pas pu être téléchargée et ce réseau bloque Quad9. Rien n'est filtré pour le moment.", "No se pudo descargar la lista y esta red bloquea Quad9. Ahora mismo no se filtra nada.", "A lista não pôde ser baixada e esta rede bloqueia o Quad9. Nada está sendo filtrado agora.", "Die Liste konnte nicht geladen werden und dieses Netz blockiert Quad9. Im Moment wird nichts gefiltert."],
    bypass: ["Android's “Private DNS” goes around the Guard. Set it to Automatic in the network settings.", "Le « DNS privé » d'Android contourne le Guard. Mets-le sur Automatique dans les réglages réseau.", "El «DNS privado» de Android esquiva el Guard. Ponlo en Automático en los ajustes de red.", "O “DNS particular” do Android contorna o Guard. Coloque em Automático nas configurações de rede.", "„Privates DNS“ von Android umgeht den Guard. Stelle es in den Netzwerkeinstellungen auf Automatisch."],
    openSet: ["Open settings", "Ouvrir les réglages", "Abrir ajustes", "Abrir configurações", "Einstellungen öffnen"],
    revoked: ["Another VPN app took over, or the VPN was turned off in Android. VirusFix is not protecting your network now.", "Une autre app VPN a pris le relais, ou le VPN a été coupé dans Android. VirusFix ne protège plus ton réseau.", "Otra app de VPN tomó el control, o la VPN se apagó en Android. VirusFix ya no protege tu red.", "Outro app de VPN assumiu, ou a VPN foi desligada no Android. O VirusFix não protege sua rede agora.", "Eine andere VPN-App hat übernommen, oder das VPN wurde in Android ausgeschaltet. VirusFix schützt dein Netz jetzt nicht."],
    tunnel: ["Private tunnel", "Tunnel privé", "Túnel privado", "Túnel privado", "Privater Tunnel"],
    tunnelWhat: ["Hides your address behind a VPN server you choose. Load a WireGuard file from your provider.", "Cache ton adresse derrière un serveur VPN que tu choisis. Charge un fichier WireGuard de ton fournisseur.", "Oculta tu dirección detrás de un servidor VPN que tú eliges. Carga un archivo WireGuard de tu proveedor.", "Esconde seu endereço atrás de um servidor VPN que você escolhe. Carregue um arquivo WireGuard do seu provedor.", "Verbirgt deine Adresse hinter einem VPN-Server deiner Wahl. Lade eine WireGuard-Datei deines Anbieters."],
    oneOnly: ["On a phone, only one of the two can run at a time.", "Sur un téléphone, un seul des deux peut marcher à la fois.", "En un teléfono, solo uno de los dos puede funcionar a la vez.", "No celular, só um dos dois pode funcionar por vez.", "Auf dem Handy kann nur eines von beiden gleichzeitig laufen."],
    how: ["How to get a file", "Comment obtenir un fichier", "Cómo conseguir un archivo", "Como conseguir um arquivo", "So bekommst du eine Datei"],
    how1: ["Sign in with your VPN provider. Proton VPN is one example, with a free plan.", "Connecte-toi chez ton fournisseur VPN. Proton VPN en est un exemple, avec une offre gratuite.", "Entra en tu proveedor de VPN. Proton VPN es un ejemplo, con un plan gratis.", "Entre no seu provedor de VPN. O Proton VPN é um exemplo, com plano grátis.", "Melde dich bei deinem VPN-Anbieter an. Proton VPN ist ein Beispiel mit Gratis-Tarif."],
    how2: ["Open Downloads, then WireGuard configuration, and download the file.", "Ouvre Téléchargements, puis Configuration WireGuard, et télécharge le fichier.", "Abre Descargas, luego Configuración de WireGuard, y descarga el archivo.", "Abra Downloads, depois Configuração do WireGuard, e baixe o arquivo.", "Öffne Downloads, dann WireGuard-Konfiguration, und lade die Datei herunter."],
    how3: ["Load it here. Keep the file to yourself: it holds your private key.", "Charge-le ici. Garde ce fichier pour toi : il contient ta clé privée.", "Cárgalo aquí. No compartas el archivo: contiene tu clave privada.", "Carregue aqui. Guarde o arquivo só para você: ele contém sua chave privada.", "Lade sie hier. Gib die Datei nicht weiter: Sie enthält deinen privaten Schlüssel."],
    guide: ["Proton's guide", "Le guide de Proton", "Guía de Proton", "Guia do Proton", "Anleitung von Proton"],
    choose: ["Choose a file", "Choisir un fichier", "Elegir un archivo", "Escolher um arquivo", "Datei wählen"],
    paste: ["Or paste its text", "Ou colle son texte", "O pega su texto", "Ou cole o texto", "Oder Text einfügen"],
    saveFile: ["Save", "Enregistrer", "Guardar", "Salvar", "Speichern"],
    remove: ["Remove the file", "Retirer le fichier", "Quitar el archivo", "Remover o arquivo", "Datei entfernen"],
    filter: ["Block dangerous sites in the tunnel too (Quad9)", "Bloquer aussi les sites dangereux dans le tunnel (Quad9)", "Bloquear también sitios peligrosos en el túnel (Quad9)", "Bloquear sites perigosos também no túnel (Quad9)", "Gefährliche Seiten auch im Tunnel blockieren (Quad9)"],
    needWg: ["This PC needs WireGuard, the free official program.", "Ce PC a besoin de WireGuard, le programme officiel gratuit.", "Este PC necesita WireGuard, el programa oficial gratuito.", "Este PC precisa do WireGuard, o programa oficial gratuito.", "Dieser PC braucht WireGuard, das kostenlose offizielle Programm."],
    getWg: ["Install WireGuard", "Installer WireGuard", "Instalar WireGuard", "Instalar o WireGuard", "WireGuard installieren"],
    check: ["Check what websites see", "Vérifier ce que voient les sites", "Ver qué ven los sitios", "Ver o que os sites veem", "Prüfen, was Webseiten sehen"],
    checkNote: ["This asks Cloudflare for the address and country it sees.", "Demande à Cloudflare l'adresse et le pays qu'il voit.", "Pregunta a Cloudflare qué dirección y país ve.", "Pergunta à Cloudflare qual endereço e país ela vê.", "Fragt Cloudflare nach der sichtbaren Adresse und dem Land."],
    sees: ["Websites see {ip}, in {c}.", "Les sites voient {ip}, pays : {c}.", "Los sitios ven {ip}, país: {c}.", "Os sites veem {ip}, país: {c}.", "Webseiten sehen {ip}, Land: {c}."],
    seesNot: ["No answer. Check your connection and try again.", "Pas de réponse. Vérifie ta connexion et réessaie.", "Sin respuesta. Revisa tu conexión e inténtalo de nuevo.", "Sem resposta. Verifique sua conexão e tente de novo.", "Keine Antwort. Prüfe deine Verbindung und versuche es erneut."],
    calls: ["Dangerous calls", "Appels dangereux", "Llamadas peligrosas", "Chamadas perigosas", "Gefährliche Aufrufe"],
    none: ["None so far. When an app calls a dangerous site, it appears here with its name.", "Aucun pour le moment. Si une app appelle un site dangereux, elle apparaît ici avec son nom.", "Ninguna por ahora. Si una app llama a un sitio peligroso, aparecerá aquí con su nombre.", "Nenhuma até agora. Se um app chamar um site perigoso, ele aparece aqui com o nome.", "Bisher keine. Ruft eine App eine gefährliche Seite auf, erscheint sie hier mit Namen."],
    tried: ["{app} asked for this site", "{app} a demandé ce site", "{app} pidió este sitio", "{app} pediu este site", "{app} hat diese Seite aufgerufen"],
    someApp: ["An app asked for this site", "Une app a demandé ce site", "Una app pidió este sitio", "Um app pediu este site", "Eine App hat diese Seite aufgerufen"],
    connected: ["{app} was connected to this site. Scan this PC.", "{app} était connecté à ce site. Analyse ce PC.", "{app} estaba conectado a este sitio. Analiza este PC.", "{app} estava conectado a este site. Verifique este PC.", "{app} war mit dieser Seite verbunden. Scanne diesen PC."],
    looked: ["Looked up on this PC", "Recherché sur ce PC", "Consultado en este PC", "Consultado neste PC", "Auf diesem PC abgefragt"],
    times: ["times", "fois", "veces", "vezes", "Mal"],
    suspect: ["This app keeps calling dangerous sites. It may be infected: cut it off, then scan or uninstall it.", "Cette app continue d'appeler des sites dangereux. Elle est peut-être infectée : coupe-la, puis analyse-la ou désinstalle-la.", "Esta app sigue llamando a sitios peligrosos. Puede estar infectada: córtala y luego analízala o desinstálala.", "Este app continua chamando sites perigosos. Pode estar infectado: corte o acesso e depois verifique ou desinstale.", "Diese App ruft weiter gefährliche Seiten auf. Sie ist vielleicht infiziert: Trenne sie, dann scanne oder deinstalliere sie."],
    cut: ["Cut it off", "La couper", "Cortarla", "Cortar", "Trennen"], uncut: ["Let it connect", "La laisser se connecter", "Dejarla conectar", "Deixar conectar", "Wieder verbinden"],
    cutNote: ["Cut off while the Guard is on: it gets no site address. Uninstalling is the full solution.", "Coupée tant que le Guard est actif : elle n'obtient aucune adresse de site. La désinstaller est la solution complète.", "Cortada mientras el Guard está activo: no recibe direcciones de sitios. Desinstalarla es la solución completa.", "Cortado enquanto o Guard está ativo: não recebe endereços de sites. Desinstalar é a solução completa.", "Getrennt, solange der Guard an ist: Sie erhält keine Seitenadressen. Deinstallieren ist die vollständige Lösung."],
    autoCut: ["Cut off an app by itself after 3 dangerous calls", "Couper une app toute seule après 3 appels dangereux", "Cortar una app automáticamente tras 3 llamadas peligrosas", "Cortar um app automaticamente após 3 chamadas perigosas", "Eine App nach 3 gefährlichen Aufrufen automatisch trennen"],
    whyOff: ["Turn off the Guard", "Couper le Guard", "Apagar el Guard", "Desligar o Guard", "Den Guard ausschalten"],
    whyLet: ["Let a blocked app or site connect", "Laisser une app ou un site bloqué se connecter", "Dejar conectar una app o un sitio bloqueado", "Deixar conectar um app ou site bloqueado", "Eine blockierte App oder Seite zulassen"],
    whyAuto: ["Stop cutting off dangerous apps", "Ne plus couper les apps dangereuses", "No cortar más las apps peligrosas", "Parar de cortar apps perigosos", "Gefährliche Apps nicht mehr trennen"],
    sure: ["If you let {app} connect, VirusFix won't cut it off again by itself, and what it does is your choice. Dangerous sites stay blocked.", "Si tu laisses {app} se connecter, VirusFix ne la coupera plus tout seul et ce qu'elle fait relève de ton choix. Les sites dangereux restent bloqués.", "Si dejas conectar {app}, VirusFix no la cortará de nuevo por sí solo y lo que haga es tu decisión. Los sitios peligrosos siguen bloqueados.", "Se você deixar {app} conectar, o VirusFix não o cortará de novo sozinho, e o que ele fizer é escolha sua. Os sites perigosos continuam bloqueados.", "Wenn du {app} verbindest, trennt VirusFix sie nicht mehr automatisch; was sie tut, ist deine Entscheidung. Gefährliche Seiten bleiben blockiert."],
    keep: ["Keep it cut off", "La garder coupée", "Mantenerla cortada", "Manter cortado", "Getrennt lassen"],
    cutApps: ["Cut-off apps", "Apps coupées", "Apps cortadas", "Apps cortados", "Getrennte Apps"],
    uninstall: ["Uninstall", "Désinstaller", "Desinstalar", "Desinstalar", "Deinstallieren"],
    allow: ["This site is safe", "Ce site est sûr", "Este sitio es seguro", "Este site é seguro", "Diese Seite ist sicher"],
    clear: ["Clear the list", "Vider la liste", "Vaciar la lista", "Limpar a lista", "Liste leeren"],
    askTitle: ["Before you turn it on", "Avant de l'activer", "Antes de activarlo", "Antes de ativar", "Bevor du einschaltest"],
    ask1: ["VirusFix uses a VPN connection to read the names of the sites your apps ask for, so it can block dangerous ones. It does not read pages, messages or passwords.", "VirusFix utilise une connexion VPN pour lire le nom des sites demandés par tes apps et bloquer les dangereux. Il ne lit ni les pages, ni les messages, ni les mots de passe.", "VirusFix usa una conexión VPN para leer los nombres de los sitios que piden tus apps y bloquear los peligrosos. No lee páginas, mensajes ni contraseñas.", "O VirusFix usa uma conexão VPN para ler os nomes dos sites que seus apps pedem e bloquear os perigosos. Ele não lê páginas, mensagens nem senhas.", "VirusFix nutzt eine VPN-Verbindung, um die Namen der Seiten zu lesen, die deine Apps aufrufen, und gefährliche zu blockieren. Es liest keine Seiten, Nachrichten oder Passwörter."],
    ask2: ["The names go to Quad9, or Cloudflare if Quad9 does not answer, to find the site's address. If both are blocked, your network's own service answers.", "Les noms vont à Quad9, ou à Cloudflare si Quad9 ne répond pas, pour trouver l'adresse du site. Si les deux sont bloqués, le service de ton réseau répond.", "Los nombres van a Quad9, o a Cloudflare si Quad9 no responde, para encontrar la dirección del sitio. Si ambos están bloqueados, responde el servicio de tu red.", "Os nomes vão para o Quad9, ou para a Cloudflare se o Quad9 não responder, para achar o endereço do site. Se ambos estiverem bloqueados, o serviço da sua rede responde.", "Die Namen gehen an Quad9, oder an Cloudflare, falls Quad9 nicht antwortet, um die Adresse zu finden. Sind beide blockiert, antwortet der Dienst deines Netzes."],
    ask2pc: ["The names go to Quad9 to find the site's address. VirusFix also reads the names this PC looked up, on this PC only, to find programs calling dangerous sites.", "Les noms vont à Quad9 pour trouver l'adresse du site. VirusFix lit aussi, sur ce PC seulement, les noms recherchés pour repérer les programmes qui appellent des sites dangereux.", "Los nombres van a Quad9 para encontrar la dirección del sitio. VirusFix también lee, solo en este PC, los nombres consultados para detectar programas que llaman a sitios peligrosos.", "Os nomes vão para o Quad9 para achar o endereço do site. O VirusFix também lê, só neste PC, os nomes consultados para achar programas que chamam sites perigosos.", "Die Namen gehen an Quad9, um die Adresse zu finden. VirusFix liest außerdem, nur auf diesem PC, die abgefragten Namen, um Programme zu finden, die gefährliche Seiten aufrufen."],
    ask3: ["VirusFix keeps only the blocked names, on this device, and sends nothing to its maker.", "VirusFix ne garde que les noms bloqués, sur cet appareil, et n'envoie rien à son créateur.", "VirusFix guarda solo los nombres bloqueados, en este dispositivo, y no envía nada a su creador.", "O VirusFix guarda só os nomes bloqueados, neste aparelho, e não envia nada ao criador.", "VirusFix speichert nur die blockierten Namen, auf diesem Gerät, und sendet nichts an den Hersteller."],
    agree: ["I agree, turn it on", "J'accepte, activer", "Acepto, activar", "Aceito, ativar", "Einverstanden, einschalten"], no: ["Not now", "Pas maintenant", "Ahora no", "Agora não", "Nicht jetzt"],
    apple: ["Guard for iPhone, iPad and Mac", "Guard pour iPhone, iPad et Mac", "Guard para iPhone, iPad y Mac", "Guard para iPhone, iPad e Mac", "Guard für iPhone, iPad und Mac"],
    appleWhat: ["Apple lets you install a small profile that blocks dangerous sites in all your apps through Quad9. VirusFix can't see from here whether it is installed.", "Apple permet d'installer un petit profil qui bloque les sites dangereux dans toutes tes apps grâce à Quad9. VirusFix ne peut pas voir d'ici s'il est installé.", "Apple permite instalar un pequeño perfil que bloquea sitios peligrosos en todas tus apps mediante Quad9. VirusFix no puede ver desde aquí si está instalado.", "A Apple permite instalar um pequeno perfil que bloqueia sites perigosos em todos os apps com o Quad9. O VirusFix não consegue ver daqui se ele está instalado.", "Apple erlaubt ein kleines Profil, das gefährliche Seiten in allen Apps über Quad9 blockiert. VirusFix kann von hier nicht sehen, ob es installiert ist."],
    apple1: ["Download the profile. On an iPhone or iPad, use Safari.", "Télécharge le profil. Sur iPhone ou iPad, utilise Safari.", "Descarga el perfil. En iPhone o iPad, usa Safari.", "Baixe o perfil. No iPhone ou iPad, use o Safari.", "Lade das Profil. Auf iPhone oder iPad mit Safari."],
    apple2: ["Open the Settings app and choose the downloaded profile (on a Mac, search for “Profiles”).", "Ouvre Réglages et choisis le profil téléchargé (sur Mac, cherche « Profils »).", "Abre Ajustes y elige el perfil descargado (en Mac, busca «Perfiles»).", "Abra Ajustes e escolha o perfil baixado (no Mac, procure “Perfis”).", "Öffne die Einstellungen und wähle das geladene Profil (auf dem Mac nach „Profile“ suchen)."],
    apple3: ["Tap Install. Apple shows “Not signed”, which is expected here.", "Touche Installer. Apple affiche « Non signé », c'est normal ici.", "Toca Instalar. Apple muestra «Sin firmar», es normal aquí.", "Toque em Instalar. A Apple mostra “Não assinado”, o que é normal aqui.", "Tippe auf Installieren. Apple zeigt „Nicht signiert“, das ist hier normal."],
    getProfile: ["Download the profile", "Télécharger le profil", "Descargar el perfil", "Baixar o perfil", "Profil laden"],
    appleTun: ["For the private tunnel, open your file in the official WireGuard app.", "Pour le tunnel privé, ouvre ton fichier dans l'app officielle WireGuard.", "Para el túnel privado, abre tu archivo en la app oficial WireGuard.", "Para o túnel privado, abra seu arquivo no app oficial WireGuard.", "Für den privaten Tunnel öffne deine Datei in der offiziellen WireGuard-App."],
    getApple: ["Get WireGuard", "Obtenir WireGuard", "Obtener WireGuard", "Obter o WireGuard", "WireGuard holen"],
    webTitle: ["The VPN needs the VirusFix app", "Le VPN a besoin de l'app VirusFix", "La VPN necesita la app VirusFix", "A VPN precisa do app VirusFix", "Das VPN braucht die VirusFix-App"],
    webText: ["A web page can't protect your other apps. Install VirusFix on your phone or PC to turn the VPN on.", "Une page web ne peut pas protéger tes autres apps. Installe VirusFix sur ton téléphone ou ton PC pour activer le VPN.", "Una página web no puede proteger tus otras apps. Instala VirusFix en tu teléfono o PC para activar la VPN.", "Uma página web não pode proteger seus outros apps. Instale o VirusFix no celular ou PC para ativar a VPN.", "Eine Webseite kann deine anderen Apps nicht schützen. Installiere VirusFix auf Handy oder PC, um das VPN einzuschalten."],
    appleTitle: ["Turn on the Guard in Apple's settings", "Active le Guard dans les réglages Apple", "Activa el Guard en los ajustes de Apple", "Ative o Guard nos ajustes da Apple", "Schalte den Guard in Apples Einstellungen ein"]
  };
  const ERR = {
    denied: ["Not changed: the owner did not confirm.", "Rien changé : le propriétaire n'a pas confirmé.", "Nada cambió: el dueño no confirmó.", "Nada mudou: o dono não confirmou.", "Nichts geändert: Der Besitzer hat nicht bestätigt."],
    cancelled: ["You did not approve the Windows question, so nothing changed.", "Tu n'as pas accepté la question de Windows : rien n'a changé.", "No aprobaste la pregunta de Windows: nada cambió.", "Você não aprovou a pergunta do Windows: nada mudou.", "Du hast die Windows-Abfrage nicht bestätigt: Nichts wurde geändert."],
    refused: ["Android did not allow the VPN. Check whether another VPN is set to “Always on”.", "Android n'a pas autorisé le VPN. Vérifie si un autre VPN est réglé sur « Toujours activé ».", "Android no permitió la VPN. Revisa si otra VPN está en «Siempre activa».", "O Android não permitiu a VPN. Veja se outra VPN está como “Sempre ativa”.", "Android hat das VPN nicht erlaubt. Prüfe, ob ein anderes VPN auf „Immer an“ steht."],
    "bad-file": ["This is not a complete WireGuard file. Download it again from your provider.", "Ce n'est pas un fichier WireGuard complet. Télécharge-le à nouveau chez ton fournisseur.", "No es un archivo WireGuard completo. Descárgalo de nuevo de tu proveedor.", "Este não é um arquivo WireGuard completo. Baixe de novo no seu provedor.", "Das ist keine vollständige WireGuard-Datei. Lade sie erneut bei deinem Anbieter."],
    "no-file": ["Load your WireGuard file first.", "Charge d'abord ton fichier WireGuard.", "Carga primero tu archivo WireGuard.", "Carregue primeiro seu arquivo WireGuard.", "Lade zuerst deine WireGuard-Datei."],
    "no-network": ["This PC is not connected to a network.", "Ce PC n'est connecté à aucun réseau.", "Este PC no está conectado a una red.", "Este PC não está conectado a uma rede.", "Dieser PC ist mit keinem Netz verbunden."],
    "no-wireguard": ["Install WireGuard first.", "Installe d'abord WireGuard.", "Instala primero WireGuard.", "Instale primeiro o WireGuard.", "Installiere zuerst WireGuard."],
    install: ["WireGuard could not be installed. Get it from wireguard.com, then come back.", "WireGuard n'a pas pu être installé. Prends-le sur wireguard.com, puis reviens.", "No se pudo instalar WireGuard. Descárgalo de wireguard.com y vuelve.", "Não foi possível instalar o WireGuard. Baixe em wireguard.com e volte.", "WireGuard konnte nicht installiert werden. Hole es von wireguard.com und komm zurück."],
    tunnel: ["The tunnel could not start. Check that the file is recent and that the server's name is right.", "Le tunnel n'a pas pu démarrer. Vérifie que le fichier est récent et que le nom du serveur est juste.", "El túnel no pudo iniciarse. Revisa que el archivo sea reciente y el nombre del servidor correcto.", "O túnel não pôde iniciar. Verifique se o arquivo é recente e se o nome do servidor está certo.", "Der Tunnel konnte nicht starten. Prüfe, ob die Datei aktuell und der Servername richtig ist."],
    failed: ["That did not work, and the state below is what the device reports now. Try again.", "Ça n'a pas marché. L'état ci-dessous est celui de l'appareil maintenant. Réessaie.", "No funcionó. El estado de abajo es el que el dispositivo indica ahora. Inténtalo de nuevo.", "Não funcionou. O estado abaixo é o que o aparelho informa agora. Tente de novo.", "Das hat nicht geklappt. Unten steht, was das Gerät jetzt meldet. Versuche es erneut."]
  };

  const PROFILE = "https://fisbal.github.io/virusfix/vpn/virusfix-guard.mobileconfig";
  let root = null, li = 0, timer = null, S = null, asking = "", sure = "", shown = "", lastRefused = 0, gen = 0;
  let owner = null; // asks the owner of the phone to prove it is them: resolves to true or false
  const t = (k, v) => { let s = (T[k] || ERR[k] || [k])[li]; for (const n in v || {}) s = s.split("{" + n + "}").join(v[n]); return s; };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  const kind = () => (window.VirusFixVpn ? "android" : window.VFNative && window.VFNative.call ? "pc" : "web");
  async function call(op, p) {
    if (kind() === "android") return JSON.parse(window.VirusFixVpn.call(op, JSON.stringify(p || {})));
    if (kind() === "pc") return window.VFNative.call("vpn-" + op, p || {});
    return { platform: isApple() ? "darwin" : "web" };
  }
  const isApple = () => /iPhone|iPad|Macintosh/.test(navigator.userAgent);

  function web(on) {
    let s = "";
    const pt = (i, r) => { const a = Math.PI / 4 * i + Math.PI / 8; return [(50 + r * Math.cos(a)).toFixed(1), (50 + r * Math.sin(a)).toFixed(1)]; };
    for (let i = 0; i < 8; i++) { const p = pt(i, 47); s += `<line x1="50" y1="50" x2="${p[0]}" y2="${p[1]}"/>`; }
    for (const r of [14, 27, 40]) { let d = "M" + pt(0, r); for (let i = 1; i <= 8; i++) { const m = Math.PI / 4 * (i - .5) + Math.PI / 8; d += ` Q${(50 + r * .82 * Math.cos(m)).toFixed(1)},${(50 + r * .82 * Math.sin(m)).toFixed(1)} ${pt(i, r)}`; } s += `<path d="${d}"/>`; }
    return `<svg class="vfv-web${on ? " on" : ""}" viewBox="0 0 100 100" aria-hidden="true">${s}<circle cx="50" cy="50" r="4.5"/></svg>`;
  }
  const btn = (act, label, cls, data) => `<button type="button" class="vfv-btn ${cls || ""}" data-act="${act}"${data ? ` data-v="${esc(data)}"` : ""}>${esc(label)}</button>`;
  const link = (href, label, cls) => `<a class="vfv-btn ${cls || ""}" href="${href}" target="_blank" rel="noopener">${esc(label)}</a>`;
  const sw = (act, on, label, off) => `<button type="button" class="vfv-switch" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" data-act="${act}"${off ? " disabled" : ""}></button>`;
  const note = (k) => `<p class="vfv-note" role="status">${esc(t(k))}</p>`;
  const num = (n) => Number(n || 0).toLocaleString(LANGS[li]);
  function ms(us) { return us < 1000 ? num(us) + " µs" : (us / 1000).toLocaleString(LANGS[li], { maximumFractionDigits: 1 }) + " ms"; }

  function apple(title) {
    return `<div class="vfv-hero">${web(false)}<div><h2>${esc(title)}</h2></div></div>
      <section class="vfv-card"><h3>${esc(t("apple"))}</h3><p>${esc(t("appleWhat"))}</p><ol><li>${esc(t("apple1"))}</li><li>${esc(t("apple2"))}</li><li>${esc(t("apple3"))}</li></ol>
      <div class="vfv-btns">${link(PROFILE, t("getProfile"), "main")}</div></section>
      <section class="vfv-card"><h3>${esc(t("tunnel"))}</h3><p>${esc(t("appleTun"))}</p><div class="vfv-btns">${link("https://www.wireguard.com/install/", t("getApple"))}</div></section>`;
  }

  function head(g, u) {
    const nothing = g.on && g.list === false && g.encrypted === false; // neither the list nor a filtering service answers
    if (u.state === "lost") return ["lostTitle", "lostText", false];
    if (u.state === "on" || u.state === "idle") return u.everything ? ["tunTitle", "tunText", true] : [g.on ? "guardTitle" : "tunnel", "tunPart", g.on];
    if (g.on && !g.bypass && !nothing) return ["guardTitle", "guardText", true];
    return ["offTitle", nothing ? "noBoth" : g.bypass && g.on ? "bypass" : "offText", false];
  }

  function view() {
    if (S.platform === "darwin") return apple(t("appleTitle"));
    if (!S.guard) return `<div class="vfv-hero">${web(false)}<div><h2>${esc(t("webTitle"))}</h2><p>${esc(t("webText"))}</p></div></div>`;
    const pc = S.platform !== "android", g = S.guard, u = S.tunnel, busy = !!S.busy, h = head(g, u);
    let o = `<div class="vfv-hero">${web(h[2])}<div aria-live="polite"><h2>${esc(t(h[0]))}</h2><p>${esc(t(h[1]))}</p></div></div>`;
    if (S.error && has(ERR, S.error)) o += note(S.error).replace("</p>", "</p><br>");
    if (S.revoked && !g.on && u.state === "off") o += note("revoked").replace("</p>", "</p><br>");

    if (asking) {
      o += `<section class="vfv-card"><h3>${esc(t("askTitle"))}</h3><p>${esc(t("ask1"))}</p><p>${esc(t(pc ? "ask2pc" : "ask2"))}</p><p>${esc(t("ask3"))}</p>
        <div class="vfv-btns">${btn("agree", t("agree"), "main")}${btn("disagree", t("no"))}</div></section>`;
      return o;
    }

    // Guard
    const gs = S.waiting === "guard" ? "waiting" : busy && /guard/.test(String(S.busy)) ? "working" : g.on ? "on" : pc && !g.readable ? "unread" : g.part ? "part" : "off";
    o += `<section class="vfv-card"><div class="vfv-row"><div><h3>${esc(t("guard"))}</h3><span class="vfv-state ${gs === "on" ? "ok" : gs === "part" || gs === "unread" ? "bad" : ""}">${esc(t(gs))}</span></div>${sw("guard", g.on, t("guard"), busy)}</div>
      <p>${esc(t(pc ? "guardWhatPc" : "guardWhat"))}</p>`;
    if (g.on && !pc) o += `<dl class="vfv-facts"><div><dt>${esc(t("asked"))}</dt><dd>${num(g.asked)}</dd></div><div><dt>${esc(t("refused"))}</dt><dd>${num(g.refused)}</dd></div>${g.micros ? `<div><dt>${esc(t("speed"))}</dt><dd>${esc(ms(g.micros))}</dd></div>` : ""}</dl>`;
    if (g.on && !pc && g.bypass) o += note("bypass") + `<div class="vfv-btns">${btn("dns", t("openSet"))}</div>`;
    else if (g.on && !pc && h[1] !== "noBoth") o += g.encrypted === false ? note("plain") : g.list === false ? note("noList") : "";
    o += `</section>`;

    // Tunnel
    const us = S.waiting === "tunnel" ? "waiting" : busy && !/guard/.test(String(S.busy)) ? "working" : u.state, up = u.state !== "off";
    o += `<section class="vfv-card"><div class="vfv-row"><div><h3>${esc(t("tunnel"))}</h3><span class="vfv-state ${us === "on" || us === "idle" ? "ok" : us === "lost" ? "bad" : ""}">${esc(t(us))}</span></div>${u.saved ? sw("tunnel", up, t("tunnel"), busy) : ""}</div><p>${esc(t("tunnelWhat"))}${pc ? "" : " " + esc(t("oneOnly"))}</p>`;
    if (pc && !u.installed) o += `<p>${esc(t("needWg"))}</p><div class="vfv-btns">${btn("install", t("getWg"), "main")}</div>`;
    if (!u.saved) o += `<details><summary>${esc(t("how"))}</summary><ol><li>${esc(t("how1"))}</li><li>${esc(t("how2"))}</li><li>${esc(t("how3"))}</li></ol>${link("https://protonvpn.com/support/wireguard-configurations/", t("guide"))}</details>
      <div class="vfv-btns">${btn("pick", t("choose"), "main")}</div><input type="file" accept=".conf,.txt" hidden>
      <details><summary>${esc(t("paste"))}</summary><textarea spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="${esc(t("paste"))}"></textarea>${btn("save", t("saveFile"))}</details>`;
    else {
      if (!u.everything) o += note("tunPart");
      o += `<label class="vfv-check"><input type="checkbox" data-act="filter"${u.filter ? " checked" : ""}${up || busy ? " disabled" : ""}><span>${esc(t("filter"))}</span></label><div class="vfv-btns">${up ? "" : btn("forget", t("remove"))}</div>`;
    }
    o += `</section><section class="vfv-card"><div class="vfv-btns">${btn("exit", t("check"))}</div>`;
    const x = S.exit;
    o += x ? `<p role="status"><b>${esc(x.error || !x.ip ? t("seesNot") : t("sees", { ip: x.ip, c: country(x.country) }))}</b></p>` : `<p>${esc(t("checkNote"))}</p>`;
    o += `</section>`;

    // Spider's list
    const ev = S.events || [], iso = S.isolated || [], perApp = {};
    for (const e of ev) if (e.pkg && !e.browser) perApp[e.pkg] = (perApp[e.pkg] || 0) + e.n;
    o += `<section class="vfv-card"><h3>${esc(t("calls"))}</h3>`;
    if (!ev.length) o += `<p>${esc(t("none"))}</p>`;
    else {
      o += `<ul class="vfv-list">` + ev.slice(0, 20).map((e) => {
        const who = pc ? (e.connected && e.app ? t("connected", { app: e.app }) : t("looked")) : e.app ? t("tried", { app: e.app }) : t("someApp");
        const cut = iso.includes(e.pkg), app = !pc && e.pkg && !e.browser;
        return `<li><b>${esc(e.name)}</b><span>${esc(who)}${e.n > 1 ? " · " + num(e.n) + " " + esc(t("times")) : ""} · ${esc(new Date(e.t).toLocaleString(LANGS[li], { dateStyle: "medium", timeStyle: "short" }))}</span>
          ${app && perApp[e.pkg] >= 3 && !cut ? `<p>${esc(t("suspect"))}</p>` : ""}
          <div class="vfv-btns">${app && !cut ? btn("cut", t("cut"), "main", e.pkg) : ""}${app ? btn("uninstall", t("uninstall"), "", e.pkg) : ""}${btn("allow", t("allow"), "", e.name)}</div></li>`;
      }).join("") + `</ul><div class="vfv-btns">${btn("clear", t("clear"))}</div>`;
    }
    if (!pc && g.names) o += `<label class="vfv-check"><input type="checkbox" data-act="autocut"${S.autoCut !== false ? " checked" : ""}><span>${esc(t("autoCut"))}</span></label>`;
    if (iso.length) o += `<h3>${esc(t("cutApps"))}</h3><p>${esc(t("cutNote"))}</p><ul class="vfv-list">` + iso.map((p) => {
      const name = (ev.find((e) => e.pkg === p) || {}).app || p;
      return `<li><b>${esc(name)}</b>${sure === p ? `<p>${esc(t("sure", { app: name }))}</p>` : ""}<div class="vfv-btns">${sure === p ? btn("keep", t("keep"), "main") + btn("uncut", t("uncut"), "", p) : btn("ask", t("uncut"), "", p) + btn("uninstall", t("uninstall"), "", p)}</div></li>`;
    }).join("") + `</ul>`;
    return o + `</section>`;
  }
  function country(c) { try { return new Intl.DisplayNames([LANGS[li]], { type: "region" }).of(c) || c; } catch (_) { return c || "?"; } }

  function draw() {
    if (!root || !S) return;
    // Never redraw under someone typing or reading an opened explanation.
    const box = root.querySelector("textarea");
    if (box && (box.value || document.activeElement === box) && S.tunnel && !S.tunnel.saved && !S.error) return;
    const html = view();
    if (html !== shown) {
      const open = [...root.querySelectorAll("details")].map((d) => d.open), f = document.activeElement && root.contains(document.activeElement) ? document.activeElement.dataset : null;
      const text = box ? box.value : "";
      shown = html; root.innerHTML = html;
      root.querySelectorAll("details").forEach((d, i) => { d.open = !!open[i]; });
      const nb = root.querySelector("textarea"); if (nb) nb.value = text;
      if (f && f.act) { const b = [...root.querySelectorAll("[data-act]")].find((x) => x.dataset.act === f.act && x.dataset.v === f.v); if (b) b.focus({ preventScroll: true }); }
    }
    const n = S.blocked || 0;
    if (lastRefused >= 0 && n > lastRefused) { const w = root.querySelector(".vfv-web"); if (w) { w.classList.add("hit"); setTimeout(() => w.classList.remove("hit"), 900); } }
    lastRefused = n;
  }

  async function act(op, p) {
    const mine = gen;
    if (kind() === "pc" && S && S.guard && /-(on|off)$|install|delete|check-exit/.test(op)) { S.busy = op; S.error = ""; draw(); }
    try { const r = await call(op, p); if (mine !== gen) return; S = r; } catch (_) { if (S) { S.busy = ""; S.error = "failed"; } }
    draw();
  }
  /** Weakens the protection: only once the app has checked that it is the owner (on a PC, native/main.js asks). */
  async function weaken(why, op, p, app) { const mine = gen; if (owner && !(await owner(t(why), app ? "trusted" : "protection_off", app))) { if (mine === gen) { shown = ""; draw(); } return; } if (mine === gen) await act(op, p); }
  function turnOn(what) { if (!S.consent) { asking = what; draw(); root.querySelector("[data-act=agree]").focus(); } else act(what + "-on"); }

  function click(e) {
    const b = e.target.closest("[data-act]"); if (!b || !root.contains(b)) return;
    const a = b.dataset.act, v = b.dataset.v;
    if (a === "guard") S.guard.on ? weaken("whyOff", "guard-off") : turnOn("guard");
    else if (a === "tunnel") S.tunnel.state !== "off" ? act("tunnel-off") : turnOn("tunnel");
    else if (a === "agree") { const w = asking; asking = ""; act("consent").then(() => act(w + "-on")); root.scrollIntoView({ block: "start" }); }
    else if (a === "disagree") { asking = ""; draw(); }
    else if (a === "pick") root.querySelector("input[type=file]").click();
    else if (a === "save") act("tunnel-save", { conf: root.querySelector("textarea").value });
    else if (a === "forget") act("tunnel-delete");
    else if (a === "install") act("install");
    else if (a === "exit") act("check-exit");
    else if (a === "dns") act("settings", { which: "private-dns" });
    else if (a === "cut") act("isolate", { pkg: v, on: true });
    else if (a === "ask") { sure = v; draw(); }
    else if (a === "keep") { sure = ""; draw(); }
    else if (a === "uncut") { sure = ""; weaken("whyLet", "isolate", { pkg: v, on: false }, (S.events.find((x) => x.pkg === v) || {}).app || v); }
    else if (a === "uninstall") act("uninstall", { pkg: v });
    else if (a === "allow") weaken("whyLet", "allow", { name: v, on: true });
    else if (a === "clear") act("clear");
  }
  async function change(e) {
    if (e.target.type === "file") { const f = e.target.files[0]; if (f) act("tunnel-save", { conf: f.size > 20000 ? "" : await f.text() }); }
    else if (e.target.dataset.act === "autocut") e.target.checked ? act("auto-cut", { on: true }) : weaken("whyAuto", "auto-cut", { on: false });
    else if (e.target.dataset.act === "filter") act("tunnel-filter", { on: e.target.checked });
  }
  async function tick() {
    const mine = gen;
    if (!document.hidden && !(S && S.busy && kind() === "pc")) {
      try { const r = await call("get"); if (mine === gen && !(S && S.busy && kind() === "pc")) { S = r; draw(); } } catch (_) {}
    }
    if (mine === gen) timer = setTimeout(tick, kind() === "android" ? 1500 : 6000);
  }

  function mount(el, o) {
    unmount();
    owner = (o && o.owner) || null;
    root = el; shown = ""; lastRefused = -1; asking = "";
    const l = String((o && o.lang) || document.documentElement.lang || navigator.language || "en").slice(0, 2);
    li = Math.max(0, LANGS.indexOf(l));
    el.classList.add("vfv");
    el.addEventListener("click", click); el.addEventListener("change", change);
    call("lang", { lang: LANGS[li] }).then(tick, tick);
  }
  function unmount() {
    gen++; clearTimeout(timer);
    if (root) { root.removeEventListener("click", click); root.removeEventListener("change", change); root.classList.remove("vfv"); root.innerHTML = ""; }
    root = null; S = null;
  }
  window.VFVpn = { mount, unmount };
})();
