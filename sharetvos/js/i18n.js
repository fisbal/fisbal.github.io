const T = {
  en: {
    tagline: 'Watch the same video at the same second, in any country.',
    name: 'Your name', namePh: 'e.g. Martin', create: 'Create a room', or: 'or', code: 'Room code', join: 'Join the room',
    back: 'Go back to room {x}', codeTell: 'Join room {x}', codeHint: '6 letters and numbers, sent by the person who created the room',
    room: 'Room', copy: 'Copy the code', copied: 'Code copied', share: 'Invite', shareText: 'Watch with me on ShareTVOS! Room code: {x}', linkCopied: 'Invitation copied',
    people: 'People', playlist: 'Playlist', chat: 'Chat', leave: 'Leave', add: 'Add video', addTitle: 'Add a video', addPh: 'Paste a YouTube link', addHint: 'YouTube links, or the direct address of a video file (.mp4, .webm).', cancel: 'Cancel',
    emptyTitle: 'What are we watching?', emptyText: 'A YouTube link, or a video or photos from your device. It starts for everybody at the same moment.',
    play: 'Play', pause: 'Pause', next: 'Next video', full: 'Full screen', mute: 'Mute', unmute: 'Sound on', volume: 'Volume', position: 'Position',
    you: 'you', away: 'away', remote: 'has the remote', askRemote: 'Ask for the remote', takeRemote: 'Take the remote', askSent: 'Asked {x} for the remote',
    askGot: '{x} would like the remote', give: 'Give it', notNow: 'Not now', giveTo: 'Give the remote to {x}', free: 'Everybody can use the remote', message: 'Message {x}', private: 'Private', backTo: 'Back',
    chatPh: 'Message everybody…', send: 'Send', emoji: 'Emoji', chatEmpty: 'Say hello to the room.', dmEmpty: 'Only you and {x} can read this. It disappears when you close the page.', drop: 'Remove from the playlist', listEmpty: 'The playlist is empty.', by: 'added by {x}',
    tapSound: 'Tap for sound', tapStart: 'Tap to come back to the room', connecting: 'Opening the room…', reconnecting: 'Finding the room again. The video goes on.',
    sync: 'In sync', syncing: 'Catching up…', paused: 'Paused', live: 'Live', video: 'YouTube video',
    weak: 'weak connection',
    own: 'Choose videos or photos from this device', ownHint: 'They go straight to the people in the room, who pass them on to each other. Nothing is put online. Keep this page open until everybody has them.',
    filmComes: 'The film is on its way', filmText: 'It starts by itself when everybody has enough of it. The person with the remote can start it now.', photoComes: 'The photo is on its way…',
    'err.big': 'This file is too big (4 GB at most).', 'err.format': 'Browsers cannot play this kind of file. MP4 works everywhere.', 'err.photo': 'This photo cannot be opened here.',
    photos: 'Photos & videos', backBy: 'Back {x} seconds', forthBy: 'Forward {x} seconds', unfull: 'Leave full screen', showControls: 'Show the buttons', micOn: 'Turn the microphone on', micOff: 'Turn the microphone off', camOn: 'Turn the camera on', camOff: 'Turn the camera off', micIsOn: 'microphone on', noLink: 'voice and camera cannot reach you',
    'err.mic': 'This app or browser does not allow the microphone here.', 'err.cam': 'This app or browser does not allow the camera here.', 'err.nomic': 'No microphone found.', 'err.nocam': 'No camera found.',
    'sys.joined': '{n} joined', 'sys.back': '{n} is back', 'sys.away': '{n} left', 'sys.crown': '{n} has the remote', 'sys.added': '{n} added {x}', 'sys.freeOn': 'Everybody can use the remote', 'sys.freeOff': 'Only {n} can use the remote', aVideo: 'a video',
    'err.name': 'Write your name first.', 'err.code': 'The code has 6 letters and numbers.', 'err.noRoom': 'No room is open with this code. Check it with the person who invited you.', 'err.full': 'This room already has 10 people.', 'err.twice': 'This room is open in another tab.',
    'err.remote': 'Only the person with the remote can do that.', 'err.link': 'This is not a YouTube link or a video file address.', 'err.list': 'The playlist is full (50 videos).', 'err.slow': 'One moment, that is a lot of messages.', 'err.away': 'This person is not in the room right now.', 'err.offline': 'Not connected yet. Try again in a moment.',
    'err.embed': 'The owner of this video only allows it on YouTube itself. Choose another one.', 'err.video': 'This video cannot be played. It may be private or deleted.', 'err.youtube': 'YouTube does not answer on this connection.',
  },
  fr: {
    tagline: 'Regardez la même vidéo à la même seconde, dans tous les pays.',
    name: 'Votre nom', namePh: 'ex. Martin', create: 'Créer un salon', or: 'ou', code: 'Code du salon', join: 'Rejoindre le salon',
    back: 'Revenir au salon {x}', codeTell: 'Rejoindre le salon {x}', codeHint: '6 lettres et chiffres, envoyés par la personne qui a créé le salon',
    room: 'Salon', copy: 'Copier le code', copied: 'Code copié', share: 'Inviter', shareText: 'Regarde avec moi sur ShareTVOS ! Code du salon : {x}', linkCopied: 'Invitation copiée',
    people: 'Présents', playlist: 'Liste', chat: 'Discussion', leave: 'Quitter', add: 'Ajouter une vidéo', addTitle: 'Ajouter une vidéo', addPh: 'Collez un lien YouTube', addHint: 'Liens YouTube, ou adresse directe d’un fichier vidéo (.mp4, .webm).', cancel: 'Annuler',
    emptyTitle: 'On regarde quoi ?', emptyText: 'Un lien YouTube, ou une vidéo ou des photos de votre appareil. Tout démarre pour tout le monde au même moment.',
    play: 'Lecture', pause: 'Pause', next: 'Vidéo suivante', full: 'Plein écran', mute: 'Couper le son', unmute: 'Remettre le son', volume: 'Volume', position: 'Position',
    you: 'vous', away: 'absent', remote: 'a la télécommande', askRemote: 'Demander la télécommande', takeRemote: 'Prendre la télécommande', askSent: 'Télécommande demandée à {x}',
    askGot: '{x} aimerait la télécommande', give: 'La donner', notNow: 'Pas maintenant', giveTo: 'Donner la télécommande à {x}', free: 'Tout le monde peut utiliser la télécommande', message: 'Écrire à {x}', private: 'Privé', backTo: 'Retour',
    chatPh: 'Écrire à tous…', send: 'Envoyer', emoji: 'Émojis', chatEmpty: 'Dites bonjour au salon.', dmEmpty: 'Seuls vous et {x} pouvez lire ceci. Tout disparaît quand vous fermez la page.', drop: 'Retirer de la liste', listEmpty: 'La liste est vide.', by: 'ajoutée par {x}',
    tapSound: 'Touchez pour le son', tapStart: 'Touchez pour revenir dans le salon', connecting: 'Ouverture du salon…', reconnecting: 'On retrouve le salon. La vidéo continue.',
    sync: 'Synchronisé', syncing: 'Rattrapage…', paused: 'En pause', live: 'En direct', video: 'Vidéo YouTube',
    weak: 'connexion faible',
    own: 'Choisir des vidéos ou des photos de cet appareil', ownHint: 'Elles vont directement aux personnes du salon, qui se les transmettent entre elles. Rien n’est mis en ligne. Gardez cette page ouverte jusqu’à ce que tout le monde les ait.',
    filmComes: 'Le film arrive', filmText: 'Il démarre tout seul quand chacun en a assez reçu. La personne qui a la télécommande peut le lancer maintenant.', photoComes: 'La photo arrive…',
    'err.big': 'Ce fichier est trop lourd (4 Go au maximum).', 'err.format': 'Les navigateurs ne peuvent pas lire ce type de fichier. Le MP4 marche partout.', 'err.photo': 'Cette photo ne peut pas être ouverte ici.',
    photos: 'Photos et vidéos', backBy: 'Reculer de {x} secondes', forthBy: 'Avancer de {x} secondes', unfull: 'Quitter le plein écran', showControls: 'Afficher les boutons', micOn: 'Allumer le micro', micOff: 'Couper le micro', camOn: 'Allumer la caméra', camOff: 'Couper la caméra', micIsOn: 'micro allumé', noLink: 'voix et caméra ne passent pas jusqu’à vous',
    'err.mic': 'Cette application ou ce navigateur ne permet pas le micro ici.', 'err.cam': 'Cette application ou ce navigateur ne permet pas la caméra ici.', 'err.nomic': 'Aucun micro trouvé.', 'err.nocam': 'Aucune caméra trouvée.',
    'sys.joined': '{n} est arrivé(e)', 'sys.back': '{n} est de retour', 'sys.away': '{n} est parti(e)', 'sys.crown': '{n} a la télécommande', 'sys.added': '{n} a ajouté {x}', 'sys.freeOn': 'Tout le monde peut utiliser la télécommande', 'sys.freeOff': 'Seul(e) {n} peut utiliser la télécommande', aVideo: 'une vidéo',
    'err.name': 'Écrivez d’abord votre nom.', 'err.code': 'Le code a 6 lettres et chiffres.', 'err.noRoom': 'Aucun salon n’est ouvert avec ce code. Vérifiez-le avec la personne qui vous a invité.', 'err.full': 'Ce salon compte déjà 10 personnes.', 'err.twice': 'Ce salon est ouvert dans un autre onglet.',
    'err.remote': 'Seule la personne qui a la télécommande peut faire cela.', 'err.link': 'Ce n’est ni un lien YouTube ni l’adresse d’un fichier vidéo.', 'err.list': 'La liste est pleine (50 vidéos).', 'err.slow': 'Un instant, cela fait beaucoup de messages.', 'err.away': 'Cette personne n’est pas dans le salon en ce moment.', 'err.offline': 'Pas encore connecté. Réessayez dans un instant.',
    'err.embed': 'Le propriétaire de cette vidéo ne l’autorise que sur YouTube. Choisissez-en une autre.', 'err.video': 'Cette vidéo ne peut pas être lue. Elle est peut-être privée ou supprimée.', 'err.youtube': 'YouTube ne répond pas sur cette connexion.',
  },
};
export const langs = Object.keys(T);
let lang = 'en';
export const getLang = () => lang;
export function setLang(l) {
  lang = T[l] ? l : 'en';
  document.documentElement.lang = lang;
}
export const t = (k, v) => (T[lang][k] ?? T.en[k] ?? k).replace(/\{(\w)\}/g, (_, x) => v?.[x] ?? (typeof v === 'string' ? v : ''));
export const words = T;
