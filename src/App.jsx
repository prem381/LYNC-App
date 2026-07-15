import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import useWebRTC from './webrtc.jsx'

const api = window.electronAPI
const ASSET_BASE = './'

// ── Helpers ──────────────────────────────────────────────
const formatBytes = (bytes) => {
  if (!bytes) return ''
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1048576).toFixed(1) + ' MB'
}
const formatTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const formatDuration = (s) => `${Math.floor(s/60).toString().padStart(2,'0')}:${(s%60).toString().padStart(2,'0')}`
const initials = (name='') => name.split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase() || '?'
const avatarColor = (id='') => {
  const colors = ['#00b4ff','#c084fc','#00e676','#ffa726','#ff6b9d','#4dd0e1','#f9a825','#66bb6a']
  let h = 0; for (const c of id) h = (h*31 + c.charCodeAt(0)) & 0xffff
  return colors[h % colors.length]
}
const getFileIcon = (f='') => {
  const ext = f.split('.').pop().toLowerCase()
  const m = { pdf:'📄',doc:'📝',docx:'📝',txt:'📃',png:'🖼️',jpg:'🖼️',jpeg:'🖼️',gif:'🎞️',svg:'🎨',webp:'🖼️',
    mp4:'🎬',mov:'🎬',avi:'🎬',mkv:'🎬',mp3:'🎵',wav:'🎵',flac:'🎵',m4a:'🎵',
    zip:'📦',rar:'📦',tar:'📦',gz:'📦',js:'⚡',ts:'⚡',py:'🐍',java:'☕',html:'🌐',css:'🎨',
    xls:'📊',xlsx:'📊',csv:'📊',ppt:'📊',pptx:'📊' }
  return m[ext] || '📎'
}
const genId = () => Math.random().toString(36).slice(2)

const AVATAR_FILES = ['avatar-1.svg','avatar-2.svg','avatar-3.svg','avatar-4.svg','avatar-5.svg','avatar-6.svg']
const TONE_FILES = {
  video: `${ASSET_BASE}sounds/video-call.wav`,
  audio: `${ASSET_BASE}sounds/audio-call.wav`,
  group: `${ASSET_BASE}sounds/group-call.wav`,
  message: `${ASSET_BASE}sounds/message.wav`,
}

const getAvatarSrc = (value='') => {
  if (value && (value.startsWith('/icons/') || value.startsWith('icons/') || value.startsWith('./icons/'))) {
    return value.replace(/^\.?\/?/, ASSET_BASE)
  }
  if (value && AVATAR_FILES.includes(String(value))) return `${ASSET_BASE}icons/${value}`

  const seed = String(value || '')
  let hash = 0
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) % AVATAR_FILES.length
  }
  return `${ASSET_BASE}icons/${AVATAR_FILES[hash]}`
}

const playTone = (kind = 'message') => {
  if (typeof Audio === 'undefined') return null
  const src = TONE_FILES[kind] || TONE_FILES.message
  const audio = new Audio(src)
  audio.volume = 0.35
  audio.play().catch(() => {})
  return audio
}

// ── Avatar ────────────────────────────────────────────────
function Avatar({ name, userId, size='small', avatar }) {
  const color = avatarColor(userId || name || '')
  const iconSrc = avatar || getAvatarSrc(userId || name || '')

  return (
    <div className={`avatar-circle${size==='large'?' large':''}`}
         style={{ background: color+'22', color, borderColor: color+'44' }}>
      {iconSrc ? <img src={iconSrc} alt={name || 'Avatar'} className={`avatar-image${size==='large'?' large':''}`} /> : initials(name)}
    </div>
  )
}

// ── Setup Screen ──────────────────────────────────────────
function SetupScreen({ onComplete }) {
  const [name, setName] = useState('')
  const [avatar, setAvatar] = useState(`${ASSET_BASE}icons/${AVATAR_FILES[0]}`)
  const ref = useRef(null)
  useEffect(() => ref.current?.focus(), [])
  const submit = async () => {
    const t = name.trim(); if (!t) return
    const user = await api.setUsername(t, avatar)
    if (user) onComplete(user)
  }
  return (
    <div className="welcome-screen">
      <div className="welcome-bg" />
      <div className="welcome-card">
        <div className="welcome-logo">TSoM</div>
        <div className="welcome-tagline">LOCAL NETWORK CHAT</div>
        <div className="welcome-label">Choose your display name</div>
        <input ref={ref} className="welcome-input" type="text" placeholder="e.g. Alex"
          value={name} maxLength={32}
          onChange={e=>setName(e.target.value)}
          onKeyDown={e=>e.key==='Enter'&&submit()} />
        <div className="welcome-label" style={{marginTop:14}}>Pick your icon</div>
        <div className="icon-grid">
          {AVATAR_FILES.map(file => (
            <button
              key={file}
              className={`icon-chip${avatar===`${ASSET_BASE}icons/${file}` ? ' active':''}`}
              type="button"
              onClick={() => setAvatar(`${ASSET_BASE}icons/${file}`)}
              title={file}
            >
              <img src={`${ASSET_BASE}icons/${file}`} alt={file} className="icon-chip-image" />
            </button>
          ))}
        </div>
        <button className="welcome-btn" onClick={submit} disabled={!name.trim()}>
          Join Network →
        </button>
        <p className="welcome-hint">
          Visible to others on your local network.<br/>No internet or account required.
        </p>
      </div>
    </div>
  )
}

// ── Edit Username Modal ───────────────────────────────────
function EditUsernameModal({ current, onSave, onClose }) {
  const [val, setVal] = useState(current)
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus(); ref.current?.select() }, [])
  const save = async () => {
    const t = val.trim(); if (!t || t===current) { onClose(); return }
    const user = await api.updateUsername(t)
    if (user) onSave(user)
  }
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={e=>e.stopPropagation()}>
        <div className="modal-title">Edit Display Name</div>
        <input ref={ref} className="welcome-input" style={{marginBottom:16}} type="text"
          value={val} maxLength={32}
          onChange={e=>setVal(e.target.value)}
          onKeyDown={e=>{ if(e.key==='Enter') save(); if(e.key==='Escape') onClose() }} />
        <div className="modal-actions">
          <button className="btn btn-reject" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={!val.trim()}>Save</button>
        </div>
      </div>
    </div>
  )
}

// ── Title Bar ─────────────────────────────────────────────
function TitleBar({ platform }) {
  const isMac = platform === 'darwin'
  return (
    <div className="titlebar">
      {isMac && (
        <div className="titlebar-traffic">
          <button className="titlebar-btn close" onClick={()=>api.windowClose()} />
          <button className="titlebar-btn min"   onClick={()=>api.windowMinimize()} />
          <button className="titlebar-btn max"   onClick={()=>api.windowMaximize()} />
        </div>
      )}
      <span className="titlebar-title">TSoM Chat</span>
      {!isMac && (
        <div className="titlebar-win-controls">
          <button className="win-ctrl-btn" onClick={()=>api.windowMinimize()}>─</button>
          <button className="win-ctrl-btn" onClick={()=>api.windowMaximize()}>□</button>
          <button className="win-ctrl-btn close-btn" onClick={()=>api.windowClose()}>✕</button>
        </div>
      )}
    </div>
  )
}

// ── Peer item ─────────────────────────────────────────────
function PeerItem({ peer, isSelected, unread, onClick }) {
  return (
    <div className={`peer-item${isSelected?' active':''}`} onClick={onClick}>
      <div className="avatar">
        <Avatar name={peer.username} userId={peer.id} />
        <span className={`status-dot ${peer.connected?'online':'offline'}`} />
      </div>
      <div style={{flex:1,minWidth:0}}>
        <div className="peer-name">{peer.username}</div>
        <div className="peer-meta">{peer.connected ? peer.address || 'connected' : 'connecting…'}</div>
      </div>
      {unread>0 && <span className="unread-badge">{unread>99?'99+':unread}</span>}
    </div>
  )
}

// ── Sidebar ───────────────────────────────────────────────
function Sidebar({ user, peers, selectedId, unreadCounts, onSelectPeer, onEditName, onGroupCall, onClearAllHistory, hasHistory }) {
  const [scanning, setScanning] = useState(false)
  const online = peers.filter(p=>p.connected)
  const offline = peers.filter(p=>!p.connected)

  const scan = () => { setScanning(true); setTimeout(()=>setScanning(false),1500) }

  return (
    <div className="sidebar">
      <div className="sidebar-header">
        <div className="my-profile" onClick={onEditName} title="Click to edit name">
          <div className="avatar">
            <Avatar name={user.username} userId={user.id} avatar={user.avatar || getAvatarSrc(user.id || user.username)} />
            <span className="status-dot online" />
          </div>
          <div className="profile-info">
            <div className="profile-name">{user.username}</div>
            <div className="profile-sub">you · click to edit</div>
          </div>
          <span style={{color:'var(--text-muted)',fontSize:12}}>✎</span>
        </div>

        {online.length >= 2 && (
          <button className="scan-btn" style={{marginTop:8}} onClick={onGroupCall} title="Start a group call with online peers">
            <span>👥</span> Group Call
          </button>
        )}
        {hasHistory && (
          <button className="scan-btn" style={{marginTop:8}} onClick={onClearAllHistory} title="Clear all chat history">
            <span>🧹</span> Clear History
          </button>
        )}
      </div>

      <div className="sidebar-section-title">
        Peers <span className="peer-count-badge">{online.length}</span>
      </div>

      <div className="peers-list">
        {peers.length===0 && (
          <div className="no-peers">
            <div className="np-icon">📡</div>
            <p>Scanning for devices<br/>on your network…</p>
          </div>
        )}
        {online.map(p=>(
          <PeerItem key={p.id} peer={p} isSelected={selectedId===p.id}
            unread={unreadCounts[p.id]||0} onClick={()=>onSelectPeer(p.id)} />
        ))}
        {offline.length>0 && online.length>0 && (
          <div className="sidebar-section-title" style={{marginTop:8}}>Discovered</div>
        )}
        {offline.map(p=>(
          <PeerItem key={p.id} peer={p} isSelected={selectedId===p.id}
            unread={unreadCounts[p.id]||0} onClick={()=>onSelectPeer(p.id)} />
        ))}
      </div>

      <button className="scan-btn" onClick={scan}>
        <span className={`scan-icon${scanning?' spinning':''}`}>⟳</span>
        {scanning?'Scanning…':'Scan Network'}
      </button>
    </div>
  )
}

// ── Chat area ─────────────────────────────────────────────
function ChatWindow({ user, peer, messages, onSendMessage, onSendFile, onStartCall, onClearHistory }) {
  const [draft, setDraft] = useState('')
  const bottomRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(()=>{ bottomRef.current?.scrollIntoView({behavior:'smooth'}) }, [messages])

  const send = () => {
    const t=draft.trim(); if(!t) return
    onSendMessage(t); setDraft(''); inputRef.current?.focus()
  }
  const onKey = (e) => { if(e.key==='Enter'&&!e.shiftKey){ e.preventDefault(); send() } }

  return (
    <div className="chat-area">
      <div className="chat-header">
        <div className="avatar">
          <Avatar name={peer.username} userId={peer.id} />
          <span className={`status-dot ${peer.connected?'online':'offline'}`} />
        </div>
        <div className="chat-header-info">
          <div className="chat-header-name">{peer.username}</div>
          <div className={`chat-header-status${peer.connected?' connected':''}`}>
            {peer.connected ? `● Connected · ${peer.address||''}` : '○ Connecting…'}
          </div>
        </div>
        <div className="header-actions">
          <button className="icon-btn" title="Send File" onClick={onSendFile} disabled={!peer.connected}>📎</button>
          <button className="icon-btn" title="Audio Call" onClick={()=>onStartCall('audio')} disabled={!peer.connected}>📞</button>
          <button className="icon-btn" title="Video Call" onClick={()=>onStartCall('video')} disabled={!peer.connected}>📹</button>
          <button className="icon-btn" title="Clear chat history" onClick={onClearHistory} disabled={!messages.length}>🗑️</button>
        </div>
      </div>

      <div className="messages-container">
        {messages.length===0 ? (
          <div className="empty-chat">
            <div className="ec-icon">💬</div>
            <p>Start a conversation with {peer.username}</p>
          </div>
        ) : messages.map((msg,i)=>{
          const isMine = msg.mine
          const showAvatar = i===0 || messages[i-1]?.from !== msg.from
          return (
            <div key={msg.id||i} className={`message-row${isMine?' mine':''}`}>
              {!isMine && (
                <div className="msg-avatar" style={{visibility:showAvatar?'visible':'hidden'}}>
                  <Avatar name={msg.fromUsername||peer.username} userId={msg.from} />
                </div>
              )}
              <div className="msg-bubble-group">
                {!isMine && showAvatar && <div className="msg-sender-name">{msg.fromUsername||peer.username}</div>}
                {msg.type === 'file' ? (
                  <FileMsgBubble msg={msg} />
                ) : (
                  <div className="msg-bubble">{msg.content}</div>
                )}
                <div className="msg-time">{formatTime(msg.timestamp)}</div>
              </div>
            </div>
          )
        })}
        <div ref={bottomRef}/>
      </div>

      {!peer.connected && (
        <div className="connecting-indicator">
          <div className="dot-pulse"><span/><span/><span/></div>
          Establishing connection…
        </div>
      )}

      <div className="input-bar">
        <textarea ref={inputRef} className="msg-input" rows={1}
          placeholder={peer.connected?`Message ${peer.username}…`:'Waiting for connection…'}
          value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={onKey}
          disabled={!peer.connected}/>
        <button className="send-btn" onClick={send} disabled={!draft.trim()||!peer.connected}>➤</button>
      </div>
    </div>
  )
}

function FileMsgBubble({ msg }) {
  return (
    <div className="file-msg-bubble" onClick={()=>msg.savePath&&api.openPath(msg.savePath)}
         title={msg.savePath?'Click to show in folder':''}>
      <span className="file-msg-icon">{getFileIcon(msg.filename)}</span>
      <div className="file-msg-info">
        <div className="file-msg-name">{msg.filename}</div>
        <div className="file-msg-size">{formatBytes(msg.size)}{msg.savePath?' · saved':''}</div>
      </div>
    </div>
  )
}

// ── File modals ───────────────────────────────────────────
function FileOfferModal({ offer, onAccept, onReject }) {
  return (
    <div className="modal-overlay">
      <div className="modal-card">
        <div className="modal-title">Incoming File</div>
        <div className="modal-subtitle"><strong>{offer.fromUsername}</strong> wants to send you a file</div>
        <div className="modal-file-info">
          <span className="file-icon">{getFileIcon(offer.filename)}</span>
          <div className="file-details">
            <div className="file-name">{offer.filename}</div>
            <div className="file-size">{formatBytes(offer.size)}</div>
          </div>
        </div>
        <div className="modal-actions">
          <button className="btn btn-reject" onClick={onReject}>Decline</button>
          <button className="btn btn-accept" onClick={onAccept}>Accept & Save</button>
        </div>
      </div>
    </div>
  )
}

function FileProgressModal({ transfer }) {
  return (
    <div className="modal-overlay" style={{pointerEvents:'none'}}>
      <div className="modal-card" style={{pointerEvents:'auto'}}>
        <div className="modal-title">Receiving File…</div>
        <div className="modal-file-info">
          <span className="file-icon">{getFileIcon(transfer.filename)}</span>
          <div className="file-details">
            <div className="file-name">{transfer.filename}</div>
            <div className="file-size">{transfer.progress}%</div>
          </div>
        </div>
        <div className="progress-bar"><div className="progress-fill" style={{width:transfer.progress+'%'}}/></div>
      </div>
    </div>
  )
}

// ── Group Call Picker ─────────────────────────────────────
function GroupCallPicker({ peers, onStart, onClose }) {
  const available = peers.filter(p=>p.connected)
  const [selected, setSelected] = useState(new Set())
  const toggle = (id) => setSelected(s=>{ const n=new Set(s); n.has(id)?n.delete(id):n.add(id); return n })

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" style={{width:400}} onClick={e=>e.stopPropagation()}>
        <div className="modal-title">Start Group Call</div>
        <div className="modal-subtitle">Select participants to invite (audio+video)</div>
        <div style={{maxHeight:240,overflowY:'auto',margin:'0 -8px 16px',padding:'0 8px'}}>
          {available.map(p=>(
            <div key={p.id} className={`peer-item${selected.has(p.id)?' active':''}`}
                 style={{cursor:'pointer'}} onClick={()=>toggle(p.id)}>
              <div className="avatar">
                <Avatar name={p.username} userId={p.id}/>
                <span className="status-dot online"/>
              </div>
              <div style={{flex:1,minWidth:0}}>
                <div className="peer-name">{p.username}</div>
                <div className="peer-meta">{p.address||'connected'}</div>
              </div>
              <span style={{fontSize:18,color:selected.has(p.id)?'var(--green)':'var(--text-muted)'}}>
                {selected.has(p.id)?'☑':'☐'}
              </span>
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <button className="btn btn-reject" onClick={onClose}>Cancel</button>
          <button className="btn btn-accept" onClick={()=>onStart([...selected])} disabled={selected.size<1}>
            Call {selected.size>0?`(${selected.size+1} people)`:'…'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Call Modal ────────────────────────────────────────────
function CallModal({ call, user, peers, onHangup, onAnswer, onDecline, localVideoRef, localAudioRef, localStream, getRemoteStream }) {
  const [muted, setMuted] = useState(false)
  const [videoOff, setVideoOff] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const ringtoneRef = useRef(null)

  useEffect(() => {
    const stream = localStream?.current
    if (!stream) return

    if (localVideoRef?.current) {
      localVideoRef.current.srcObject = stream
      localVideoRef.current.muted = true
      localVideoRef.current.play().catch(() => {})
    }

    if (localAudioRef?.current) {
      localAudioRef.current.srcObject = stream
      localAudioRef.current.muted = true
      localAudioRef.current.play().catch(() => {})
    }
  }, [call.status, localStream, localVideoRef, localAudioRef])

  useEffect(()=>{
    if(call.status!=='active') return
    const t = setInterval(()=>setElapsed(s=>s+1),1000)
    return ()=>clearInterval(t)
  },[call.status])

  useEffect(() => {
    if (call.status !== 'incoming' && call.status !== 'calling') return

    const audio = playTone(call.groupId ? 'group' : call.type === 'video' ? 'video' : 'audio')
    ringtoneRef.current = audio

    return () => {
      if (ringtoneRef.current) {
        ringtoneRef.current.pause()
        ringtoneRef.current.currentTime = 0
      }
      ringtoneRef.current = null
    }
  }, [call.status, call.groupId, call.type])

  const toggleMute = () => {
    const stream = localVideoRef.current?.srcObject
    const tracks = stream?.getAudioTracks()||[]
    tracks.forEach(t=>{ t.enabled=muted }); setMuted(m=>!m)
  }
  const toggleVideo = () => {
    const tracks = localVideoRef.current?.srcObject?.getVideoTracks()||[]
    tracks.forEach(t=>{ t.enabled=videoOff }); setVideoOff(v=>!v)
  }

  const isVideo = call.type==='video'
  const participantIds = call.groupId ? (call.members||[]) : [call.peerId]
  const participants = participantIds.map(id=>peers.find(p=>p.id===id)).filter(Boolean)

  if (call.status==='incoming') {
    const caller = peers.find(p=>p.id===call.peerId)
    return (
      <div className="modal-overlay">
        <div className="modal-card">
          <div className="incoming-call">
            <div style={{display:'flex',justifyContent:'center',marginBottom:12}}>
              <div style={{animation:'ring-pulse 1.2s infinite',borderRadius:'50%',display:'inline-block'}}>
                <Avatar name={caller?.username||call.peerUsername} userId={call.peerId} size="large"/>
              </div>
            </div>
            <h3>{call.peerUsername}</h3>
            <p>Incoming {call.groupId?'group ':''}{call.type} call…</p>
            <div className="call-answer-btns">
              <button className="btn-decline" onClick={onDecline}>📵</button>
              <button className="btn-answer" onClick={onAnswer}>📞</button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="call-float">
      <div className="modal-card call-modal">
        <div className="call-header">
          <div style={{display:'flex',gap:4}}>
            {call.groupId ? (
              participants.slice(0,3).map(p=>(
                <Avatar key={p.id} name={p.username} userId={p.id}/>
              ))
            ) : (
              <Avatar name={call.peerUsername} userId={call.peerId}/>
            )}
          </div>
          <div>
            <div style={{fontWeight:600,fontSize:15}}>
              {call.groupId ? `Group Call (${participantIds.length+1})` : call.peerUsername}
            </div>
            <div className={`call-status-text${call.status==='active'?' active':''}`}>
              {call.status==='active'?'● Connected':'○ Calling…'}
            </div>
          </div>
        </div>

        {isVideo && (
          <div className={`video-grid${participantIds.length<=1?' single':''}`}
               style={participantIds.length>2?{gridTemplateColumns:'1fr 1fr'}:{}}>
            {/* Local preview */}
            <div className="video-box">
              <video ref={localVideoRef} autoPlay muted playsInline
                     style={{display:videoOff?'none':'block',width:'100%',height:'100%',objectFit:'cover'}}/>
              <audio ref={localAudioRef} autoPlay muted style={{display:'none'}} />
              {videoOff && (
                <div className="video-avatar-placeholder">
                  <Avatar name={user.username} userId={user.id} size="large"/>
                  <span style={{fontSize:11,color:'var(--text-sub)'}}>Camera off</span>
                </div>
              )}
              <div className="video-label">You</div>
            </div>
            {/* Remote participant boxes */}
            {participantIds.filter(id=>call.status==='active').map(id=>{
              const p = peers.find(px=>px.id===id)
              return (
                <div key={id} className="video-box">
                  <RemoteVideo peerId={id} getRemoteStream={getRemoteStream}/>
                  <div className="video-label">{p?.username||'Peer'}</div>
                </div>
              )
            })}
          </div>
        )}
        {!isVideo && <audio ref={localAudioRef} autoPlay muted hidden />}
        {!isVideo && call.status==='active' && (
          <div style={{display:'none'}}>
            {participantIds.map(id => (
              <RemoteAudio key={id} peerId={id} getRemoteStream={getRemoteStream}/>
            ))}
          </div>
        )}

        {call.status==='active' && <div className="call-timer">{formatDuration(elapsed)}</div>}
        {call.status==='calling' && (
          <div style={{textAlign:'center',fontFamily:'var(--font-mono)',fontSize:13,color:'var(--text-sub)',padding:'12px 0'}}>
            Ringing{call.groupId?` ${participantIds.length} peer${participantIds.length>1?'s':''}…`:'…'}
          </div>
        )}

        <div className="call-controls">
          <button className={`call-ctrl-btn mute${muted?' on':''}`} onClick={toggleMute}
                  title={muted?'Unmute':'Mute'}>{muted?'🔇':'🎤'}</button>
          {isVideo && (
            <button className={`call-ctrl-btn video-toggle${videoOff?' on':''}`} onClick={toggleVideo}
                    title={videoOff?'Enable camera':'Disable camera'}>{videoOff?'📷':'📹'}</button>
          )}
          <button className="call-ctrl-btn hangup" onClick={onHangup} title="End call">📵</button>
        </div>
      </div>
    </div>
  )
}

// Separate component so each remote stream gets its own video element ref
function RemoteVideo({ peerId, getRemoteStream }) {
  const ref = useRef()

  useEffect(() => {
    let interval = null

    const attachStream = () => {
      const stream = getRemoteStream(peerId)
      if (ref.current && stream) {
        if (ref.current.srcObject !== stream) {
          ref.current.srcObject = stream
        }
        clearInterval(interval)
        interval = null
      }
    }

    attachStream()
    if (!ref.current?.srcObject) {
      interval = setInterval(attachStream, 300)
    }

    return () => {
      if (interval) clearInterval(interval)
    }
  }, [peerId, getRemoteStream])

  return <video ref={ref} autoPlay playsInline style={{width:'100%',height:'100%',objectFit:'cover'}} />
}


function RemoteAudio({ peerId, getRemoteStream }) {
  const ref = useRef()

  useEffect(() => {
    let interval = null

    const attachStream = () => {
      const stream = getRemoteStream(peerId)
      if (ref.current && stream) {
        if (ref.current.srcObject !== stream) {
          ref.current.srcObject = stream
        }
        clearInterval(interval)
        interval = null
      }
    }

    attachStream()
    if (!ref.current?.srcObject) {
      interval = setInterval(attachStream, 300)
    }

    return () => {
      if (interval) clearInterval(interval)
    }
  }, [peerId, getRemoteStream])

  return <audio ref={ref} autoPlay />
}

// function RemoteAudio({ peerId, getRemoteStream }) {
//   const audioRef = useRef(null)
//   useEffect(() => {
//     const attach = () => {
//       const stream = getRemoteStream(peerId)
//       if (audioRef.current && stream) {
//         audioRef.current.srcObject = stream
//       }
//     }
//     attach()
//     const timer = setInterval(attach, 500)
//     return () => clearInterval(timer)
//   }, [peerId, getRemoteStream])
//   return <audio ref={audioRef} autoPlay hidden />
// }

// ── Toast ─────────────────────────────────────────────────
function ToastContainer({ toasts }) {
  return (
    <div className="toast-container">
      {toasts.map(t=>(
        <div key={t.id} className="toast">
          <span className="toast-icon">{t.icon||'✅'}</span>
          <div className="toast-body">
            <div className="toast-title">{t.title}</div>
            <div className="toast-sub">{t.sub}</div>
          </div>
          {t.action&&<button className="toast-action" onClick={t.action.fn}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  )
}

// ── Main App ──────────────────────────────────────────────
export default function App() {
  const [loading, setLoading]     = useState(true)
  const [user, setUser]           = useState(null)
  const [platform, setPlatform]   = useState('darwin')
  const [peers, setPeers]         = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [messages, setMessages]   = useState({})
  const [unread, setUnread]       = useState({})
  const [fileOffers, setFileOffers] = useState([])
  const [fileProgress, setFileProgress] = useState(null)
  const [toasts, setToasts]       = useState([])
  const [editingName, setEditingName] = useState(false)
  const [groupCallPicker, setGroupCallPicker] = useState(false)

  const selectedIdRef = useRef(null)
  const callTimeouts = useRef({})
  const fileTimeouts = useRef({})
  useEffect(()=>{ selectedIdRef.current=selectedId },[selectedId])

  const addToast = useCallback((t)=>{
    const id = Date.now()
    setToasts(prev=>[...prev,{...t,id}])
    setTimeout(()=>setToasts(prev=>prev.filter(x=>x.id!==id)),5000)
  },[])

  const clearCallTimer = useCallback((peerId) => {
    if (callTimeouts.current[peerId]) {
      clearTimeout(callTimeouts.current[peerId])
      delete callTimeouts.current[peerId]
    }
  }, [])

  const clearFileTimer = useCallback((transferId) => {
    if (fileTimeouts.current[transferId]) {
      clearTimeout(fileTimeouts.current[transferId])
      delete fileTimeouts.current[transferId]
    }
  }, [])

    const { call, startCall, startGroupCall, hangup, answerCall, declineCall,
      handleSignal, localVideoRef, localAudioRef, localStream, getRemoteStream } = useWebRTC({ user, peers })

  // ── Peer state helpers ────────────────────────────────
  const upsertPeer = useCallback((data, connectedOverride) => {
    setPeers(prev => {
      const idx             = prev.findIndex(p => p.id === data.id)
      const existingConnected = idx >= 0 ? prev[idx].connected : false

      // Rule: only peer-tcp-connect (true) and peer-tcp-disconnect (via
      // setPeerConnected) are authoritative for the `connected` flag.
      // Discovery announces (connectedOverride=false) update metadata only —
      // they must never downgrade an active TCP connection back to false.
      const connected =
        connectedOverride === true  ? true            // TCP handshake confirmed
      : connectedOverride === false ? existingConnected // discovery: preserve TCP state
      : data.connected ?? false                         // fallback (unused in practice)

      const next = { ...data, connected }

      if (idx >= 0) {
        const existing = prev[idx]
        // Skip re-render when nothing visible changed
        if (
          existing.username  === next.username  &&
          existing.address   === next.address   &&
          existing.connected === next.connected
        ) return prev
        if (existing.connected !== next.connected) {
          console.log('[APP] peer-connected state changed', next.id, existing.connected, '→', next.connected)
        }
        const arr = [...prev]
        arr[idx] = { ...existing, ...next }
        return arr
      }

      return [...prev, next]
    })
  }, [])

  const setPeerConnected = useCallback((peerId, connected) => {
    setPeers(prev=>prev.map(p=>p.id===peerId?{...p,connected}:p))
  },[])

  // ── Message helpers ───────────────────────────────────
  const addMessage = useCallback((peerId, msg) => {
    setMessages(prev=>({...prev,[peerId]:[...(prev[peerId]||[]),msg]}))
    if (selectedIdRef.current!==peerId) {
      setUnread(prev=>({...prev,[peerId]:(prev[peerId]||0)+1}))
    }
  },[])

  // Load chat history once when user is set
  useEffect(() => {
    if (!user?.id) return
    let cancelled = false
    api.getChatHistory().then(history => {
      if (cancelled) return
      if (history && typeof history === 'object') {
        console.log('[APP] Loaded chat history:', Object.keys(history).length, 'peers')
        setMessages(history)
      }
    }).catch(err => {
      console.error('[APP] Failed to load chat history:', err)
    })
    return () => { cancelled = true }
  }, [user?.id])

  // Debounce and save chat history when messages change
  useEffect(() => {
    const timer = setTimeout(() => {
      api.saveChatHistory(messages).catch(err => {
        console.error('[APP] Failed to save chat history:', err)
      })
    }, 1000) // Debounce: save 1 second after last message change
    return () => clearTimeout(timer)
  }, [messages])

  const clearChatHistory = async (peerId) => {
    if (!peerId) return
    setMessages(prev => {
      const next = { ...prev }
      delete next[peerId]
      return next
    })
    await api.clearChatHistory(peerId)
  }

  const clearAllChatHistory = async () => {
    if (!window.confirm('Clear all chat history? This cannot be undone.')) return
    setMessages({})
    setUnread({})
    await api.clearChatHistory()
  }

  // ── Init & event listeners ────────────────────────────
  useEffect(()=>{
    const cleanups = []
    ;(async()=>{
      const [u,plat] = await Promise.all([api.getUser(), api.platform()])
      setPlatform(plat)
      if (u?.username) {
        setUser(u)
        const existing = await api.getPeers()
        existing.forEach(p=>upsertPeer(p,false))
      }
      setLoading(false)
    })()

    cleanups.push(api.on('peer-found', p => {
      console.log('[APP] peer-found', p)
      upsertPeer(p,false)
    }))
    cleanups.push(api.on('peer-lost', id => {
      console.log('[APP] peer-lost', id)
      setPeers(prev=>prev.filter(p=>p.id!==id))
      if (selectedIdRef.current===id) setSelectedId(null)
    }))
    cleanups.push(api.on('peer-tcp-connect', peer => {
      console.log('[APP] peer-tcp-connect', peer)
      upsertPeer(peer,true)
    }))
    cleanups.push(api.on('peer-tcp-disconnect', id => {
      console.log('[APP] peer-tcp-disconnect', id)
      setPeerConnected(id,false)
    }))

    cleanups.push(api.on('new-message', msg => {
      playTone('message')
      addMessage(msg.from, { ...msg, id:`${msg.from}-${msg.timestamp}`, mine:false })
    }))

    cleanups.push(api.on('file-offer', offer => {
      clearFileTimer(offer.transferId)
      setFileOffers(prev=>[...prev,offer])
      fileTimeouts.current[offer.transferId] = setTimeout(() => {
        api.rejectFile(offer.transferId, offer.from)
        setFileOffers(prev=>prev.filter(o=>o.transferId!==offer.transferId))
        delete fileTimeouts.current[offer.transferId]
        addToast({ icon:'⏰', title:'User not Available.', sub:'File request expired' })
      }, 40000)
    }))

    cleanups.push(api.on('file-progress', p => {
      setFileProgress(prev=>prev?{...prev,...p}:{...p})
    }))

    cleanups.push(api.on('file-sent', info => {
      addToast({ icon:'✅', title:'File sent', sub:info.filename })
    }))

    cleanups.push(api.on('file-received', info => {
      setFileProgress(null)
      // Add file message to the sender's chat
      if (info.from) {
        addMessage(info.from, {
          id: info.transferId,
          from: info.from, fromUsername:'', mine:false,
          type:'file', filename:info.filename, savePath:info.savePath,
          timestamp:Date.now(),
        })
      }
      addToast({
        icon:'📥', title:'File received', sub:info.filename,
        action:{ label:'Show', fn:()=>api.openPath(info.savePath) },
      })
    }))

    cleanups.push(api.on('file-rejected', info => {
      addToast({ icon:'🚫', title:'File declined', sub:info.filename })
    }))

    cleanups.push(api.on('rtc-signal', sig => {
      if (sig?.data?.type === 'call-offer') {
        clearCallTimer(sig.from)
        callTimeouts.current[sig.from] = setTimeout(() => {
          declineCall()
          delete callTimeouts.current[sig.from]
          addToast({ icon:'⏰', title:'User not Available.', sub:'Call request expired' })
        }, 40000)
      }
      return handleSignal(sig)
    }))

    return ()=>cleanups.forEach(fn=>fn&&fn())
  },[upsertPeer,setPeerConnected,addMessage,addToast,handleSignal,clearCallTimer,clearFileTimer,declineCall])

  const selectPeer = useCallback((id)=>{
    setSelectedId(id); setUnread(prev=>({...prev,[id]:0}))
  },[])

  const sendMessage = async (content) => {
    if (!selectedId) return
    const ok = await api.sendMessage(selectedId,content)
    if (ok) addMessage(selectedId,{
      id:`${user.id}-${Date.now()}`, from:user.id, fromUsername:user.username,
      content, timestamp:Date.now(), mine:true,
    })
  }

  const sendFile = async () => {
    if (!selectedId) return
    const filePath = await api.selectFile(); if (!filePath) return
    const result = await api.offerFile(selectedId,filePath)
    if (result) {
      addMessage(selectedId,{
        id:result.transferId, from:user.id, fromUsername:user.username,
        type:'file', filename:result.filename, size:result.size,
        timestamp:Date.now(), mine:true,
      })
      addToast({ icon:'📤', title:'File offer sent', sub:result.filename })
    }
  }

  const acceptFile = async (offer) => {
    clearFileTimer(offer.transferId)
    await api.acceptFile(offer.transferId, offer.from, offer.filename)
    setFileOffers(prev=>prev.filter(o=>o.transferId!==offer.transferId))
    setFileProgress({ transferId:offer.transferId, filename:offer.filename, progress:0 })
  }

  const rejectFile = (offer) => {
    clearFileTimer(offer.transferId)
    api.rejectFile(offer.transferId, offer.from)
    setFileOffers(prev=>prev.filter(o=>o.transferId!==offer.transferId))
  }

  const selectedPeer = useMemo(()=>peers.find(p=>p.id===selectedId),[peers,selectedId])

  if (loading) return (
    <div style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
      height:'100vh',background:'var(--bg)',color:'var(--text-sub)',
      fontFamily:'var(--font-mono)',fontSize:13,letterSpacing:1}}>
      INITIALIZING…
    </div>
  )

  return (
    <div className="app-layout">
      <TitleBar platform={platform}/>

      {!user?.username ? (
        <SetupScreen onComplete={u=>setUser(u)}/>
      ) : (
        <div className="content-area">
          <Sidebar
            user={user} peers={peers} selectedId={selectedId}
            unreadCounts={unread} onSelectPeer={selectPeer}
            onEditName={()=>setEditingName(true)}
            onGroupCall={()=>setGroupCallPicker(true)}
            onClearAllHistory={clearAllChatHistory}
            hasHistory={Object.keys(messages).length > 0}
          />
          {selectedPeer ? (
            <ChatWindow
              user={user} peer={selectedPeer}
              messages={messages[selectedId]||[]}
              onSendMessage={sendMessage}
              onSendFile={sendFile}
              onStartCall={type=>startCall(selectedId,type)}
              onClearHistory={()=>clearChatHistory(selectedId)}
            />
          ) : (
            <div className="no-selection">
              <div className="no-selection-logo">TSoM</div>
              <p>{peers.length===0?'Scanning for devices on your network…':
                 `${peers.length} peer${peers.length>1?'s':''} found — select one to chat`}</p>
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      {editingName && (
        <EditUsernameModal
          current={user.username}
          onSave={u=>{ setUser(u); setEditingName(false) }}
          onClose={()=>setEditingName(false)}
        />
      )}

      {groupCallPicker && (
        <GroupCallPicker
          peers={peers}
          onStart={ids=>{ setGroupCallPicker(false); startGroupCall(ids,'video') }}
          onClose={()=>setGroupCallPicker(false)}
        />
      )}

      {fileOffers.length>0 && (
        <FileOfferModal
          offer={fileOffers[0]}
          onAccept={()=>acceptFile(fileOffers[0])}
          onReject={()=>rejectFile(fileOffers[0])}
        />
      )}

      {fileProgress && !fileOffers.length && <FileProgressModal transfer={fileProgress}/>}

      {call && (
        <CallModal
          call={call} user={user} peers={peers}
          onHangup={() => { clearCallTimer(call?.peerId); hangup() }}
          onAnswer={async () => { clearCallTimer(call?.peerId); await answerCall() }}
          onDecline={() => { clearCallTimer(call?.peerId); declineCall() }}
          localVideoRef={localVideoRef} localAudioRef={localAudioRef} localStream={localStream} getRemoteStream={getRemoteStream}
        />
      )}

      <ToastContainer toasts={toasts}/>
    </div>
  )
}
