#!/bin/sh
# In 1 Suite for Linux, installed with one line (no administrator rights):
#
#     curl -fsSL https://fisbal.github.io/install.sh | sh
#
# What it does:
#   - downloads the newest In 1 Suite (an AppImage) from the MartinB hub's public update channel
#   - puts it in ~/.local/share/in1suite, with an entry in the applications menu and the command "in1suite"
#   - the app then updates itself (same signed update channel as Windows and Mac): never reinstall
#
#     curl -fsSL https://fisbal.github.io/install.sh | sh -s -- --uninstall     removes it (documents are kept)
#
# The AppImage is built by fisbal/oi1 (.github/workflows/build.yml, job "linux") and copied to the hub by
# factory/mirror_updates.py. For tests: IN1_APPIMAGE=/path/to/file installs that file instead of downloading.
set -eu

NAME="In 1 Suite"
FILE="OfficeIn1.AppImage"   # the file keeps this name on purpose: the update channel depends on it
CHANNEL="https://github.com/fisbal/fisbal.github.io/releases/download/oi1-updates"
FALLBACK="https://github.com/fisbal/oi1/releases/latest/download"
ICON_URL="https://fisbal.github.io/oi1/icons/icon-512.png"

DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
APPDIR="$DATA/in1suite"
APP="$APPDIR/$FILE"
RUN="$APPDIR/in1suite"
BIN="$HOME/.local/bin"
DESKTOP="$DATA/applications/in1suite.desktop"
ICON="$DATA/icons/hicolor/512x512/apps/in1suite.png"

case "${LC_ALL:-${LC_MESSAGES:-${LANG:-en}}}" in fr*) FR=1 ;; *) FR=0 ;; esac
say() { if [ "$FR" = 1 ]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi; }
die() { say "In 1 Suite: $1" "In 1 Suite : $2" >&2; exit 1; }

refresh_menu() {
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$DATA/applications" >/dev/null 2>&1 || true; fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then gtk-update-icon-cache -q -t "$DATA/icons/hicolor" >/dev/null 2>&1 || true; fi
}

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$DESKTOP" "$ICON" "$BIN/in1suite"
  rm -rf "$APPDIR"
  refresh_menu
  say "$NAME is removed. Your documents are kept." "$NAME est désinstallé. Vos documents sont conservés."
  exit 0
fi

[ "$(uname -s)" = "Linux" ] || die "this installer is for Linux. Other devices: https://fisbal.github.io/oi1/get/" \
  "cet installateur est pour Linux. Autres appareils : https://fisbal.github.io/oi1/get/"
case "$(uname -m)" in
  x86_64 | amd64) ;;
  *) die "this computer is $(uname -m); the Linux app is made for Intel/AMD 64-bit (x86_64). Use the web version: https://fisbal.github.io/oi1/" \
         "cet ordinateur est $(uname -m) ; l'app Linux est faite pour Intel/AMD 64 bits (x86_64). Utilisez la version web : https://fisbal.github.io/oi1/" ;;
esac
[ -n "${HOME:-}" ] && [ -d "$HOME" ] || die "no home folder found." "dossier personnel introuvable."

if command -v curl >/dev/null 2>&1; then GET=curl
elif command -v wget >/dev/null 2>&1; then GET=wget
elif [ -n "${IN1_APPIMAGE:-}" ]; then GET=none
else die "curl or wget is needed (for example: sudo apt install curl)." "il faut curl ou wget (par exemple : sudo apt install curl)."
fi
# fetch URL FILE: 0 when the file was downloaded.
fetch() {
  case "$GET" in
    curl) curl -fsSL --retry 3 --connect-timeout 20 -o "$2" "$1" ;;
    wget) wget -q --tries=3 --timeout=20 -O "$2" "$1" ;;
    *) return 1 ;;
  esac
}

mkdir -p "$APPDIR" "$BIN" "$DATA/applications" "$(dirname "$ICON")"
TMP="$APPDIR/.download.$$"
trap 'rm -rf "$TMP" "$TMP.sha" "$TMP.x"' EXIT INT TERM

if [ -n "${IN1_APPIMAGE:-}" ]; then
  cp "$IN1_APPIMAGE" "$TMP"
else
  say "Downloading $NAME..." "Téléchargement de $NAME..."
  if fetch "$CHANNEL/$FILE" "$TMP" 2>/dev/null; then SRC="$CHANNEL"
  elif fetch "$FALLBACK/$FILE" "$TMP" 2>/dev/null; then SRC="$FALLBACK"
  else die "the Linux version could not be downloaded (not published yet, or no internet). Try again later, or use https://fisbal.github.io/oi1/" \
           "la version Linux n'a pas pu être téléchargée (pas encore publiée, ou pas d'internet). Réessayez plus tard, ou utilisez https://fisbal.github.io/oi1/"
  fi
  # The download is whole: same SHA-256 as the one published beside it (skipped if that small file is missing).
  if command -v sha256sum >/dev/null 2>&1 && fetch "$SRC/$FILE.sha256" "$TMP.sha" 2>/dev/null; then
    WANT=$(cut -d' ' -f1 < "$TMP.sha")
    GOT=$(sha256sum "$TMP" | cut -d' ' -f1)
    [ "$WANT" = "$GOT" ] || die "the download is damaged (checksum differs). Run the command again." \
                                "le téléchargement est abîmé (somme de contrôle différente). Relancez la commande."
  fi
fi

# A real program, not an error page: starts with the ELF mark and is larger than 1 MB.
MAGIC=$(dd if="$TMP" bs=1 skip=1 count=3 2>/dev/null || true)
SIZE=$(wc -c < "$TMP" | tr -d ' ')
[ "$MAGIC" = "ELF" ] && [ "$SIZE" -gt 1000000 ] || die "the downloaded file is not the app. Try again later." \
                                                       "le fichier téléchargé n'est pas l'app. Réessayez plus tard."
chmod 755 "$TMP"
mv -f "$TMP" "$APP"

# The launcher: an AppImage normally opens with FUSE; where FUSE is missing (some new systems, containers,
# Chromebooks) it unpacks itself instead, a little slower to start. Either way the app knows its own file,
# which is what it replaces when it updates itself.
cat > "$RUN" <<EOF
#!/bin/sh
APP="$APP"
if [ -e /dev/fuse ] && { command -v fusermount >/dev/null 2>&1 || command -v fusermount3 >/dev/null 2>&1; }; then
  exec "\$APP" "\$@"
fi
APPIMAGE_EXTRACT_AND_RUN=1 exec "\$APP" "\$@"
EOF
chmod 755 "$RUN"
ln -sf "$RUN" "$BIN/in1suite"

# The icon: from the site, or else the one inside the app.
if ! fetch "$ICON_URL" "$ICON" 2>/dev/null; then
  rm -f "$ICON"
  mkdir -p "$TMP.x"
  if (cd "$TMP.x" && "$APP" --appimage-extract '*.png' >/dev/null 2>&1); then
    PNG=$(find "$TMP.x" -maxdepth 2 -name '*.png' 2>/dev/null | head -n 1)
    if [ -n "$PNG" ]; then cp -L "$PNG" "$ICON" 2>/dev/null || true; fi
  fi
  rm -rf "$TMP.x"
fi

cat > "$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=$NAME
GenericName=Office suite
GenericName[fr]=Suite bureautique
Comment=Letters, sheets, slides, PDF, notes and mail in one app
Comment[fr]=Lettres, tableurs, présentations, PDF, notes et courriel dans une seule app
Exec="$RUN" %U
Icon=$ICON
Terminal=false
Categories=Office;
StartupWMClass=OfficeIn1
EOF
chmod 644 "$DESKTOP"
refresh_menu

say "$NAME is installed. Open it from the applications menu, or type: in1suite" \
    "$NAME est installé. Ouvrez-le depuis le menu des applications, ou tapez : in1suite"
say "It updates itself: no need to run this again." "Il se met à jour tout seul : inutile de relancer cette commande."
case ":$PATH:" in
  *":$BIN:"*) ;;
  *) say "(The command in1suite works in a new terminal once $BIN is in your PATH.)" \
         "(La commande in1suite marche dans un nouveau terminal une fois $BIN dans votre PATH.)" ;;
esac
