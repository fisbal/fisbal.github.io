package com.martinb.gpsos.watch;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/** A stand-in for the phone in the tests: a real walk along Rue Fraser in Québec City, with the real map pieces (OpenStreetMap, OpenFreeMap). */
final class Scenes {
    static final double LAT = 46.803898156794084, LNG = -71.22553737627035, HEADING = 48.89;
    static final String LINE = "gvs|G~{vqLcDnEu@}A}@iBy@gBwAyC{B_Fe@}@c@{@GOIO_@u@_B}C]d@kCyF_@w@MW_AoBa@j@iAgCo@t@Yb@[\\eAaCs@_B]}@JGy@sCQi@EQk@kBY}@i@kBSs@M_@EMAI]{@EMCG{AyEEQCIGQa@oAaA}CGQAACICIGQMYCGEMAAy@yBACAA?AA?A?A?A@CBMJIJWXOLQPMNKHONYZUT?BA???ACEIEKCGEKCGAC?ACDC???C@CAAAA??AABA@CDEBA@A@EFQe@";

    static void tell(String path, String json) { Phone.I.receive(path, json.getBytes(StandardCharsets.UTF_8), null); }

    static void live(String more) {
        tell("/k/live", "{\"nav\":true,\"lang\":\"en\",\"mode\":\"foot\",\"snd\":true,\"lat\":" + LAT + ",\"lng\":" + LNG + ",\"h\":" + HEADING + ",\"kmh\":5,\"id\":\"r1\",\"i\":2,\"t\":\"turn\",\"m\":\"left\",\"ds\":\"80 m\",\"d\":80,\"leg\":523,\"s\":60,\"r\":\"Av. De Salaberry\",\"eta\":\"10:28\",\"km\":\"1.5 km\",\"nm\":\"right\",\"nd\":\"22 m\"" + more + "}");
    }

    /** The phone's answers to what the watch asks. `heard` remembers the questions. */
    static final StringBuilder heard = new StringBuilder();

    static void phone() {
        heard.setLength(0);
        Phone.I.out = (path, data) -> {
            String q = new String(data, StandardCharsets.UTF_8);
            Phone.I.main.post(() -> answer(q));
        };
    }

    private static void answer(String q) {
        try {
            JSONObject j = new JSONObject(q);
            String c = j.getString("c");
            heard.append(c).append(' ');
            if (c.equals("trip")) tell("/k/trip", new JSONObject().put("id", "r1").put("g", LINE).toString());
            if (c.equals("tile")) {
                InputStream in = Scenes.class.getResourceAsStream("/map/" + j.getInt("x") + "_" + j.getInt("y"));
                if (in == null) return;
                ByteArrayOutputStream o = new ByteArrayOutputStream();
                byte[] b = new byte[8192];
                for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
                byte[] all = o.toByteArray();
                int size = 60000, n = (all.length + size - 1) / size;
                for (int i = 0; i < n; i++) Phone.I.receive("/k/tile/" + j.getInt("x") + "/" + j.getInt("y") + "/" + i + "/" + n + "/r", Arrays.copyOfRange(all, i * size, Math.min(all.length, (i + 1) * size)), null);
            }
            if (c.equals("near")) tell("/k/list", "{\"t\":\"Nearby\",\"l\":[{\"n\":\"Caf\u00e9 Krieghoff\",\"s\":\"40 m\",\"k\":\"cafe\",\"la\":46.80420,\"lo\":-71.22520},{\"n\":\"Boulangerie Artisanale\",\"s\":\"60 m\",\"k\":\"bakery\",\"la\":46.80390,\"lo\":-71.22540},{\"n\":\"Brunet\",\"s\":\"60 m\",\"k\":\"pharmacy\",\"la\":46.80480,\"lo\":-71.22600},{\"n\":\"Brasserie Cartier\",\"s\":\"90 m\",\"k\":\"restaurant\",\"la\":46.80500,\"lo\":-71.22600}]}");
            if (c.equals("home")) tell("/k/msg", "{\"t\":\"Home is not saved yet. Add it in My places on your phone.\"}");
            if (c.equals("end")) tell("/k/done", "{}");
        } catch (Exception e) { throw new IllegalStateException(e); }
    }

    private Scenes() { }
}
