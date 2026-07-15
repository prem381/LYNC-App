//===================================================================================
import { useState, useRef, useCallback } from 'react'

function useWebRTC({ user, peers }) {
  const [call, setCall] = useState(null)

  const pcs = useRef({})
  const remoteStreams = useRef({})
  const iceBuf = useRef({})

  const localStream = useRef(null)
  const localVideoRef = useRef(null)
  const localAudioRef = useRef(null)

  const callRef = useRef(null)
  const setCallSync = useCallback((next) => {
    const value = typeof next === 'function' ? next(callRef.current) : next
    callRef.current = value
    setCall(value)
  }, [])

  const getRemoteStream = useCallback(
    (peerId) => remoteStreams.current[peerId] || null,
    []
  )

  const removePeerConnection = (peerId) => {
    const pc = pcs.current[peerId]
    if (pc) {
      try { pc.close() } catch (e) {}
    }

    delete pcs.current[peerId]
    delete remoteStreams.current[peerId]
    delete iceBuf.current[peerId]
  }

  const updateCallAfterPeerLeft = (peerId) => {
    const remainingPeerIds = Object.keys(pcs.current)

    if (!remainingPeerIds.length) {
      stopLocalStream()
      setCallSync(null)
      return
    }

    setCallSync(prev => {
      if (!prev) return prev

      if (!prev.groupId) {
        return prev
      }

      const members = (prev.members || []).filter(id => id !== peerId)
      if (!members.length) {
        return null
      }

      const nextPeerId = prev.peerId === peerId ? members[0] : prev.peerId
      return {
        ...prev,
        peerId: nextPeerId,
        members,
        status: 'active',
      }
    })
  }

  // ─────────────────────────────────────────────
  // MEDIA
  // ─────────────────────────────────────────────
  const getMedia = async (type) => {
    try {
      if (type === 'video') {
        await window.electronAPI.checkMediaAccess('camera')
      }
      await window.electronAPI.checkMediaAccess('microphone')
    } catch (e) {
      console.warn('[RTC] media permission request failed:', e.message)
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: type === 'video'
    })

    localStream.current = stream

    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream
    }
    if (localAudioRef.current) {
      localAudioRef.current.srcObject = stream
    }

    return stream
  }

  const stopLocalStream = () => {
    try {
      if (localStream.current) {
        console.log('[RTC] stopLocalStream: stopping tracks', localStream.current.getTracks().map(t=>({kind:t.kind,enabled:t.enabled,readyState:t.readyState})))
        localStream.current.getTracks().forEach(t => {
          try { t.stop() } catch (e) {}
        })
        console.log('[RTC] stopLocalStream: tracks stopped')
      }
    } catch (e) {
      console.warn('[RTC] stopLocalStream failed', e)
    }

    if (localVideoRef.current) localVideoRef.current.srcObject = null
    if (localAudioRef.current) localAudioRef.current.srcObject = null
    localStream.current = null
  }

  // ─────────────────────────────────────────────
  // PEER CONNECTION CREATION
  // ─────────────────────────────────────────────
  const createPC = (peerId) => {
    if (pcs.current[peerId]) return pcs.current[peerId]

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    })

    pcs.current[peerId] = pc

    // ✅ Add local tracks
    localStream.current.getTracks().forEach(track => {
      pc.addTrack(track, localStream.current)
    })

    // ✅ Receive remote tracks
    pc.ontrack = (event) => {
      console.log('[RTC] track from', peerId)

      if (!remoteStreams.current[peerId]) {
        remoteStreams.current[peerId] = new MediaStream()
      }

      if (event.streams && event.streams[0] && event.streams[0].getTracks().length) {
        event.streams[0].getTracks().forEach(track => {
          remoteStreams.current[peerId].addTrack(track)
        })
      } else if (event.track) {
        remoteStreams.current[peerId].addTrack(event.track)
      }
    }

    // ✅ ICE candidates
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        const candidate = event.candidate.toJSON
          ? event.candidate.toJSON()
          : {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid,
              sdpMLineIndex: event.candidate.sdpMLineIndex,
              usernameFragment: event.candidate.usernameFragment,
            }

        window.electronAPI.sendRtcSignal(peerId, {
          type: 'ice',
          candidate
        })
      }
    }

    // ✅ Debug logs
    pc.onconnectionstatechange = () => {
      console.log('[RTC]', peerId, pc.connectionState)

      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        console.warn('[RTC] connection failed → cleaning up')
        removePeerConnection(peerId)
        updateCallAfterPeerLeft(peerId)
      }
    }

    pc.oniceconnectionstatechange = () => {
      console.log('[RTC ICE]', peerId, pc.iceConnectionState)
    }

    return pc
  }

  const uniqueIds = (ids = []) => [...new Set((ids || []).filter(Boolean))]

  const sendOfferToPeer = async (peerId, metadata = {}) => {
    if (!peerId || pcs.current[peerId]) return false

    const pc = createPC(peerId)
    if (!pc) return false

    try {
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)

      window.electronAPI.sendRtcSignal(peerId, {
        type: 'call-offer',
        sdp: offer,
        callType: metadata.callType || 'video',
        groupId: metadata.groupId || null,
        members: metadata.members || [peerId],
        fromUsername: user.username,
      })

      return true
    } catch (err) {
      console.error('[RTC] failed to send offer to', peerId, err)
      return false
    }
  }

  const answerIncomingOffer = async (peerId, offerData, existingCall = null) => {
    const callType = existingCall?.type || offerData.callType || 'video'
    const groupId = existingCall?.groupId || offerData.groupId || null
    const members = uniqueIds([...(existingCall?.members || []), ...(offerData?.members || []), peerId])

    if (!offerData?.sdp || !offerData.sdp.type || !offerData.sdp.sdp) {
      console.error('[RTC] Invalid SDP received for answer', { peerId, offerData })
      return
    }

    await getMedia(callType)

    const pc = createPC(peerId)
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(offerData.sdp))
    } catch (err) {
      console.error('[RTC] answerIncomingOffer: failed to setRemoteDescription', err, { peerId, offerData })
      window.electronAPI.sendRtcSignal(peerId, { type: 'call-end' })
      return
    }

    await flushIce(peerId)

    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)

    window.electronAPI.sendRtcSignal(peerId, {
      type: 'call-answer',
      sdp: answer,
    })

    setCallSync(prev => ({
      ...(prev || {}),
      peerId: prev?.peerId || peerId,
      peerUsername: prev?.peerUsername || offerData.fromUsername || '',
      type: callType,
      status: 'active',
      pendingOffer: null,
      groupId,
      members,
    }))

    if (groupId) {
      const targets = members.filter((id) => id && id !== peerId && id !== user.id && !pcs.current[id])
      for (const targetId of targets) {
        await sendOfferToPeer(targetId, { callType, groupId, members })
      }
    }
  }

  // ─────────────────────────────────────────────
  // ICE BUFFER FLUSH
  // ─────────────────────────────────────────────
  const flushIce = async (peerId) => {
    const pc = pcs.current[peerId]
    const buf = iceBuf.current[peerId]

    if (!pc || !buf) return

    for (const c of buf) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c))
      } catch (e) {
        console.warn('[RTC] ICE flush error:', e.message)
      }
    }

    delete iceBuf.current[peerId]
  }

  // ─────────────────────────────────────────────
  // START CALL
  // ─────────────────────────────────────────────
const startCall = async (peerId, type = 'video') => {
  console.log('[RTC] startCall', peerId, type)

  if (callRef.current && callRef.current.peerId !== peerId) {
    console.log('[RTC] startCall: ending existing call before dialing new peer')
    hangup()
  }

  await getMedia(type)

  const ok = await sendOfferToPeer(peerId, { callType: type })
  if (!ok) {
    console.error('[RTC] Failed to create peer connection')
    return
  }

  setCallSync({
    peerId,
    peerUsername: '',
    type,
    status: 'calling'
  })
}

  const startGroupCall = async (peerIds = [], type = 'video') => {
    const targets = [...new Set((peerIds || []).filter(id => id))]
    if (!targets.length) return

    await getMedia(type)

    const groupId = `group-${Date.now()}`
    setCallSync({
      peerId: targets[0],
      members: targets,
      groupId,
      type,
      status: 'calling'
    })

    for (const peerId of targets) {
      await sendOfferToPeer(peerId, { callType: type, groupId, members: targets })
    }
  }

  // ─────────────────────────────────────────────
  // ANSWER CALL
  // ─────────────────────────────────────────────
  const answerCall = async () => {
    const c = callRef.current
    if (!c) return
    console.log('[RTC] answerCall', c.peerId, c.type)

    const offer = c.pendingOffer
    if (!offer || !offer.type || !offer.sdp) {
      console.error('[RTC] answerCall: invalid pendingOffer, refusing to answer', { pendingOffer: offer, call: c })
      window.electronAPI.sendRtcSignal(c.peerId, { type: 'call-end' })
      stopLocalStream()
      setCallSync(null)
      return
    }

    await answerIncomingOffer(c.peerId, { sdp: offer, callType: c.type, groupId: c.groupId || null, members: c.members || [c.peerId], fromUsername: c.peerUsername || '' }, c)
  }

  const declineCall = () => {
    const c = callRef.current
    if (!c) return
    const targets = c.groupId ? (c.members || [c.peerId]) : [c.peerId]
    console.log('[RTC] declineCall', targets)
    targets.forEach(peerId => {
      if (peerId) {
        window.electronAPI.sendRtcSignal(peerId, { type: 'call-end' })
        const pc = pcs.current[peerId]
        if (pc) pc.close()
        delete pcs.current[peerId]
        delete remoteStreams.current[peerId]
      }
    })
    stopLocalStream()
    setCallSync(null)
  }

  // ─────────────────────────────────────────────
  // SIGNAL HANDLER
  // ─────────────────────────────────────────────
  const handleSignal = useCallback(async (signal) => {
    console.log('[RTC] handleSignal', signal)
    const { from, data } = signal

    // OFFER
    if (data.type === 'call-offer') {
      try {
        console.log('[RTC] incoming offer', { from, callType: data.callType, sdp: JSON.stringify(data.sdp, (k,v)=>(typeof v==='string' && v.length>1000)? v.slice(0,1000)+'...':v) })
      } catch (e) {
        console.log('[RTC] incoming offer', { from, callType: data.callType, sdp: data.sdp })
      }

      if (!data.sdp || !data.sdp.type || !data.sdp.sdp) {
        console.error('[RTC] Invalid SDP received')
        return
      }

      const existingCall = callRef.current
      const isSameGroup = Boolean(existingCall?.groupId && data.groupId && existingCall.groupId === data.groupId)

      if (existingCall && !isSameGroup) {
        window.electronAPI.sendRtcSignal(from, { type: 'call-end' })
        return
      }

      if (existingCall && isSameGroup) {
        await answerIncomingOffer(from, data, existingCall)
        return
      }

      setCallSync({
        peerId: from,
        peerUsername: data.fromUsername,
        type: data.callType,
        status: 'incoming',
        pendingOffer: data.sdp || null,
        groupId: data.groupId || null,
        members: data.members || [from]
      })
      return
    }

    // ANSWER
    if (data.type === 'call-answer') {
      console.log('[RTC] received answer from', from)
      const pc = pcs.current[from]
      if (!pc) return

      try {
        await pc.setRemoteDescription(
          new RTCSessionDescription(data.sdp)
        )
      } catch (err) {
        console.error('[RTC] handleSignal: failed to setRemoteDescription for answer', err, { from, sdp: data.sdp })
        return
      }

      await flushIce(from) // ✅ FIX

      setCallSync(prev => ({ ...prev, status: 'active' }))
      return
    }

    // ICE
    if (data.type === 'ice') {
      try {
        console.log('[RTC] received ice from', from, JSON.stringify(data.candidate))
      } catch (e) {
        console.log('[RTC] received ice from', from, data.candidate)
      }
      const pc = pcs.current[from]
      if (!pc) return

      const candidate = new RTCIceCandidate(data.candidate)

      if (pc.remoteDescription && pc.remoteDescription.type) {
        await pc.addIceCandidate(candidate)
      } else {
        if (!iceBuf.current[from]) iceBuf.current[from] = []
        iceBuf.current[from].push(data.candidate)
      }
      return
    }

    // END
    if (data.type === 'call-end') {
      removePeerConnection(from)
      updateCallAfterPeerLeft(from)
    }
  }, [])

  // ─────────────────────────────────────────────
  // HANGUP
  // ─────────────────────────────────────────────
  const hangup = () => {
    const c = callRef.current
    if (!c) return
    const targets = c.groupId ? (c.members || [c.peerId]) : [c.peerId]
    console.log('[RTC] hangup', targets)

    targets.forEach(peerId => {
      if (peerId) {
        window.electronAPI.sendRtcSignal(peerId, { type: 'call-end' })
      }
    })

    Object.values(pcs.current).forEach(pc => pc.close())

    pcs.current = {}
    remoteStreams.current = {}
    iceBuf.current = {}
    stopLocalStream()
    setCallSync(null)
  }

  return {
    call,
    startCall,
    startGroupCall,
    answerCall,
    declineCall,
    hangup,
    handleSignal,
    localVideoRef,
    localAudioRef,
    localStream,
    getRemoteStream
  }
}

export default useWebRTC
