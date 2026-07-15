const net  = require('net');
const fs   = require('fs');
const path = require('path');
const os   = require('os');
const { once } = require('events');

class TcpServer {
  constructor({
    userId, username,
    onMessage, onFileOffer, onFileProgress, onFileReceived, onFileSent,
    onFileRejected, onSignal, onPeerConnect, onPeerDisconnect, onPeerList,
  }) {
    this.userId   = userId;
    this.username = username;

    this.onMessage       = onMessage;
    this.onFileOffer     = onFileOffer;
    this.onFileProgress  = onFileProgress;
    this.onFileReceived  = onFileReceived;
    this.onFileSent      = onFileSent;
    this.onFileRejected  = onFileRejected;
    this.onSignal        = onSignal;
    this.onPeerConnect   = onPeerConnect;
    this.onPeerDisconnect = onPeerDisconnect;
    this.onPeerList      = onPeerList;

    // peerId → { socket, username }
    this.connections      = new Map();
    // peerId → true  (in-flight outbound attempt)
    this.connecting       = new Set();
    // transferId → transfer metadata
    this.outboundTransfers = new Map();
    this.inboundTransfers  = new Map();

    this.server = null;
    this.port   = null;
  }

  // ── Lifecycle ────────────────────────────────────────────

  start() {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => {
        this._setupSocket(socket, null);
      });
      this.server.on('error', reject);
      this.server.listen(0, '0.0.0.0', () => {
        this.port = this.server.address().port;
        console.log(`[TCP] Listening on port ${this.port}`);
        resolve(this.port);
      });
    });
  }

  stop() {
    for (const { socket } of this.connections.values()) {
      try { socket.destroy(); } catch (_) {}
    }
    this.connections.clear();
    this.connecting.clear();
    if (this.server) { this.server.close(); this.server = null; }
  }

  // ── Outbound connection ──────────────────────────────────
  //
  // Both sides call connectToPeer when they discover each other.
  // Whichever reaches the handshake first wins; the duplicate is
  // silently closed inside _handleHandshake.

  connectToPeer(peerId, address, port) {
    if (this.connections.has(peerId) || this.connecting.has(peerId)) return;

    console.log(`[TCP] Connecting → ${address}:${port} (${peerId.slice(0,8)}…)`);
    this.connecting.add(peerId);

    const socket = net.createConnection({ host: address, port, timeout: 5000 }, () => {
      socket.setTimeout(0);
      this._send(socket, {
        type:     'handshake',
        id:       this.userId,
        username: this.username,
      });
    });

    socket.on('error', (err) => {
      // Connection refused / unreachable — clean up so the next
      // onPeerFound call (every ~2.5 s from discovery) can retry.
      console.warn(`[TCP] Connect error → ${peerId.slice(0,8)}:`, err.message);
      this.connecting.delete(peerId);
      socket.destroy();
    });

    socket.on('timeout', () => {
      console.warn(`[TCP] Connect timeout → ${peerId.slice(0,8)}`);
      this.connecting.delete(peerId);
      socket.destroy();
    });

    this._setupSocket(socket, peerId);
  }

  // ── Socket wiring ────────────────────────────────────────

  _setupSocket(socket, knownPeerId) {
    let peerId = knownPeerId;   // null for inbound until handshake arrives
    let buffer = '';

    socket.setEncoding('utf8');
    socket.setKeepAlive(true, 8000);

    socket.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();                   // keep trailing incomplete line

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed);
          this._handleMessage(socket, msg, (id) => { peerId = id; });
        } catch (e) {
          console.warn('[TCP] Parse error:', e.message);
        }
      }
    });

    // Called for both clean close and destroy()
    socket.on('close', () => {
      if (!peerId) return;
      // Only fire disconnect if this socket is still the active connection
      const conn = this.connections.get(peerId);
      if (conn && conn.socket === socket) {
        this.connections.delete(peerId);
        this.connecting.delete(peerId);
        this.onPeerDisconnect(peerId);
      }
    });

    socket.on('error', (err) => {
      // 'close' fires after 'error', so cleanup is handled there
      if (peerId) console.warn(`[TCP] Socket error (${peerId.slice(0,8)}):`, err.message);
    });
  }

  // ── Message dispatch ─────────────────────────────────────

  _handleMessage(socket, msg, setPeerId) {
    switch (msg.type) {

      case 'handshake':
        this._handleHandshake(socket, msg, setPeerId);
        break;

      case 'message':
        this.onMessage(msg);
        break;

      case 'file-offer':
        this.onFileOffer(msg);
        break;

      case 'file-accept': {
        const transfer = this.outboundTransfers.get(msg.transferId);
        if (transfer) void this._streamFile(transfer);
        break;
      }

      case 'file-reject': {
        const t = this.outboundTransfers.get(msg.transferId);
        if (t) {
          this.onFileRejected?.({ transferId: msg.transferId, filename: t.filename, peerId: t.peerId });
          this.outboundTransfers.delete(msg.transferId);
        }
        break;
      }

      case 'file-chunk':
        this._receiveChunk(msg);
        break;

      case 'signal':
        try {
          const dump = JSON.stringify(msg.data, (k,v)=> (typeof v === 'string' && v.length>1000) ? v.slice(0,1000)+"..." : v)
          console.log(`[TCP] received signal from ${msg.from?.slice(0,8)} type=${msg.data?.type} data=${dump}`)
        } catch (e) {
          console.log(`[TCP] received signal from ${msg.from?.slice(0,8)} type=${msg.data?.type}`)
        }
        this.onSignal(msg);
        break;

      case 'peer-list':
        this.onPeerList?.(msg.peers || []);
        break;

      default:
        break;
    }
  }

  // ── Handshake ────────────────────────────────────────────
  //
  // Both sides may reach here for the same peer (race).
  // Strategy: whichever connection object is already stored wins.
  // The newer socket is destroyed without firing any app-level events.

  _handleHandshake(socket, msg, setPeerId) {
    const id = msg.id;
    setPeerId(id);
    this.connecting.delete(id);

    // ── Duplicate connection guard ──
    const existing = this.connections.get(id);
    if (existing) {
      // A working connection already exists — silently close this new socket.
      // We must NOT call setPeerId on the outer scope again because the
      // 'close' handler will then try to delete the GOOD connection.
      // Reset peerId so the close/error handlers are no-ops for this socket.
      setPeerId(null);
      socket.destroy();
      console.log(`[TCP] Duplicate connection from ${id.slice(0,8)} — closed extra socket`);
      return;
    }

    // ── Register the connection ──
    this.connections.set(id, { socket, username: msg.username });

    // ── If we are the server side, reply with our own handshake ──
    if (msg.expectsHandshake !== false) {
      this._send(socket, {
        type:             'handshake',
        id:               this.userId,
        username:         this.username,
        expectsHandshake: false,
      });
    }

    const remoteAddr = (socket.remoteAddress || '').replace(/^::ffff:/, '');
    console.log(`[TCP] Connected ↔ ${id.slice(0,8)} (${remoteAddr})`);
    this.onPeerConnect({ id, username: msg.username, address: remoteAddr });
  }

  // ── Public API ───────────────────────────────────────────

  sendMessage(peerId, content) {
    const conn = this.connections.get(peerId);
    if (!conn) return false;
    this._send(conn.socket, {
      type:         'message',
      from:         this.userId,
      fromUsername: this.username,
      content,
      timestamp:    Date.now(),
    });
    return true;
  }

  offerFile(peerId, filePath) {
    const conn = this.connections.get(peerId);
    if (!conn) return null;

    let stat;
    try { stat = fs.statSync(filePath); } catch { return null; }

    const transferId = `${this.userId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const filename   = path.basename(filePath);
    const size       = stat.size;

    this.outboundTransfers.set(transferId, { filePath, filename, size, peerId, transferId });
    this._send(conn.socket, {
      type: 'file-offer', from: this.userId, fromUsername: this.username,
      transferId, filename, size,
    });
    return { transferId, filename, size };
  }

  acceptFile(transferId, peerId, filename) {
    const conn = this.connections.get(peerId);
    if (!conn) return;

    const downloads = path.join(os.homedir(), 'Downloads');
    if (!fs.existsSync(downloads)) fs.mkdirSync(downloads, { recursive: true });

    let savePath = path.join(downloads, filename);
    let n = 0;
    while (fs.existsSync(savePath)) {
      n++;
      const ext  = path.extname(filename);
      const base = path.basename(filename, ext);
      savePath   = path.join(downloads, `${base} (${n})${ext}`);
    }

    this.inboundTransfers.set(transferId, {
      filename,
      peerId,
      socket: conn.socket,
      savePath,
      writeStream: fs.createWriteStream(savePath),
      received: 0,
      receivedBytes: 0,
      totalChunks: null,
      totalSize: null,
      closed: false,
    });
    this._send(conn.socket, { type: 'file-accept', transferId });
  }

  rejectFile(transferId, peerId) {
    const conn = this.connections.get(peerId);
    if (!conn) return;
    this._send(conn.socket, { type: 'file-reject', transferId });
  }

  sendSignal(peerId, signalData) {
    const conn = this.connections.get(peerId);
    if (!conn) return;
    console.log(`[TCP] sendSignal -> ${peerId.slice(0,8)} type=${signalData.type}`)
    this._send(conn.socket, { type: 'signal', from: this.userId, data: signalData });
  }

  syncPeerList(peers) {
    const list = (peers || [])
      .filter((peer) => peer && peer.id && peer.id !== this.userId && peer.address && peer.port)
      .map((peer) => ({
        id: peer.id,
        username: peer.username || '',
        address: peer.address,
        port: peer.port,
      }));

    if (!list.length) return;

    for (const { socket } of this.connections.values()) {
      this._send(socket, { type: 'peer-list', peers: list });
    }
  }

  isConnected(peerId) { return this.connections.has(peerId); }
  getPort()           { return this.port; }

  // ── File streaming ───────────────────────────────────────

  async _streamFile(transfer) {
    const { filePath, filename, size, peerId, transferId } = transfer;
    const conn = this.connections.get(peerId);
    if (!conn) return;

    const CHUNK = 16 * 1024;   // 16 KB per chunk to reduce memory pressure
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch (e) {
      console.error('[TCP] File stat error:', e.message);
      return;
    }

    const totalChunks = Math.max(1, Math.ceil(stat.size / CHUNK));
    const stream = fs.createReadStream(filePath, { highWaterMark: CHUNK });
    let index = 0;

    stream.on('error', (err) => {
      console.error('[TCP] Read stream error:', err.message);
      this.outboundTransfers.delete(transferId);
    });

    try {
      for await (const chunk of stream) {
        if (!this.outboundTransfers.has(transferId)) return;

        const data = {
          type: 'file-chunk', transferId, filename, index,
          total: totalChunks, size: stat.size,
          data: chunk.toString('base64'),
        };

        const sent = this._send(conn.socket, data);
        index++;

        if (!sent) {
          if (!conn.socket || conn.socket.destroyed) return;
          await once(conn.socket, 'drain');
        }
      }
    } catch (e) {
      console.error('[TCP] File stream error:', e.message);
      this.outboundTransfers.delete(transferId);
      return;
    }

    this.outboundTransfers.delete(transferId);
    this.onFileSent?.({ transferId, filename, size, peerId });
  }

  _receiveChunk(msg) {
    const t = this.inboundTransfers.get(msg.transferId);
    if (!t) return;

    const chunk = Buffer.from(msg.data, 'base64');
    t.received++;
    if (!t.filename) t.filename = msg.filename;
    if (!t.totalSize) t.totalSize = msg.size || null;
    t.receivedBytes += chunk.length;
    if (!t.totalChunks) t.totalChunks = msg.total;

    if (!t.writeStream.write(chunk)) {
      t.socket?.pause?.();
      t.writeStream.once('drain', () => {
        if (t.socket && !t.socket.destroyed) t.socket.resume();
      });
    }

    this.onFileProgress({
      transferId: msg.transferId,
      filename:   t.filename,
      progress:   t.totalSize
        ? Math.min(100, Math.round((t.receivedBytes / t.totalSize) * 100))
        : Math.round((t.received / msg.total) * 100),
    });

    if (t.received < msg.total || t.closed) return;

    t.closed = true;
    t.writeStream.end(() => {
      this.inboundTransfers.delete(msg.transferId);
      this.onFileReceived({ transferId: msg.transferId, filename: t.filename, savePath: t.savePath, from: t.peerId });
    });
  }

  // ── Wire helper ──────────────────────────────────────────

  _send(socket, data) {
    try {
      if (socket.writable) return socket.write(JSON.stringify(data) + '\n', 'utf8');
    } catch (e) {
      console.warn('[TCP] Send error:', e.message);
    }
    return false;
  }
}

module.exports = TcpServer;
