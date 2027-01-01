package com.martinb.gpsos.watch;

/** A turn in a few words, short enough for a watch. */
final class Words {
    static String turn(Phone p, String type, String mod) {
        boolean left = mod.contains("left"), right = mod.contains("right");
        if (type.equals("arrive")) return p.l("Arrive", "Arrivée");
        if (type.contains("round") || type.contains("rotary")) return p.l("Roundabout", "Rond-point");
        if (mod.equals("uturn")) return p.l("Turn around", "Demi-tour");
        if (type.equals("off ramp")) return p.l("Take the exit", "Prenez la sortie");
        if (mod.startsWith("slight") || type.equals("fork")) return left ? p.l("Keep left", "Restez à gauche") : right ? p.l("Keep right", "Restez à droite") : p.l("Straight on", "Tout droit");
        if (left) return p.l("Turn left", "À gauche");
        if (right) return p.l("Turn right", "À droite");
        return p.l("Straight on", "Tout droit");
    }

    private Words() { }
}
