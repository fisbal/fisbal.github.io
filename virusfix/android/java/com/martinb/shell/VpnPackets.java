package com.martinb.shell;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * VirusFix Guard: everything about packets and names that needs no Android class, so it is tested on a plain
 * Java machine (virusfix/tests/VpnPacketsTest.java). IPv4 only: the tunnel hands out one IPv4 DNS address.
 */
final class VpnPackets {
    private VpnPackets() { }

    /** One DNS question read from the tunnel. */
    static final class Query {
        byte[] src, dst;
        int srcPort;
        byte[] dns;      // the DNS message, without IP and UDP headers
        String name;     // lower case, without the final dot
        int type;
        int questionEnd; // offset in dns just after the question
    }

    static int u16(byte[] b, int o) { return ((b[o] & 255) << 8) | (b[o + 1] & 255); }
    static void put16(byte[] b, int o, int v) { b[o] = (byte) (v >> 8); b[o + 1] = (byte) v; }

    /** Header length of a whole, unfragmented IPv4 packet, or -1. */
    private static int ipv4Header(byte[] p, int len) {
        if (len < 20 || (p[0] >> 4 & 15) != 4) return -1;
        int ihl = (p[0] & 15) * 4;
        if (ihl < 20 || len < ihl || u16(p, 2) > len || u16(p, 2) < ihl) return -1;
        if ((u16(p, 6) & 0x3FFF) != 0) return -1; // a fragment
        return ihl;
    }

    /** The DNS question carried by this packet, or null when it is anything else. */
    static Query parse(byte[] p, int len) {
        int ihl = ipv4Header(p, len);
        if (ihl < 0 || p[9] != 17) return null;
        int total = u16(p, 2);
        if (total < ihl + 8 + 12 || u16(p, ihl + 2) != 53) return null;
        int udpLen = u16(p, ihl + 4);
        if (udpLen < 20 || ihl + udpLen > total) return null;
        Query q = new Query();
        q.src = Arrays.copyOfRange(p, 12, 16);
        q.dst = Arrays.copyOfRange(p, 16, 20);
        q.srcPort = u16(p, ihl);
        q.dns = Arrays.copyOfRange(p, ihl + 8, ihl + udpLen);
        return readQuestion(q) ? q : null;
    }

    static boolean readQuestion(Query q) {
        byte[] d = q.dns;
        if (d.length < 17 || (d[2] & 0x80) != 0 || u16(d, 4) != 1) return false;
        StringBuilder sb = new StringBuilder();
        int o = 12;
        while (true) {
            if (o >= d.length) return false;
            int n = d[o++] & 255;
            if (n == 0) break;
            if (n > 63 || o + n > d.length || sb.length() + n > 254) return false;
            if (sb.length() > 0) sb.append('.');
            for (int i = 0; i < n; i++) sb.append((char) (d[o + i] & 255));
            o += n;
        }
        if (o + 4 > d.length) return false;
        q.name = sb.toString().toLowerCase(Locale.ROOT);
        q.type = u16(d, o);
        q.questionEnd = o + 4;
        return true;
    }

    /** An answer with no records: rcode 3 = "this name does not exist" (blocked), 2 = "server failure". */
    static byte[] refuse(Query q, int rcode) {
        byte[] r = Arrays.copyOf(q.dns, q.questionEnd);
        r[2] = (byte) (0x80 | (q.dns[2] & 0x79)); // answer, same opcode and "recursion desired"
        r[3] = (byte) (0x80 | rcode);
        put16(r, 4, 1); put16(r, 6, 0); put16(r, 8, 0); put16(r, 10, 0);
        return r;
    }

    /** Wraps a DNS answer into the UDP/IPv4 packet that goes back to the asking app. */
    static byte[] reply(Query q, byte[] dns) {
        int len = 28 + dns.length;
        byte[] p = new byte[len];
        p[0] = 0x45;
        put16(p, 2, len);
        p[8] = 64; p[9] = 17;
        System.arraycopy(q.dst, 0, p, 12, 4);
        System.arraycopy(q.src, 0, p, 16, 4);
        put16(p, 10, checksum(p, 0, 20, 0));
        put16(p, 20, 53);
        put16(p, 22, q.srcPort);
        put16(p, 24, 8 + dns.length);
        System.arraycopy(dns, 0, p, 28, dns.length);
        int c = checksum(p, 20, 8 + dns.length, pseudo(p, 17, 8 + dns.length));
        put16(p, 26, c == 0 ? 0xFFFF : c);
        return p;
    }

    /** For a TCP packet (DNS over TCP or TLS to our address): the reset that makes the phone use UDP at once. */
    static byte[] tcpReset(byte[] in, int len) {
        int ihl = ipv4Header(in, len);
        if (ihl < 0 || in[9] != 6 || u16(in, 2) < ihl + 20) return null;
        int flags = in[ihl + 13] & 255;
        if ((flags & 4) != 0) return null; // never answer a reset
        int data = u16(in, 2) - ihl - ((in[ihl + 12] >> 4 & 15) * 4);
        if (data < 0) return null;
        byte[] p = new byte[40];
        p[0] = 0x45; put16(p, 2, 40); p[8] = 64; p[9] = 6;
        System.arraycopy(in, 16, p, 12, 4);
        System.arraycopy(in, 12, p, 16, 4);
        put16(p, 10, checksum(p, 0, 20, 0));
        System.arraycopy(in, ihl + 2, p, 20, 2);
        System.arraycopy(in, ihl, p, 22, 2);
        p[32] = 0x50;
        if ((flags & 16) != 0) {
            System.arraycopy(in, ihl + 8, p, 24, 4); // seq = their ack
            p[33] = 4;
        } else {
            long ack = ((long) u16(in, ihl + 4) << 16 | u16(in, ihl + 6)) + data + ((flags & 2) != 0 ? 1 : 0) + ((flags & 1) != 0 ? 1 : 0);
            put16(p, 28, (int) (ack >> 16) & 0xFFFF); put16(p, 30, (int) ack & 0xFFFF);
            p[33] = 20;
        }
        put16(p, 36, checksum(p, 20, 20, pseudo(p, 6, 20)));
        return p;
    }

    private static int pseudo(byte[] p, int proto, int len) {
        return u16(p, 12) + u16(p, 14) + u16(p, 16) + u16(p, 18) + proto + len;
    }

    static int checksum(byte[] b, int off, int len, int start) {
        long s = start;
        for (int i = 0; i + 1 < len; i += 2) s += u16(b, off + i);
        if ((len & 1) != 0) s += (b[off + len - 1] & 255) << 8;
        while (s >> 16 != 0) s = (s & 0xFFFF) + (s >> 16);
        return (int) (~s & 0xFFFF);
    }

    /** What an upstream answer says. */
    static final class Answer {
        int rcode, ttl;
        boolean authority;
        boolean nullAddress; // 0.0.0.0 or ::, how some filtering services say "blocked"
    }

    static Answer readAnswer(byte[] d) {
        if (d == null || d.length < 12 || (d[2] & 0x80) == 0) return null;
        Answer a = new Answer();
        a.rcode = d[3] & 15;
        a.authority = u16(d, 8) > 0;
        a.ttl = 300;
        try {
            int o = 12;
            for (int i = 0; i < u16(d, 4); i++) o = skipName(d, o) + 4;
            int records = u16(d, 6) + u16(d, 8);
            for (int i = 0; i < records; i++) {
                o = skipName(d, o);
                int type = u16(d, o), n = u16(d, o + 8);
                long ttl = ((long) u16(d, o + 4) << 16) | u16(d, o + 6);
                a.ttl = (int) Math.min(a.ttl, ttl);
                o += 10;
                if (i < u16(d, 6) && (type == 1 && n == 4 || type == 28 && n == 16)) {
                    boolean zero = true;
                    for (int k = 0; k < n; k++) if (d[o + k] != 0) zero = false;
                    a.nullAddress |= zero;
                }
                o += n;
            }
        } catch (ArrayIndexOutOfBoundsException e) {
            a.ttl = 0; // cut short: pass it on, never keep it
        }
        return a;
    }

    /** Android keeps answers for as long as they say. Never longer than this, so an app that is cut off loses the
     *  sites it had just looked up as well. Our own copy still answers at once in the meantime. */
    static final int KEEP = 30;
    static void shorten(byte[] d) {
        try {
            int o = 12;
            for (int i = 0; i < u16(d, 4); i++) o = skipName(d, o) + 4;
            int records = u16(d, 6) + u16(d, 8);
            for (int i = 0; i < records; i++) {
                o = skipName(d, o);
                if (u16(d, o + 4) != 0 || u16(d, o + 6) > KEEP) { put16(d, o + 4, 0); put16(d, o + 6, KEEP); }
                o += 10 + u16(d, o + 8);
            }
        } catch (ArrayIndexOutOfBoundsException ignored) { }
    }

    private static int skipName(byte[] d, int o) {
        while (true) {
            int n = d[o] & 255;
            if (n == 0) return o + 1;
            if ((n & 0xC0) == 0xC0) return o + 2;
            o += n + 1;
        }
    }

    // ---------- names ----------

    // Same list as shield-rules.js: co.uk, com.br… count as one ending.
    static final Set<String> SECOND_LEVEL = new HashSet<>(Arrays.asList("co", "com", "net", "org", "gov", "gouv", "ac", "edu", "qc", "on", "bc"));

    static String siteOf(String host) {
        String[] p = host.split("\\.");
        if (p.length <= 2) return host;
        int n = SECOND_LEVEL.contains(p[p.length - 2]) && p[p.length - 1].length() == 2 ? 3 : 2;
        StringBuilder sb = new StringBuilder();
        for (int i = p.length - n; i < p.length; i++) { if (sb.length() > 0) sb.append('.'); sb.append(p[i]); }
        return sb.toString();
    }

    /** The names to look up in the world list for one host: itself, its parents, down to the site (as in shield.js). */
    static List<String> hostKeys(String host) {
        String h = host.startsWith("www.") ? host.substring(4) : host;
        String site = siteOf(h), cur = h;
        LinkedHashSet<String> out = new LinkedHashSet<>();
        out.add(h);
        while (!cur.equals(site) && cur.indexOf('.') >= 0 && out.size() < 8) {
            cur = cur.substring(cur.indexOf('.') + 1);
            out.add(cur);
        }
        out.add(site);
        return new ArrayList<>(out);
    }

    /** Names that only the network you are on can answer: printers, the router, a company's own sites. */
    static boolean isLocalName(String n) {
        return n.indexOf('.') < 0 || n.endsWith(".local") || n.endsWith(".lan") || n.endsWith(".home") || n.endsWith(".internal")
                || n.endsWith(".home.arpa") || n.endsWith(".localdomain") || n.endsWith(".fritz.box") || n.equals("fritz.box");
    }

    // ---------- WireGuard file ----------

    /** With the filter on, the tunnel asks a malware-blocking DNS service instead of the provider's plain one. */
    static String withSafeDns(String conf) {
        StringBuilder out = new StringBuilder();
        for (String line : conf.replace("\r", "").split("\n")) {
            if (line.trim().toLowerCase(Locale.ROOT).matches("dns\\s*=.*")) continue;
            out.append(line).append('\n');
            if (line.trim().equalsIgnoreCase("[Interface]")) out.append("DNS = 9.9.9.9, 149.112.112.112\n");
        }
        return out.toString();
    }

    /** True when the file sends ALL IPv4 traffic through the tunnel; otherwise the address is hidden only in part. */
    static boolean coversEverything(String conf) {
        Set<String> nets = new HashSet<>();
        for (String line : conf.replace("\r", "").split("\n")) {
            String t = line.trim().toLowerCase(Locale.ROOT);
            if (t.matches("allowedips\\s*=.*")) for (String n : t.substring(t.indexOf('=') + 1).split(",")) nets.add(n.trim());
        }
        return nets.contains("0.0.0.0/0") || nets.contains("0.0.0.0/1") && nets.contains("128.0.0.0/1");
    }
}
