// useWebRTC.js

import { useState, useRef } from 'react'

export default function useWebRTC({ user }) {
  const [call, setCall] = useState(null)

  const pcs = useRef({})
  const remoteStreams = useRef({})
  const localStream = useRef(null)
  const pendingCandidates = useRef({})

  const localVideoRef = useRef(null)
  const localAudioRef = useRef(null)

  // ───────────── GET MEDIA ─────────────
  const getMedia = async (type) => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: type === 'video'
    })

    localStream.current = stream

    if (type === 'video' && localVideoRef.current) {
      localVideoRef.current.srcObject = stream
    }

    return stream
  }

  // ───────────── STOP MEDIA ─────────────
  const stopMedia = () => {
    localStream.current?.getTracks().forEach(t => t.stop())
    localStream.current = null
  }

  // ───────────── CREATE PEER ─────────────
  const createPC = (peerId) => {
    if (pcs.current[peerId]) return pcs.current[peerId]

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    })

    pcs.current[peerId] = pc

    pc.ontrack = (e) => {
      remoteStreams.current[peerId] = e.streams[0]
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        window.electronAPI.sendRtcSignal(peerId, {
          type: 'ice',
          candidate: e.candidate
        })
      }
    }

    return pc
  }

  // ───────────── ADD TRACKS ─────────────
  const addTracks = (pc) => {
    localStream.current?.getTracks().forEach(track => {
      pc.addTrack(track, localStream.current)
    })
  }

  // ───────────── START CALL ─────────────
  const startCall = async (peerId, type = 'video') => {
    await getMedia(type)

    const pc = createPC(peerId)
    addTracks(pc)

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)

    window.electronAPI.sendRtcSignal(peerId, {
      type: 'call-offer',
      sdp: offer,
      callType: type,
      fromUsername: user.username
    })

    setCall({ peerId, type, status: 'calling' })
  }

  // ───────────── ANSWER CALL ─────────────
  const answerCall = async () => {
    if (!call) return

    await getMedia(call.type)

    const pc = createPC(call.peerId)
    addTracks(pc)

    await pc.setRemoteDescription(new RTCSessionDescription(call.offer))

    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)

    window.electronAPI.sendRtcSignal(call.peerId, {
      type: 'call-answer',
      sdp: answer
    })

    setCall(prev => ({ ...prev, status: 'active' }))
  }

  // ───────────── HANDLE SIGNAL ─────────────
  const handleSignal = async ({ from, data }) => {
    if (data.type === 'call-offer') {
      setCall({
        peerId: from,
        type: data.callType,
        status: 'incoming',
        offer: data.sdp
      })
    }

    if (data.type === 'call-answer') {
      const pc = pcs.current[from]
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp))
      setCall(prev => ({ ...prev, status: 'active' }))
    }

    if (data.type === 'ice') {
      const pc = pcs.current[from]
      if (pc) {
        await pc.addIceCandidate(new RTCIceCandidate(data.candidate))
      }
    }

    if (data.type === 'call-end') {
      hangup(from)
    }
  }

  // ───────────── HANGUP ─────────────
  const hangup = (peerId) => {
    pcs.current[peerId]?.close()
    delete pcs.current[peerId]
    delete remoteStreams.current[peerId]

    stopMedia()
    setCall(null)
  }

  const getRemoteStream = (peerId) => {
    return remoteStreams.current[peerId] || null
  }

  return {
    call,
    startCall,
    answerCall,
    hangup,
    handleSignal,
    localVideoRef,
    localAudioRef,
    getRemoteStream
  }
}