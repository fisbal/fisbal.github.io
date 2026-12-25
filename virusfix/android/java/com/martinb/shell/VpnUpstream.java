package com.martinb.shell;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;

import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Sends the allowed questions on, encrypted (DNS over TLS, RFC 7858): Quad9 first, then Cloudflare's
 * malware-blocking service. When a network blocks both, the network's own DNS answers, so the internet never
 * stops, and `encrypted` turns false so the screen says it. Connections stay open: later questions skip the handshake.
 */
final class VpnUpstream {
    interface Net {
        boolean protect(Socket s);
        boolean protect(DatagramSocket s);
        /** The DNS servers of the Wi-Fi or mobile network under the tunnel. */
        List<InetAddress> networkDns();
    }

    static final class Server {
        final String ip, host, label;
        final Deque<SSLSocket> idle = new ArrayDeque<>();
        volatile long downUntil;
        Server(String ip, String host, String label) { this.ip = ip; this.host = host; this.label = label; }
    }

    static final class Result { byte[] dns; String by; boolean filtering; }

    private static final int CONNECT = 2500, READ = 4000;
    private static final long REST = 30_000L;

    private final Net net;
    private final Server[] servers = {
            new Server("9.9.9.9", "dns.quad9.net", "Quad9"),
            new Server("1.1.1.2", "security.cloudflare-dns.com", "Cloudflare")
    };
    volatile boolean encrypted = true;
    volatile String using = "";

    VpnUpstream(Net net) { this.net = net; }

    Result ask(byte[] query, boolean local) {
        if (!local) {
            for (Server s : servers) {
                if (System.currentTimeMillis() < s.downUntil) continue;
                byte[] r = tls(s, query);
                if (r != null) {
                    encrypted = true;
                    using = s.label;
                    return result(r, s.label, true);
                }
                s.downUntil = System.currentTimeMillis() + REST;
            }
        }
        for (InetAddress a : net.networkDns()) {
            byte[] r = plain(a, query);
            if (r != null) {
                if (!local) { encrypted = false; using = "network"; }
                return result(r, "network", false);
            }
        }
        return null;
    }

    private static Result result(byte[] dns, String by, boolean filtering) {
        Result r = new Result();
        r.dns = dns; r.by = by; r.filtering = filtering;
        return r;
    }

    private byte[] tls(Server s, byte[] query) {
        // A kept connection may have been closed by the server or lost with the old Wi-Fi: then try a new one.
        SSLSocket k;
        while ((k = take(s)) != null) {
            try { return exchange(s, k, query); } catch (IOException e) { close(k); }
        }
        try {
            k = open(s);
        } catch (IOException | RuntimeException e) { return null; }
        try { return exchange(s, k, query); } catch (IOException e) { close(k); return null; }
    }

    private SSLSocket open(Server s) throws IOException {
        Socket raw = new Socket();
        try {
            raw.bind(new InetSocketAddress(0)); // gives it a descriptor, which protect() needs
            net.protect(raw);
            raw.connect(new InetSocketAddress(InetAddress.getByName(s.ip), 853), CONNECT);
            raw.setTcpNoDelay(true);
            raw.setSoTimeout(READ);
            SSLSocket t = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(raw, s.host, 853, true);
            SSLParameters p = t.getSSLParameters();
            p.setEndpointIdentificationAlgorithm("HTTPS"); // the certificate must carry the service's own name
            t.setSSLParameters(p);
            t.startHandshake();
            return t;
        } catch (IOException | RuntimeException e) {
            close(raw);
            throw e;
        }
    }

    private byte[] exchange(Server s, SSLSocket k, byte[] query) throws IOException {
        byte[] out = new byte[query.length + 2];
        VpnPackets.put16(out, 0, query.length);
        System.arraycopy(query, 0, out, 2, query.length);
        OutputStream o = k.getOutputStream();
        o.write(out);
        o.flush();
        DataInputStream in = new DataInputStream(k.getInputStream());
        byte[] r = new byte[in.readUnsignedShort()];
        in.readFully(r);
        if (r.length < 12 || r[0] != query[0] || r[1] != query[1]) throw new IOException("not our answer");
        synchronized (s.idle) { if (s.idle.size() < 6) { s.idle.push(k); k = null; } }
        if (k != null) close(k);
        return r;
    }

    private static SSLSocket take(Server s) { synchronized (s.idle) { return s.idle.poll(); } }

    private byte[] plain(InetAddress server, byte[] query) {
        try (DatagramSocket d = new DatagramSocket()) {
            net.protect(d);
            d.setSoTimeout(2500);
            d.connect(server, 53);
            d.send(new DatagramPacket(query, query.length));
            byte[] buf = new byte[4096];
            DatagramPacket p = new DatagramPacket(buf, buf.length);
            d.receive(p);
            if (p.getLength() < 12 || buf[0] != query[0] || buf[1] != query[1]) return null;
            return java.util.Arrays.copyOf(buf, p.getLength());
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    /** The network changed, or the guard stops: old connections are useless. */
    void reset() {
        for (Server s : servers) {
            s.downUntil = 0;
            for (SSLSocket k; (k = take(s)) != null; ) close(k);
        }
    }

    private static void close(Socket s) { try { s.close(); } catch (IOException ignored) { } }
}
