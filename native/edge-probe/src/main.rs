use std::env;
use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, ToSocketAddrs, UdpSocket};
use std::thread;
use std::time::{Duration, Instant};

// ============================================================================
// Minimal zero-dependency JSON helpers (escape / parse small flat payloads)
// ============================================================================

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn json_opt_str(v: &Option<String>) -> String {
    match v {
        Some(s) => json_escape(s),
        None => "null".to_string(),
    }
}

fn json_opt_u64(v: Option<u64>) -> String {
    match v {
        Some(n) => n.to_string(),
        None => "null".to_string(),
    }
}

// ============================================================================
// Minimal TLS 1.2/1.3 ClientHello builder with SNI extension (pure std)
// ============================================================================

fn build_tls_client_hello(sni: &str) -> Vec<u8> {
    let sni_bytes = sni.as_bytes();
    // SNI extension (0x0000)
    let mut sni_ext = Vec::with_capacity(9 + sni_bytes.len());
    let server_name_list_len = (3 + sni_bytes.len()) as u16;
    let ext_len = (2 + server_name_list_len) as u16;
    sni_ext.extend_from_slice(&[0x00, 0x00]); // ext type: server_name
    sni_ext.extend_from_slice(&ext_len.to_be_bytes());
    sni_ext.extend_from_slice(&server_name_list_len.to_be_bytes());
    sni_ext.push(0x00); // host_name
    sni_ext.extend_from_slice(&(sni_bytes.len() as u16).to_be_bytes());
    sni_ext.extend_from_slice(sni_bytes);

    // Supported versions extension (TLS 1.2 only — no key_share sent, so advertising TLS 1.3
    // triggers fatal alert 0x6d missing_extension on RFC 8446 servers like Gcore).
    let supported_versions_ext: [u8; 7] = [
        0x00, 0x2b, // ext type: supported_versions
        0x00, 0x03, // ext len
        0x02,       // list len
        0x03, 0x03, // TLS 1.2
    ];

    // Supported groups (x25519, secp256r1)
    let supported_groups_ext: [u8; 10] = [
        0x00, 0x0a, // ext type: supported_groups
        0x00, 0x06, // ext len
        0x00, 0x04, // list len
        0x00, 0x1d, // x25519
        0x00, 0x17, // secp256r1
    ];

    // Signature algorithms
    let sig_algs_ext: [u8; 14] = [
        0x00, 0x0d, // ext type: signature_algorithms
        0x00, 0x0a, // ext len
        0x00, 0x08, // list len
        0x04, 0x03, // ecdsa_secp256r1_sha256
        0x08, 0x04, // rsa_pss_rsae_sha256
        0x04, 0x01, // rsa_pkcs1_sha256
        0x05, 0x03, // ecdsa_secp384r1_sha384
    ];

    // ALPN (http/1.1)
    let alpn_ext: [u8; 15] = [
        0x00, 0x10, // ext type: ALPN
        0x00, 0x0b, // ext len
        0x00, 0x09, // list len
        0x08, b'h', b't', b't', b'p', b'/', b'1', b'.', b'1',
    ];

    let mut extensions = Vec::with_capacity(
        sni_ext.len()
            + supported_versions_ext.len()
            + supported_groups_ext.len()
            + sig_algs_ext.len()
            + alpn_ext.len(),
    );
    extensions.extend_from_slice(&sni_ext);
    extensions.extend_from_slice(&supported_versions_ext);
    extensions.extend_from_slice(&supported_groups_ext);
    extensions.extend_from_slice(&sig_algs_ext);
    extensions.extend_from_slice(&alpn_ext);

    let mut body = Vec::with_capacity(128 + extensions.len());
    body.extend_from_slice(&[0x03, 0x03]); // Legacy TLS 1.2
    // 32 bytes client random (deterministic + time-seeded mix)
    let nanos = Instant::now().elapsed().as_nanos();
    for i in 0..32u8 {
        body.push(i.wrapping_mul(37).wrapping_add((nanos >> (i % 16)) as u8));
    }
    body.push(0x00); // session_id len = 0
    // Cipher suites (TLS 1.3 + modern TLS 1.2)
    let ciphers: [u8; 12] = [
        0x13, 0x01, // TLS_AES_128_GCM_SHA256
        0x13, 0x02, // TLS_AES_256_GCM_SHA384
        0x13, 0x03, // TLS_CHACHA20_POLY1305_SHA256
        0xc0, 0x2f, // TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256
        0xc0, 0x2b, // TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256
        0xcc, 0xa9, // TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256
    ];
    body.extend_from_slice(&(ciphers.len() as u16).to_be_bytes());
    body.extend_from_slice(&ciphers);
    body.extend_from_slice(&[0x01, 0x00]); // compression: null
    body.extend_from_slice(&(extensions.len() as u16).to_be_bytes());
    body.extend_from_slice(&extensions);

    // Handshake header: ClientHello (0x01) + 3-byte length
    let hs_len = body.len();
    let mut handshake = Vec::with_capacity(4 + hs_len);
    handshake.push(0x01);
    handshake.push(((hs_len >> 16) & 0xff) as u8);
    handshake.push(((hs_len >> 8) & 0xff) as u8);
    handshake.push((hs_len & 0xff) as u8);
    handshake.extend_from_slice(&body);

    // TLS Record header: Handshake (0x16), TLS 1.0 legacy record version (0x03, 0x01), 2-byte len
    let mut record = Vec::with_capacity(5 + handshake.len());
    record.extend_from_slice(&[0x16, 0x03, 0x01]);
    record.extend_from_slice(&(handshake.len() as u16).to_be_bytes());
    record.extend_from_slice(&handshake);
    record
}

// ============================================================================
// Command 1: probe-nodes (parallel TCP + TLS SNI handshake latency & DPI check)
// Input lines on stdin: <ip>\t<port>\t<sni>
// ============================================================================

struct NodeProbeResult {
    ip: String,
    ok: bool,
    tcp_ms: Option<u64>,
    tls_ms: Option<u64>,
    total_ms: Option<u64>,
    dpi_status: &'static str, // "ok" | "dpi_reset" | "tls_alert" | "timeout" | "refused"
    fragment_ok: bool,
    server_bytes: usize,
    error: Option<String>,
}

fn build_fragmented_tls_records(sni: &str) -> (Vec<u8>, Vec<u8>) {
    let single = build_tls_client_hello(sni);
    if single.len() <= 5 {
        return (single, Vec::new());
    }
    let payload = &single[5..];
    let split_at = (payload.len() / 2).max(16).min(payload.len() - 1);
    let mut rec1 = Vec::with_capacity(5 + split_at);
    rec1.extend_from_slice(&[0x16, 0x03, 0x01]);
    rec1.extend_from_slice(&(split_at as u16).to_be_bytes());
    rec1.extend_from_slice(&payload[..split_at]);

    let rest = &payload[split_at..];
    let mut rec2 = Vec::with_capacity(5 + rest.len());
    rec2.extend_from_slice(&[0x16, 0x03, 0x01]);
    rec2.extend_from_slice(&(rest.len() as u16).to_be_bytes());
    rec2.extend_from_slice(rest);
    (rec1, rec2)
}

fn try_tls_fragment_probe(sock_addr: SocketAddr, sni: &str, timeout: Duration) -> bool {
    let mut stream = match TcpStream::connect_timeout(&sock_addr, timeout) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let _ = stream.set_nodelay(true);
    let (r1, r2) = build_fragmented_tls_records(sni);
    if stream.write_all(&r1).is_err() {
        return false;
    }
    if !r2.is_empty() && stream.write_all(&r2).is_err() {
        return false;
    }
    let mut buf = [0u8; 64];
    matches!(stream.read(&mut buf), Ok(n) if n >= 5 && buf[0] == 0x16)
}

fn probe_single_node(ip: String, port: u16, sni: String, timeout: Duration) -> NodeProbeResult {
    let parsed_ip: IpAddr = match ip.parse() {
        Ok(addr) => addr,
        Err(e) => {
            return NodeProbeResult {
                ip,
                ok: false,
                tcp_ms: None,
                tls_ms: None,
                total_ms: None,
                dpi_status: "refused",
                fragment_ok: false,
                server_bytes: 0,
                error: Some(format!("invalid ip: {}", e)),
            };
        }
    };
    let sock_addr = SocketAddr::new(parsed_ip, port);
    let t0 = Instant::now();
    let mut stream = match TcpStream::connect_timeout(&sock_addr, timeout) {
        Ok(s) => s,
        Err(e) => {
            let status = match e.kind() {
                io::ErrorKind::TimedOut => "timeout",
                io::ErrorKind::ConnectionReset => "dpi_reset",
                _ => "refused",
            };
            return NodeProbeResult {
                ip,
                ok: false,
                tcp_ms: None,
                tls_ms: None,
                total_ms: None,
                dpi_status: status,
                fragment_ok: false,
                server_bytes: 0,
                error: Some(e.to_string()),
            };
        }
    };
    let tcp_ms = t0.elapsed().as_millis().max(1) as u64;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let _ = stream.set_nodelay(true);

    if sni.is_empty() {
        return NodeProbeResult {
            ip,
            ok: true,
            tcp_ms: Some(tcp_ms),
            tls_ms: None,
            total_ms: Some(tcp_ms),
            dpi_status: "ok",
            fragment_ok: false,
            server_bytes: 0,
            error: None,
        };
    }

    let hello = build_tls_client_hello(&sni);
    let t_tls = Instant::now();
    if let Err(e) = stream.write_all(&hello) {
        let frag_ok = try_tls_fragment_probe(sock_addr, &sni, timeout);
        return NodeProbeResult {
            ip,
            ok: false,
            tcp_ms: Some(tcp_ms),
            tls_ms: None,
            total_ms: None,
            dpi_status: "dpi_reset",
            fragment_ok: frag_ok,
            server_bytes: 0,
            error: Some(e.to_string()),
        };
    }

    let mut buf = [0u8; 512];
    match stream.read(&mut buf) {
        Ok(n) if n >= 5 => {
            let tls_ms = t_tls.elapsed().as_millis().max(1) as u64;
            let total_ms = tcp_ms + tls_ms;
            match buf[0] {
                0x16 => NodeProbeResult {
                    ip,
                    ok: true,
                    tcp_ms: Some(tcp_ms),
                    tls_ms: Some(tls_ms),
                    total_ms: Some(total_ms),
                    dpi_status: "ok",
                    fragment_ok: false,
                    server_bytes: n,
                    error: None,
                },
                0x15 => NodeProbeResult {
                    ip,
                    ok: false,
                    tcp_ms: Some(tcp_ms),
                    tls_ms: Some(tls_ms),
                    total_ms: Some(total_ms),
                    dpi_status: "tls_alert",
                    fragment_ok: false,
                    server_bytes: n,
                    error: Some(format!("TLS alert {:02x}:{:02x}", buf[5], buf.get(6).copied().unwrap_or(0))),
                },
                _ => {
                    let frag_ok = try_tls_fragment_probe(sock_addr, &sni, timeout);
                    NodeProbeResult {
                        ip,
                        ok: false,
                        tcp_ms: Some(tcp_ms),
                        tls_ms: Some(tls_ms),
                        total_ms: Some(total_ms),
                        dpi_status: "dpi_reset",
                        fragment_ok: frag_ok,
                        server_bytes: n,
                        error: Some("unexpected TLS record type".to_string()),
                    }
                }
            }
        }
        Ok(n) => {
            let frag_ok = try_tls_fragment_probe(sock_addr, &sni, timeout);
            NodeProbeResult {
                ip,
                ok: false,
                tcp_ms: Some(tcp_ms),
                tls_ms: None,
                total_ms: None,
                dpi_status: "dpi_reset",
                fragment_ok: frag_ok,
                server_bytes: n,
                error: Some("EOF during TLS handshake (DPI reset)".to_string()),
            }
        }
        Err(e) => {
            let status = match e.kind() {
                io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock => "timeout",
                _ => "dpi_reset",
            };
            let frag_ok = if status == "dpi_reset" {
                try_tls_fragment_probe(sock_addr, &sni, timeout)
            } else {
                false
            };
            NodeProbeResult {
                ip,
                ok: false,
                tcp_ms: Some(tcp_ms),
                tls_ms: None,
                total_ms: None,
                dpi_status: status,
                fragment_ok: frag_ok,
                server_bytes: 0,
                error: Some(e.to_string()),
            }
        }
    }
}

fn cmd_probe_nodes(timeout_ms: u64) {
    let mut input = String::new();
    let _ = io::stdin().read_to_string(&mut input);
    let timeout = Duration::from_millis(timeout_ms.clamp(300, 15_000));

    let mut handles = Vec::new();
    for line in input.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split('\t');
        let ip = parts.next().unwrap_or("").trim().to_string();
        let port = parts
            .next()
            .and_then(|p| p.trim().parse::<u16>().ok())
            .unwrap_or(443);
        let sni = parts.next().unwrap_or("").trim().to_string();
        if ip.is_empty() {
            continue;
        }
        handles.push(thread::spawn(move || probe_single_node(ip, port, sni, timeout)));
    }

    let mut results = Vec::with_capacity(handles.len());
    for h in handles {
        if let Ok(r) = h.join() {
            results.push(r);
        }
    }

    let fragment_recommended = results.iter().any(|r| r.fragment_ok);
    let mut out = format!(
        "{{\"ok\":true,\"engine\":\"rust\",\"fragmentRecommended\":{},\"results\":[",
        fragment_recommended
    );
    for (i, r) in results.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&format!(
            "{{\"ip\":{},\"ok\":{},\"tcpMs\":{},\"tlsMs\":{},\"totalMs\":{},\"dpiStatus\":{},\"fragmentOk\":{},\"serverBytes\":{},\"error\":{}}}",
            json_escape(&r.ip),
            r.ok,
            json_opt_u64(r.tcp_ms),
            json_opt_u64(r.tls_ms),
            json_opt_u64(r.total_ms),
            json_escape(r.dpi_status),
            r.fragment_ok,
            r.server_bytes,
            json_opt_str(&r.error),
        ));
    }
    out.push_str("]}");
    println!("{}", out);
}

// ============================================================================
// Command 2: leak-check (RFC 5389 UDP STUN WebRTC IP exposure + IPv6 check)
// ============================================================================

const STUN_MAGIC_COOKIE: u32 = 0x2112A442;

fn build_stun_binding_request(tx_id: &[u8; 12]) -> [u8; 20] {
    let mut pkt = [0u8; 20];
    pkt[0] = 0x00;
    pkt[1] = 0x01; // Binding Request
    pkt[2] = 0x00;
    pkt[3] = 0x00; // Length = 0
    pkt[4..8].copy_from_slice(&STUN_MAGIC_COOKIE.to_be_bytes());
    pkt[8..20].copy_from_slice(tx_id);
    pkt
}

fn parse_stun_xor_mapped_ip(pkt: &[u8], tx_id: &[u8; 12]) -> Option<IpAddr> {
    if pkt.len() < 20 {
        return None;
    }
    // Check Binding Success Response (0x0101) and magic cookie
    if pkt[0] != 0x01 || pkt[1] != 0x01 {
        return None;
    }
    if pkt[4..8] != STUN_MAGIC_COOKIE.to_be_bytes() || &pkt[8..20] != tx_id {
        return None;
    }
    let msg_len = u16::from_be_bytes([pkt[2], pkt[3]]) as usize;
    let end = (20 + msg_len).min(pkt.len());
    let mut pos = 20;
    while pos + 4 <= end {
        let attr_type = u16::from_be_bytes([pkt[pos], pkt[pos + 1]]);
        let attr_len = u16::from_be_bytes([pkt[pos + 2], pkt[pos + 3]]) as usize;
        pos += 4;
        if pos + attr_len > end {
            break;
        }
        let val = &pkt[pos..pos + attr_len];
        // XOR-MAPPED-ADDRESS (0x0020) or MAPPED-ADDRESS (0x0001)
        if attr_type == 0x0020 && attr_len >= 8 && val[1] == 0x01 {
            let cookie = STUN_MAGIC_COOKIE.to_be_bytes();
            let ip = Ipv4Addr::new(
                val[4] ^ cookie[0],
                val[5] ^ cookie[1],
                val[6] ^ cookie[2],
                val[7] ^ cookie[3],
            );
            return Some(IpAddr::V4(ip));
        }
        if attr_type == 0x0001 && attr_len >= 8 && val[1] == 0x01 {
            let ip = Ipv4Addr::new(val[4], val[5], val[6], val[7]);
            return Some(IpAddr::V4(ip));
        }
        // Pad to 4-byte boundary
        pos += (attr_len + 3) & !3;
    }
    None
}

fn stun_probe(server: &str, timeout: Duration) -> Option<(String, u64)> {
    let addrs: Vec<SocketAddr> = server.to_socket_addrs().ok()?.filter(|a| a.is_ipv4()).collect();
    let target = *addrs.first()?;
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.set_read_timeout(Some(timeout)).ok()?;
    sock.set_write_timeout(Some(timeout)).ok()?;

    let tx_id: [u8; 12] = [0x41, 0x52, 0x63, 0x74, 0x85, 0x96, 0xa7, 0xb8, 0xc9, 0xda, 0xeb, 0xfc];
    let req = build_stun_binding_request(&tx_id);
    let t0 = Instant::now();
    sock.send_to(&req, target).ok()?;
    let mut buf = [0u8; 512];
    let (n, _) = sock.recv_from(&mut buf).ok()?;
    let rtt = t0.elapsed().as_millis().max(1) as u64;
    let ip = parse_stun_xor_mapped_ip(&buf[..n], &tx_id)?;
    Some((ip.to_string(), rtt))
}

fn check_ipv6_route() -> bool {
    if let Ok(sock) = UdpSocket::bind("[::]:0") {
        if sock.connect("[2606:4700:4700::1111]:53").is_ok() {
            if let Ok(local) = sock.local_addr() {
                if let IpAddr::V6(v6) = local.ip() {
                    return !v6.is_loopback() && !v6.is_unspecified() && (v6.segments()[0] & 0xfe00) != 0xfc00;
                }
            }
        }
    }
    false
}

fn cmd_leak_check(vpn_ip: Option<String>, timeout_ms: u64) {
    let timeout = Duration::from_millis(timeout_ms.clamp(500, 10_000));
    let servers = ["stun.l.google.com:19302", "stun.cloudflare.com:3478"];
    let mut handles = Vec::new();
    for s in servers {
        let srv = s.to_string();
        handles.push(thread::spawn(move || stun_probe(&srv, timeout)));
    }
    let ipv6_exposed = check_ipv6_route();

    let mut stun_ip: Option<String> = None;
    let mut stun_rtt: Option<u64> = None;
    for h in handles {
        if let Ok(Some((ip, rtt))) = h.join() {
            if stun_ip.is_none() {
                stun_ip = Some(ip);
                stun_rtt = Some(rtt);
            }
        }
    }

    let webrtc_leak = match (&stun_ip, &vpn_ip) {
        (Some(direct), Some(vpn)) if !vpn.is_empty() => direct != vpn,
        (Some(_), None) => true,
        _ => false,
    };

    println!(
        "{{\"ok\":true,\"engine\":\"rust\",\"webrtcLeak\":{},\"webrtcIp\":{},\"stunRttMs\":{},\"ipv6Exposed\":{}}}",
        webrtc_leak,
        json_opt_str(&stun_ip),
        json_opt_u64(stun_rtt),
        ipv6_exposed
    );
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("");
    match cmd {
        "probe-nodes" => {
            let timeout_ms = args
                .get(2)
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(2500);
            cmd_probe_nodes(timeout_ms);
        }
        "leak-check" => {
            let vpn_ip = args.get(2).cloned().filter(|s| !s.is_empty() && s != "-");
            let timeout_ms = args
                .get(3)
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(2000);
            cmd_leak_check(vpn_ip, timeout_ms);
        }
        "version" => {
            println!("{{\"ok\":true,\"engine\":\"rust\",\"version\":\"0.2.0\"}}");
        }
        _ => {
            eprintln!("Usage: edge-probe <probe-nodes [timeout_ms] | leak-check [vpn_ip] [timeout_ms] | version>");
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_valid_tls_client_hello_with_sni() {
        let hello = build_tls_client_hello("cdn.example.org");
        assert_eq!(hello[0], 0x16); // Handshake record
        assert_eq!(hello[1], 0x03);
        assert_eq!(hello[2], 0x01);
        assert_eq!(hello[5], 0x01); // ClientHello
        let hay = String::from_utf8_lossy(&hello);
        assert!(hay.contains("cdn.example.org"));
    }

    #[test]
    fn builds_fragmented_tls_records_preserving_handshake() {
        let single = build_tls_client_hello("cdn.example.org");
        let (r1, r2) = build_fragmented_tls_records("cdn.example.org");
        assert_eq!(r1[0], 0x16);
        assert_eq!(r2[0], 0x16);
        let len1 = u16::from_be_bytes([r1[3], r1[4]]) as usize;
        let len2 = u16::from_be_bytes([r2[3], r2[4]]) as usize;
        assert_eq!(len1 + len2, single.len() - 5);
        assert_eq!(&r1[5..], &single[5..5 + len1]);
        assert_eq!(&r2[5..], &single[5 + len1..]);
    }

    #[test]
    fn parses_rfc5389_xor_mapped_address() {
        let tx_id: [u8; 12] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
        let cookie = STUN_MAGIC_COOKIE.to_be_bytes();
        // Encode 203.0.113.42 XOR cookie
        let mut resp = vec![
            0x01, 0x01, // Binding Success
            0x00, 0x0c, // 12 bytes attr
            cookie[0], cookie[1], cookie[2], cookie[3],
        ];
        resp.extend_from_slice(&tx_id);
        resp.extend_from_slice(&[
            0x00, 0x20, // XOR-MAPPED-ADDRESS
            0x00, 0x08, // len 8
            0x00, 0x01, // IPv4
            0x00, 0x00, // port
            203 ^ cookie[0],
            0 ^ cookie[1],
            113 ^ cookie[2],
            42 ^ cookie[3],
        ]);
        let ip = parse_stun_xor_mapped_ip(&resp, &tx_id).unwrap();
        assert_eq!(ip, IpAddr::V4(Ipv4Addr::new(203, 0, 113, 42)));
    }
}
