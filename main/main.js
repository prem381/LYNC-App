const {
  app, BrowserWindow, ipcMain, dialog, shell, Notification,
  nativeTheme, session, systemPreferences,
} = require('electron');
const path   = require('path');
const crypto = require('crypto');

const store     = require('./store');
const Discovery = require('./discovery');
const TcpServer = require('./tcpServer');

const isDev = process.env.NODE_ENV === 'development';

let mainWindow       = null;
let discovery        = null;
let tcpServer        = null;
let isNetworkRunning = false;
let isQuitting       = false;

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

function showMainWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.show();
  mainWindow.focus();
}

function shouldNotify() {
  return Boolean(mainWindow) && (!mainWindow.isVisible() || mainWindow.isMinimized() || !mainWindow.isFocused());
}

function notify(title, body) {
  if (!Notification.isSupported()) return;

  const notification = new Notification({ title, body });
  notification.on('click', () => showMainWindow());
  notification.show();
}
// ── Permissions ──────────────────────────────────────────
// Must be called before createWindow so the handlers are in place
// when the renderer first calls getUserMedia.

function setupPermissions() {
  // Grant camera / microphone / screen-capture requests from the renderer
  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      const ALLOWED = ['media', 'audioCapture', 'videoCapture', 'display-capture'];
      callback(ALLOWED.includes(permission));
    }
  );

  // Allow the synchronous permission check that Chromium runs before getUserMedia
  session.defaultSession.setPermissionCheckHandler(
    (webContents, permission) => {
      const ALLOWED = ['media', 'audioCapture', 'videoCapture', 'display-capture',
                       'microphone', 'camera'];
      return ALLOWED.includes(permission);
    }
  );
}

/**
 * On macOS the app must ask the OS for camera/mic access.
 * This triggers the system permission dialog the first time.
 * On Windows the Electron permission handlers above are sufficient.
 */
async function requestMacOSMediaAccess() {
  if (process.platform !== 'darwin') return;
  try {
    const camStatus = systemPreferences.getMediaAccessStatus('camera');
    if (camStatus !== 'granted') {
      await systemPreferences.askForMediaAccess('camera');
    }
    const micStatus = systemPreferences.getMediaAccessStatus('microphone');
    if (micStatus !== 'granted') {
      await systemPreferences.askForMediaAccess('microphone');
    }
  } catch (e) {
    // Non-fatal — user may have already dismissed or the API may not be available
    console.warn('[Permissions] macOS media access request failed:', e.message);
  }
}

// ── Window ───────────────────────────────────────────────

function createWindow() {
  nativeTheme.themeSource = 'dark';

  mainWindow = new BrowserWindow({
    width: 1160,
    height: 740,
    minWidth: 860,
    minHeight: 600,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    frame: process.platform !== 'darwin',
    backgroundColor: '#060b12',
    show: false,
    webPreferences: {
      preload:          path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration:  false,
      webSecurity:      true,
      // Allow getUserMedia to surface local (LAN) ICE candidates.
      // Without this flag Chromium may filter them in some Electron builds.
      webRTCIPHandlingPolicy: 'default',
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    console.log(`[Renderer:${level}] ${sourceId}:${line} ${message}`);
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ── Networking ───────────────────────────────────────────

async function startNetworking(user) {
  if (isNetworkRunning) stopNetworking();

  tcpServer = new TcpServer({
    userId:   user.id,
    username: user.username,

    onMessage:      (msg)  => {
      mainWindow?.webContents.send('new-message',  msg);
      if (shouldNotify()) notify(`Message from ${msg.fromUsername || msg.from || 'peer'}`, msg.content || 'New message received');
    },
    onFileOffer:    (o)    => {
      mainWindow?.webContents.send('file-offer',   o);
      if (shouldNotify()) notify(`File from ${o.fromUsername || 'peer'}`, o.filename || 'Incoming file');
    },
    onFileProgress: (p)    => mainWindow?.webContents.send('file-progress',p),
    onFileSent:     (info) => mainWindow?.webContents.send('file-sent', info),
    onFileReceived: (info) => {
      mainWindow?.webContents.send('file-received',info);
      if (shouldNotify()) notify('File received', info.filename || 'Download complete');
    },
    onFileRejected: (info) => {
      mainWindow?.webContents.send('file-rejected',info);
      if (shouldNotify()) notify('File declined', info.filename || 'Transfer rejected');
    },
    onSignal:       (sig)  => {
      mainWindow?.webContents.send('rtc-signal',   sig);
      if (sig?.data?.type === 'call-offer' && shouldNotify()) {
        notify(`Call from ${sig.fromUsername || sig.from || 'peer'}`, 'Incoming call request');
      }
    },
    onPeerConnect:    (peer) => {
      mainWindow?.webContents.send('peer-tcp-connect', peer);
      tcpServer.syncPeerList(discovery?.getPeers() || []);
    },
    onPeerDisconnect: (id)   => mainWindow?.webContents.send('peer-tcp-disconnect', id),
    onPeerList: (peers) => {
      for (const peer of peers || []) {
        if (!peer?.id || peer.id === user.id) continue;
        tcpServer.connectToPeer(peer.id, peer.address, peer.port);
      }
    },
  });

  const tcpPort = await tcpServer.start();

  discovery = new Discovery({
    userId:   user.id,
    username: user.username,
    tcpPort,
    isPeerConnected: (id) => tcpServer?.isConnected(id) || false,

    onPeerFound: (peer) => {
      mainWindow?.webContents.send('peer-found', peer);
      tcpServer.connectToPeer(peer.id, peer.address, peer.port);
      tcpServer.syncPeerList(discovery.getPeers());
    },
    onPeerLost: (id) => mainWindow?.webContents.send('peer-lost', id),
  });

  discovery.start();
  isNetworkRunning = true;
  console.log(`[Main] Networking started — TCP port ${tcpPort}`);
}

function stopNetworking() {
  discovery?.stop();
  tcpServer?.stop();
  discovery        = null;
  tcpServer        = null;
  isNetworkRunning = false;
}

// ── App lifecycle ────────────────────────────────────────

app.whenReady().then(async () => {
  setupPermissions();     // register permission handlers before any window exists
  createWindow();
  await requestMacOSMediaAccess();  // prompt for camera/mic on macOS

  let user = store.get('user');
  if (!user) {
    user = { id: crypto.randomUUID(), username: null };
    store.set('user', user);
  }

  const startInitialNetworking = async () => {
    if (!user.username) return;
    try { await startNetworking(user); }
    catch (e) { console.error('[Main] Network start failed:', e); }
  };

  if (mainWindow?.webContents?.isLoading()) {
    mainWindow.webContents.once('did-finish-load', startInitialNetworking);
  } else {
    await startInitialNetworking();
  }
});

app.on('window-all-closed', () => {
  if (!isQuitting) return;
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  stopNetworking();
});

app.on('activate', () => {
  showMainWindow();
});

app.on('second-instance', () => {
  showMainWindow();
});

// ── IPC ──────────────────────────────────────────────────

ipcMain.handle('get-user', () => store.get('user'));

ipcMain.handle('set-username', async (_, username, avatar) => {
  const trimmed = (username || '').trim().slice(0, 32);
  if (!trimmed) return null;

  let user = store.get('user') || { id: crypto.randomUUID() };
  user.username = trimmed;
  if (avatar) user.avatar = avatar;
  store.set('user', user);

  try { await startNetworking(user); }
  catch (e) { console.error('[Main] Network start failed:', e); }
  return user;
});

ipcMain.handle('update-username', async (_, username, avatar) => {
  const trimmed = (username || '').trim().slice(0, 32);
  if (!trimmed) return null;
  const user = store.get('user');
  user.username = trimmed;
  if (avatar) user.avatar = avatar;
  store.set('user', user);
  discovery?.updateUsername(trimmed);
  return user;
});

ipcMain.handle('get-peers',       ()           => discovery?.getPeers() || []);
ipcMain.handle('is-peer-connected', (_, id)    => tcpServer?.isConnected(id) || false);
ipcMain.handle('send-message',    (_, { peerId, content }) =>
  tcpServer?.sendMessage(peerId, content) || false);

ipcMain.handle('select-file', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    title: 'Select file to send',
  });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle('offer-file',  (_, { peerId, filePath })          => tcpServer?.offerFile(peerId, filePath) || null);
ipcMain.handle('accept-file', (_, { transferId, peerId, filename }) => tcpServer?.acceptFile(transferId, peerId, filename));
ipcMain.handle('reject-file', (_, { transferId, peerId })         => tcpServer?.rejectFile(transferId, peerId));

ipcMain.handle('send-rtc-signal', (_, { peerId, signalData }) => {
  console.log('[Main] send-rtc-signal', peerId, signalData.type)
  return tcpServer?.sendSignal(peerId, signalData)
});

ipcMain.handle('get-chat-history', () => {
  try {
    const history = store.get('chatHistory') || {};
    console.log('[Main] get-chat-history: loaded', Object.keys(history).length, 'peers');
    return history;
  } catch (e) {
    console.error('[Main] get-chat-history error:', e);
    return {};
  }
});

ipcMain.handle('save-chat-history', (_, history) => {
  try {
    const data = history || {};
    store.set('chatHistory', data);
    console.log('[Main] save-chat-history: saved', Object.keys(data).length, 'peers');
    return true;
  } catch (e) {
    console.error('[Main] save-chat-history error:', e);
    return false;
  }
});

ipcMain.handle('clear-chat-history', (_, peerId) => {
  try {
    const history = store.get('chatHistory') || {};
    if (peerId) {
      delete history[peerId];
      console.log('[Main] clear-chat-history: cleared peer', peerId);
    } else {
      console.log('[Main] clear-chat-history: cleared all');
      Object.keys(history).forEach(key => delete history[key]);
    }
    store.set('chatHistory', history);
    return true;
  } catch (e) {
    console.error('[Main] clear-chat-history error:', e);
    return false;
  }
});

ipcMain.handle('open-path', (_, filePath) => shell.showItemInFolder(filePath));
ipcMain.handle('platform',  ()            => process.platform);

// ── Media permission query (called from renderer before getUserMedia) ──
ipcMain.handle('check-media-access', async (_, kind) => {
  if (process.platform !== 'darwin') return 'granted';
  try {
    const status = systemPreferences.getMediaAccessStatus(kind);
    if (status !== 'granted') {
      await systemPreferences.askForMediaAccess(kind);
      return systemPreferences.getMediaAccessStatus(kind);
    }
    return status;
  } catch {
    return 'unknown';
  }
});

// ── Window controls ──────────────────────────────────────
ipcMain.on('window-minimize', () => mainWindow?.minimize());
ipcMain.on('window-maximize', () =>
  mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow?.maximize());
ipcMain.on('window-close',    () => {
  if (process.platform === 'darwin') {
    mainWindow?.hide();
  } else {
    mainWindow?.close();
  }
});
