const { contextBridge, ipcRenderer } = require('electron');

// Whitelist of valid channels for security
const VALID_CHANNELS = [
  'new-message', 'file-offer', 'file-progress', 'file-sent', 'file-received', 'file-rejected',
  'rtc-signal', 'peer-found', 'peer-lost', 'peer-tcp-connect', 'peer-tcp-disconnect'
];

contextBridge.exposeInMainWorld('electronAPI', {
  // User
  getUser: () => ipcRenderer.invoke('get-user'),
  setUsername: (username, avatar) => ipcRenderer.invoke('set-username', username, avatar),
  updateUsername: (username, avatar) => ipcRenderer.invoke('update-username', username, avatar),

  // Discovery
  getPeers: () => ipcRenderer.invoke('get-peers'),
  isPeerConnected: (peerId) => ipcRenderer.invoke('is-peer-connected', peerId),

  // Messaging
  sendMessage: (peerId, content) => ipcRenderer.invoke('send-message', { peerId, content }),

  // File transfer
  selectFile: () => ipcRenderer.invoke('select-file'),
  offerFile: (peerId, filePath) => ipcRenderer.invoke('offer-file', { peerId, filePath }),
  acceptFile: (transferId, peerId, filename) => ipcRenderer.invoke('accept-file', { transferId, peerId, filename }),
  rejectFile: (transferId, peerId) => ipcRenderer.invoke('reject-file', { transferId, peerId }),
  openPath: (filePath) => ipcRenderer.invoke('open-path', filePath),

  // WebRTC signaling
  sendRtcSignal: (peerId, signalData) => ipcRenderer.invoke('send-rtc-signal', { peerId, signalData }),

  // Chat history persistence
  getChatHistory: () => ipcRenderer.invoke('get-chat-history'),
  saveChatHistory: (history) => ipcRenderer.invoke('save-chat-history', history),
  clearChatHistory: (peerId) => ipcRenderer.invoke('clear-chat-history', peerId),

  // Platform info
  platform: () => ipcRenderer.invoke('platform'),

  // Ask main process to check/request OS camera/mic permission (macOS)
  checkMediaAccess: (kind) => ipcRenderer.invoke('check-media-access', kind),

  // Window controls
  windowMinimize: () => ipcRenderer.send('window-minimize'),
  windowMaximize: () => ipcRenderer.send('window-maximize'),
  windowClose: () => ipcRenderer.send('window-close'),

  // Event listeners (one-time setup)
  on: (channel, callback) => {
    if (!VALID_CHANNELS.includes(channel)) return;
    const handler = (_, ...args) => callback(...args);
    ipcRenderer.on(channel, handler);
    // Return cleanup function
    return () => ipcRenderer.removeListener(channel, handler);
  },
  removeAllListeners: (channel) => {
    if (VALID_CHANNELS.includes(channel)) {
      ipcRenderer.removeAllListeners(channel);
    }
  },
});
