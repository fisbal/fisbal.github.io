package com.martinb.shell;

import java.io.ByteArrayInputStream;
import java.util.Arrays;

/** Plain Java checks of the guard's packets, names and list (no Android needed). Run by .github/workflows/virusfix-vpn-test.yml. */
public class VpnPacketsTest {
    static int n = 0;
    static void ok(boolean b, String what) { n++; if (!b) throw new AssertionError(what); }

    static byte[] question(String name, int type, int port) {
        byte[] d = new byte[12 + name.length() + 2 + 4];
        d[0] = 0x12; d[1] = 0x34; d[2] = 1; d[5] = 1;
        int o = 12;
        for (String l : name.split("\\.")) { d[o++] = (byte) l.length(); for (char c : l.toCharArray()) d[o++] = (byte) c; }
        o++;
        VpnPackets.put16(d, o, type); VpnPackets.put16(d, o + 2, 1);
        byte[] p = new byte[28 + d.length];
        p[0] = 0x45; VpnPackets.put16(p, 2, p.length); p[8] = 64; p[9] = 17;
        byte[] a = {10, 111, (byte) 222, 1}, b = {10, 111, (byte) 222, 2};
        System.arraycopy(a, 0, p, 12, 4); System.arraycopy(b, 0, p, 16, 4);
        VpnPackets.put16(p, 20, port); VpnPackets.put16(p, 22, 53); VpnPackets.put16(p, 24, 8 + d.length);
        System.arraycopy(d, 0, p, 28, d.length);
        return p;
    }

    static int sum(byte[] p, int off, int len, int start) { return VpnPackets.checksum(p, off, len, start); }

    public static void main(String[] x) throws Exception {
        byte[] p = question("Login.Evil-Bank.Example", 28, 40000);
        VpnPackets.Query q = VpnPackets.parse(p, p.length);
        ok(q != null && q.name.equals("login.evil-bank.example") && q.type == 28 && q.srcPort == 40000, "question read");

        byte[] r = VpnPackets.reply(q, VpnPackets.refuse(q, 3));
        ok(sum(r, 0, 20, 0) == 0, "ip checksum");
        int pseudo = VpnPackets.u16(r, 12) + VpnPackets.u16(r, 14) + VpnPackets.u16(r, 16) + VpnPackets.u16(r, 18) + 17 + r.length - 20;
        ok(sum(r, 20, r.length - 20, pseudo) == 0, "udp checksum");
        ok(r[15] == 2 && r[19] == 1 && VpnPackets.u16(r, 22) == 40000 && VpnPackets.u16(r, 20) == 53, "goes back to the asker");
        ok(r[28] == 0x12 && r[29] == 0x34 && (r[31] & 15) == 3 && (r[30] & 0x80) != 0, "says no such name");

        // Broken packets never crash and never count as questions.
        for (int i = 0; i < p.length; i++) { VpnPackets.parse(p, i); VpnPackets.tcpReset(p, i); }
        java.util.Random rnd = new java.util.Random(7);
        for (int i = 0; i < 300000; i++) {
            byte[] f = p.clone();
            for (int k = 0; k < 4; k++) f[rnd.nextInt(f.length)] = (byte) rnd.nextInt();
            VpnPackets.parse(f, f.length); VpnPackets.tcpReset(f, f.length); VpnPackets.readAnswer(Arrays.copyOfRange(f, 28, f.length));
        }

        byte[] syn = new byte[40];
        syn[0] = 0x45; VpnPackets.put16(syn, 2, 40); syn[9] = 6; syn[15] = 1; syn[19] = 2;
        VpnPackets.put16(syn, 20, 5555); VpnPackets.put16(syn, 22, 853); syn[27] = 9; syn[32] = 0x50; syn[33] = 2;
        byte[] rst = VpnPackets.tcpReset(syn, 40);
        ok(rst != null && rst[33] == 20 && rst[31] == 10 && VpnPackets.u16(rst, 20) == 853 && VpnPackets.u16(rst, 22) == 5555, "tcp reset");
        ok(sum(rst, 20, 20, VpnPackets.u16(rst, 12) + VpnPackets.u16(rst, 14) + VpnPackets.u16(rst, 16) + VpnPackets.u16(rst, 18) + 26) == 0, "tcp checksum");
        ok(VpnPackets.tcpReset(rst, 40) == null, "no reset for a reset");

        // An answer 0.0.0.0 with a 60 s life.
        byte[] a = Arrays.copyOf(q.dns, q.dns.length + 16);
        a[2] = (byte) 0x81; a[7] = 1;
        int o = q.dns.length;
        a[o] = (byte) 0xC0; a[o + 1] = 12; a[o + 3] = 1; a[o + 5] = 1; a[o + 9] = 60; a[o + 11] = 4;
        VpnPackets.Answer an = VpnPackets.readAnswer(a);
        ok(an.nullAddress && an.ttl == 60 && an.rcode == 0 && !an.authority, "answer read");
        a[o + 12] = 1;
        ok(!VpnPackets.readAnswer(a).nullAddress, "a real address");

        VpnPackets.shorten(a);
        ok(VpnPackets.readAnswer(a).ttl == 30 && a[o + 12] == 1, "answers live 30 s at most");
        a[o + 9] = 5; VpnPackets.shorten(a);
        ok(VpnPackets.readAnswer(a).ttl == 5, "a shorter life stays");

        // Same keys as hostKeys() in shield.js.
        ok(VpnPackets.hostKeys("a.b.shop.co.uk").equals(Arrays.asList("a.b.shop.co.uk", "b.shop.co.uk", "shop.co.uk")), "keys co.uk");
        ok(VpnPackets.hostKeys("www.evil.com").equals(Arrays.asList("evil.com")), "keys www");
        ok(VpnPackets.isLocalName("printer.local") && VpnPackets.isLocalName("router") && !VpnPackets.isLocalName("local.example.com"), "local names");

        String h = VpnWorldList.sha256("evil.com");
        long[] list = VpnWorldList.parse(new ByteArrayInputStream(("ffffffffffffff\nnot a line\n" + h.substring(2, 16) + "\r\n").getBytes("US-ASCII")));
        ok(list.length == 2 && Arrays.binarySearch(list, Long.parseLong(h.substring(2, 16), 16)) >= 0, "list");

        String c = "[Interface]\r\nPrivateKey = k\r\nDNS = 10.2.0.1\r\n\r\n[Peer]\r\nAllowedIPs = 0.0.0.0/0, ::/0\r\n";
        String s = VpnPackets.withSafeDns(c);
        ok(s.contains("DNS = 9.9.9.9") && !s.contains("10.2.0.1") && VpnPackets.coversEverything(c) && !VpnPackets.coversEverything("AllowedIPs = 10.0.0.0/8"), "tunnel file");
        System.out.println(n + " checks passed");
    }
}
