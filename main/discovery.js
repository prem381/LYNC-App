const dgram = require('dgram');
const os    = require('os');

const DISCOVERY_PORT    = 45555;
const ANNOUNCE_INTERVAL = 2500;   // broadcast/multicast every 2.5 s
const SCAN_INTERVAL     = 30000;  // unicast subnet scan every 30 s
const IFACE_REFRESH_INTERVAL = 30000; // rebuild per-interface send sockets every 30 s
const PEER_TIMEOUT      = 12000;  // drop peer after 12 s silence
const MULTICAST_ADDR    = '239.255.45.55';
const APP_MAGIC         = 'lan-chat-v1';
const MAX_SCAN_HOSTS    = 256;    // never scan more than 256 IPs total per scan

// ── Helpers ───────────────────────────────────────────────

/** Returns active IPv4 interfaces with broadcast + host-list helpers */
function getIPv4Interfaces() {
  const result = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue;

      const ip   = info.address.split('.').map(Number);
      const mask = info.netmask.split('.').map(Number);

      // Subnet-directed broadcast
      const broadcast = ip.map((b, i) => (b | (~mask[i] & 0xff)) & 0xff).join('.');

      // Prefix length (number of 1-bits in mask)
      const prefixLen = mask.reduce((n, m) => {
        let v = m, c = 0;
        while (v & 0x80) { c++; v = (v << 1) & 0xff; }
        return n + c;
      }, 0);

      const hostBits = 32 - prefixLen;

      result.push({ address: info.address, broadcast, hostBits, ip, mask });
    }
  }
  return result;
}

/**
 * Returns all usable unicast host IPs in the subnet (excluding self,
 * network, and broadcast) based on the interface IP and netmask.
 */
function subnetHosts(iface) {
  const { ip, mask } = iface;
  const netInt  = ip.reduce((n, b, i) => (n * 256) + (b & mask[i]), 0);
  const bcast   = ip.reduce((n, b, i) => (n * 256) + ((b | (~mask[i] & 0xff)) & 0xff), 0);
  const selfInt = ip.reduce((n, b)    => (n * 256) + b, 0);

  const hosts = [];
  const firstHost = netInt + 1;
  const lastHost = bcast - 1;
  const totalHosts = Math.max(0, lastHost - firstHost + 1);

  if (!totalHosts) return hosts;

  for (let i = firstHost; i <= lastHost; i += 1) {
    if (i === selfInt) continue;
    hosts.push(`${(i >>> 24) & 0xff}.${(i >>> 16) & 0xff}.${(i >>> 8) & 0xff}.${i & 0xff}`);
  }

  return hosts;
}

// ── Discovery ─────────────────────────────────────────────

class Discovery {
  constructor({ userId, username, tcpPort, onPeerFound, onPeerLost, isPeerConnected }) {
    this.userId      = userId;
    this.username    = username;
    this.tcpPort     = tcpPort;
    this.onPeerFound = onPeerFound;
    this.onPeerLost  = onPeerLost;
    this.isPeerConnected = isPeerConnected;

    this.peers         = new Map();
    this.socket        = null;
    this.sendSockets    = new Map();
    this.announceTimer = null;
    this.scanTimer     = null;
    this.ifaceTimer    = null;
    this.cleanupTimer  = null;
    this.running       = false;
    this.scanInProgress = false;
  }

  // ── Public ───────────────────────────────────────────────

  start() {
    if (this.running) return;
    this.running = true;

    this._createSocket(() => {
      // Announce immediately then on interval
      this._announce();
      // Subnet scan immediately (WiFi), then on interval
      this._subnetScan();

      this.announceTimer = setInterval(() => this._announce(),    ANNOUNCE_INTERVAL);
      this.scanTimer     = setInterval(() => this._subnetScan(),  SCAN_INTERVAL);
      this.ifaceTimer    = setInterval(() => this._refreshInterfaces(), IFACE_REFRESH_INTERVAL);
      this.cleanupTimer  = setInterval(() => this._cleanup(),     PEER_TIMEOUT / 2);
    });
  }

  updateUsername(username) {
    this.username = username;
    this._announce();
  }

  getPeers() { return Array.from(this.peers.values()); }

  stop() {
    this.running = false;
    clearInterval(this.announceTimer);
    clearInterval(this.scanTimer);
    clearInterval(this.ifaceTimer);
    clearInterval(this.cleanupTimer);
    this._closeSocket();
  }

  // ── Internal ─────────────────────────────────────────────

  _createSocket(onReady) {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    sock.on('error', (err) => {
      console.error('[Discovery] socket error:', err.message);
      setTimeout(() => { if (this.running) { this._closeSocket(); this._createSocket(() => this._announce()); } }, 3000);
    });

    sock.on('message', (buf, rinfo) => this._onMessage(buf, rinfo));

    sock.bind(DISCOVERY_PORT, '0.0.0.0', () => {
      // Enable broadcast
      try { sock.setBroadcast(true); } catch (e) { console.warn('[Discovery] setBroadcast:', e.message); }

      // Join multicast on every interface
      for (const iface of getIPv4Interfaces()) {
        try { sock.addMembership(MULTICAST_ADDR, iface.address); }
        catch (e) {
          // Some platforms prefer the unspecified address or interface name — warn and continue
          console.warn(`[Discovery] multicast join ${iface.address}:`, e.message);
          try { sock.addMembership(MULTICAST_ADDR); } catch (_) {}
        }
      }

      // Try to enable multicast loopback and reasonable TTL
      try { if (typeof sock.setMulticastLoopback === 'function') sock.setMulticastLoopback(true); } catch (e) {}
      try { if (typeof sock.setMulticastTTL === 'function') sock.setMulticastTTL(1); } catch (e) {}

      this.socket = sock;
      this._createSendSockets(getIPv4Interfaces(), onReady);
    });
  }

  _createSendSockets(ifaces, onReady) {
    const activeIfaces = ifaces.filter((iface) => iface?.address);
    if (!activeIfaces.length) {
      onReady?.();
      return;
    }

    this.sendSockets.forEach((socket) => {
      try { socket.close(); } catch (_) {}
    });
    this.sendSockets.clear();

    let remaining = activeIfaces.length;
    const settle = () => {
      remaining -= 1;
      if (remaining <= 0) onReady?.();
    };

    for (const iface of activeIfaces) {
      const sendSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

      sendSocket.on('error', (err) => {
        console.warn(`[Discovery] send socket ${iface.address}:`, err.message);
        try { sendSocket.close(); } catch (_) {}
        settle();
      });

      // Prefer binding directly to the interface address so outgoing packets use
      // the correct adapter. If that fails, fall back to 0.0.0.0 and set the
      // multicast interface explicitly.
      const finalizeSocket = (bound) => {
        try { sendSocket.setBroadcast(true); } catch (e) { console.warn('[Discovery] send setBroadcast:', e.message); }
        try { if (typeof sendSocket.setMulticastTTL === 'function') sendSocket.setMulticastTTL(1); } catch (_) {}
        try { sendSocket.setMulticastInterface(iface.address); } catch (e) { /* non-fatal */ }

        this.sendSockets.set(iface.address, sendSocket);
        settle();
      };

      sendSocket.bind(0, iface.address, (err) => {
        if (err) {
          // Failed to bind to specific address — try binding to 0.0.0.0
          try {
            sendSocket.close();
          } catch (_) {}
          const fallback = dgram.createSocket({ type: 'udp4', reuseAddr: true });
          fallback.on('error', (e) => {
            console.warn(`[Discovery] fallback send socket ${iface.address}:`, e.message);
            try { fallback.close(); } catch (_) {}
            settle();
          });
          fallback.bind(0, '0.0.0.0', () => {
            // Explicitly set outgoing interface for multicast
            try { if (typeof fallback.setMulticastInterface === 'function') fallback.setMulticastInterface(iface.address); } catch (e) {}
            try { fallback.setBroadcast(true); } catch (e) {}
            this.sendSockets.set(iface.address, fallback);
            settle();
          });
        } else {
          finalizeSocket(true);
        }
      });
    }
  }

  _refreshInterfaces() {
    if (!this.running || !this.socket) return;
    this._createSendSockets(getIPv4Interfaces());
  }

  /** Build and return the announce payload buffer */
  _payload() {
    return Buffer.from(JSON.stringify({
      magic:    APP_MAGIC,
      type:     'announce',
      id:       this.userId,
      username: this.username,
      tcpPort:  this.tcpPort,
    }), 'utf8');
  }

  _sendTo(payload, addr, ifaceAddress = null) {
    const socket = (ifaceAddress && this.sendSockets.get(ifaceAddress)) || this.socket;
    if (!socket) return;
    socket.send(payload, 0, payload.length, DISCOVERY_PORT, addr, (err) => {
      if (err) console.warn(`[Discovery] send→${addr}:`, err.message);
    });
  }

  /**
   * Broadcast + multicast announce.
   * Works on Ethernet. Often blocked on WiFi (AP client isolation).
   */
  _announce() {
    if (!this.socket || !this.running) return;
    const payload = this._payload();

    for (const iface of getIPv4Interfaces()) {
      this._sendTo(payload, iface.broadcast, iface.address);  // subnet-directed broadcast
    }
    for (const iface of getIPv4Interfaces()) {
      this._sendTo(payload, '255.255.255.255', iface.address); // limited broadcast
      this._sendTo(payload, MULTICAST_ADDR, iface.address);    // multicast
    }

    // As a final fallback, also attempt to send via the main socket without
    // specifying an outgoing interface. This helps on platforms where binding
    // per-interface send sockets is not permitted or fails.
    try { this._sendTo(payload, '255.255.255.255'); } catch (e) {}
    try { this._sendTo(payload, MULTICAST_ADDR); } catch (e) {}
  }

  /**
   * Unicast scan — sends announce directly to every IP in each subnet.
   * Works on WiFi even when the AP has client isolation enabled,
   * because unicast packets are always forwarded by the AP.
   *
   * The scan is split into bounded batches of at most 256 IPs so it covers
   * the full subnet range without flooding the LAN in one burst.
   */
  _subnetScan() {
    if (!this.socket || !this.running || this.scanInProgress) return;

    const ifaces = getIPv4Interfaces();
    if (!ifaces.length) return;

    this.scanInProgress = true;

    // Collect all hosts across all interfaces and keep the originating
    // interface so packets leave the correct adapter.
    const targets = [];
    for (const iface of ifaces) {
      for (const host of subnetHosts(iface)) {
        if (!targets.some((target) => target.host === host && target.ifaceAddress === iface.address)) {
          targets.push({ host, ifaceAddress: iface.address });
        }
      }
    }

    if (!targets.length) {
      this.scanInProgress = false;
      return;
    }

    const batches = [];
    for (let i = 0; i < targets.length; i += MAX_SCAN_HOSTS) {
      batches.push(targets.slice(i, i + MAX_SCAN_HOSTS));
    }

    console.log(`[Discovery] Subnet scan: ${targets.length} hosts across ${batches.length} chunk(s)`);

    const payload = this._payload();
    const BATCH_DELAY_MS = 1200;
    const HOST_DELAY_MS = 50;

    batches.forEach((batch, batchIndex) => {
      setTimeout(() => {
        if (!this.running || !this.socket) {
          this.scanInProgress = false;
          return;
        }

        batch.forEach(({ host, ifaceAddress }, hostIndex) => {
          setTimeout(() => {
            if (this.running && this.socket) this._sendTo(payload, host, ifaceAddress);
          }, hostIndex * HOST_DELAY_MS);
        });

        if (batchIndex === batches.length - 1) {
          setTimeout(() => {
            if (this.scanInProgress) this.scanInProgress = false;
          }, batch.length * HOST_DELAY_MS + 500);
        }
      }, batchIndex * BATCH_DELAY_MS);
    });

    setTimeout(() => {
      if (this.scanInProgress && batches.length > 1) this.scanInProgress = false;
    }, batches.length * BATCH_DELAY_MS + 1000);
  }

  _onMessage(buf, rinfo) {
    let data;
    try { data = JSON.parse(buf.toString('utf8')); } catch { return; }

    if (data.magic !== APP_MAGIC)    return;
    if (data.type  !== 'announce')   return;
    if (data.id    === this.userId)  return;  // ignore self (incl. via loopback)

    const existing = this.peers.get(data.id);
    const peer = {
      id:       data.id,
      username: data.username,
      address:  rinfo.address,
      port:     data.tcpPort,
      lastSeen: Date.now(),
    };

    this.peers.set(data.id, peer);

    // Always notify — connectToPeer guards against duplicate/in-flight connections.
    // This means a failed connection attempt is automatically retried on the
    // next announce cycle (~2.5 s) without any extra timer logic.
    this.onPeerFound({ ...peer });
  }

  _cleanup() {
    const cutoff = Date.now() - PEER_TIMEOUT;
    for (const [id, peer] of this.peers) {
      if (peer.lastSeen < cutoff && !this.isPeerConnected?.(id)) {
        this.peers.delete(id);
        this.onPeerLost(id);
      }
    }
  }

  _closeSocket() {
    if (!this.socket) return;
    try {
      for (const iface of getIPv4Interfaces()) {
        try { this.socket.dropMembership(MULTICAST_ADDR, iface.address); } catch (_) {}
      }
      this.socket.close();
      this.sendSockets.forEach((socket) => {
        try { socket.close(); } catch (_) {}
      });
      this.sendSockets.clear();
    } catch (_) {}
    this.socket = null;
  }
}

module.exports = Discovery;
