package com.martinb.shell;

/** The few words the guard shows outside the app's own screen, in the app's five languages. */
final class VpnTexts {
    private VpnTexts() { }

    // title, text, stop, alert channel, alert (app known), alert (site only), app cut off, why
    static String[] of(String lang) {
        switch (lang) {
            case "fr": return new String[]{"VirusFix Guard est actif", "Les sites dangereux sont bloqués pour toutes tes apps", "Arrêter", "Alertes", "{app} a voulu joindre un site dangereux : bloqué", "Site dangereux bloqué", "{app} met ton téléphone en danger : coupée d'internet", "Elle a appelé des sites dangereux plusieurs fois. Ouvre VirusFix pour la désinstaller ou la laisser se connecter."};
            case "es": return new String[]{"VirusFix Guard está activo", "Los sitios peligrosos se bloquean para todas tus apps", "Detener", "Alertas", "{app} intentó contactar un sitio peligroso: bloqueado", "Sitio peligroso bloqueado", "{app} pone tu teléfono en peligro: sin internet", "Llamó varias veces a sitios peligrosos. Abre VirusFix para desinstalarla o dejarla conectar."};
            case "pt": return new String[]{"O VirusFix Guard está ativo", "Sites perigosos são bloqueados para todos os seus apps", "Parar", "Alertas", "{app} tentou contatar um site perigoso: bloqueado", "Site perigoso bloqueado", "{app} põe seu celular em perigo: sem internet", "Chamou sites perigosos várias vezes. Abra o VirusFix para desinstalar ou deixar conectar."};
            case "de": return new String[]{"VirusFix Guard ist aktiv", "Gefährliche Seiten werden für alle deine Apps blockiert", "Beenden", "Warnungen", "{app} wollte eine gefährliche Seite erreichen: blockiert", "Gefährliche Seite blockiert", "{app} gefährdet dein Handy: vom Internet getrennt", "Sie hat mehrmals gefährliche Seiten aufgerufen. Öffne VirusFix, um sie zu deinstallieren oder wieder zu verbinden."};
            default: return new String[]{"VirusFix Guard is on", "Dangerous sites are blocked for all your apps", "Stop", "Alerts", "{app} tried to reach a dangerous site: blocked", "Dangerous site blocked", "{app} puts your phone in danger: cut off from the internet", "It called dangerous sites several times. Open VirusFix to uninstall it or let it connect."};
        }
    }
}
