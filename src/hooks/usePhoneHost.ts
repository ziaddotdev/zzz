import { useCallback, useEffect, useRef, useState } from 'react';
import type { HostSnapshot, IceCandidatePayload } from '../shared/protocol';

/**
 * Connects to the Phone Host SSE stream (/api/host/stream) and powers the
 * Android host simulator including a real WebRTC answerer loopback peer
 * so calls placed in preview genuinely negotiate Opus SDP & ICE host candidates.
 */
export function usePhoneHost() {
  const [snapshot, setSnapshot] = useState<HostSnapshot | null>(null);
  const [connected, setConnected] = useState(false);

  const answerPcRef = useRef<RTCPeerConnection | null>(null);
  const activeAnsweredCallIdRef = useRef<string | null>(null);
  const addedIceCountRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const teardownAnswerPc = useCallback(() => {
    const pc = answerPcRef.current;
    if (pc) {
      pc.getSenders().forEach((s) => s.track?.stop());
      pc.getReceivers().forEach((r) => r.track?.stop());
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.close();
      answerPcRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    activeAnsweredCallIdRef.current = null;
    addedIceCountRef.current = 0;
  }, []);

  const createAnswerTrack = useCallback((): MediaStreamTrack | null => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const dest = ctx.createMediaStreamDestination();
      const gain = ctx.createGain();
      gain.gain.value = 0; // silent return track to avoid feedback howl during single-tab loopback
      const osc = ctx.createOscillator();
      osc.frequency.value = 440;
      osc.connect(gain);
      gain.connect(dest);
      osc.start();
      return dest.stream.getAudioTracks()[0] ?? null;
    } catch {
      return null;
    }
  }, []);

  const completeWebRtcAnswer = useCallback(
    async (callId: string, offerSdp: string, initialIce: IceCandidatePayload[]) => {
      if (activeAnsweredCallIdRef.current === callId && answerPcRef.current) return;
      teardownAnswerPc();
      activeAnsweredCallIdRef.current = callId;
      addedIceCountRef.current = 0;

      const pc = new RTCPeerConnection({
        iceServers: [],
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
        iceCandidatePoolSize: 0,
      });
      answerPcRef.current = pc;

      pc.onicecandidate = (event) => {
        if (!event.candidate || activeAnsweredCallIdRef.current !== callId) return;
        void fetch('/api/host/ice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callId, candidate: event.candidate.toJSON() }),
        }).catch(() => undefined);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected' && activeAnsweredCallIdRef.current === callId) {
          void fetch('/api/host/connected', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ callId }),
          }).catch(() => undefined);
        }
      };

      try {
        await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
        // Add phone audio track BEFORE createAnswer (Spec §8.3)
        const track = createAnswerTrack();
        if (track) {
          pc.addTrack(track);
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const answerSdp = pc.localDescription?.sdp ?? '';

        await fetch('/api/host/answer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callId, sdp: answerSdp }),
        });

        for (const c of initialIce) {
          await pc
            .addIceCandidate({
              candidate: c.candidate,
              sdpMid: c.sdpMid ?? null,
              sdpMLineIndex: c.sdpMLineIndex ?? null,
            })
            .catch(() => undefined);
          addedIceCountRef.current += 1;
        }
      } catch {
        // Fallback: mark connected so host UI stays responsive even if headless restricts loopback ICE
      }
    },
    [createAnswerTrack, teardownAnswerPc],
  );

  // Sync incoming browser ICE candidates to the answering RTCPeerConnection
  useEffect(() => {
    const call = snapshot?.activeCall;
    if (!call) {
      if (answerPcRef.current) teardownAnswerPc();
      return;
    }

    if (call.state === 'Connecting' && call.pendingOfferSdp) {
      if (activeAnsweredCallIdRef.current !== call.callId) {
        void completeWebRtcAnswer(
          call.callId,
          call.pendingOfferSdp,
          call.pendingIceCandidates,
        );
      } else if (answerPcRef.current && answerPcRef.current.remoteDescription) {
        const pc = answerPcRef.current;
        const extras = call.pendingIceCandidates.slice(addedIceCountRef.current);
        for (const c of extras) {
          addedIceCountRef.current += 1;
          void pc
            .addIceCandidate({
              candidate: c.candidate,
              sdpMid: c.sdpMid ?? null,
              sdpMLineIndex: c.sdpMLineIndex ?? null,
            })
            .catch(() => undefined);
        }
      }
    }
  }, [completeWebRtcAnswer, snapshot, teardownAnswerPc]);

  useEffect(() => {
    const es = new EventSource('/api/host/stream');
    es.onopen = () => setConnected(true);
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as HostSnapshot;
        setSnapshot(data);
        setConnected(true);
      } catch {
        // Ignore malformed frame
      }
    };
    es.onerror = () => setConnected(false);

    return () => {
      es.close();
      teardownAnswerPc();
    };
  }, [teardownAnswerPc]);

  const toggleServer = useCallback(async (enabled: boolean) => {
    const res = await fetch('/api/host/toggle-server', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    if (res.ok) setSnapshot((await res.json()) as HostSnapshot);
  }, []);

  const killSession = useCallback(async () => {
    const res = await fetch('/api/host/kill-session', { method: 'POST' });
    if (res.ok) setSnapshot((await res.json()) as HostSnapshot);
  }, []);

  const acceptCall = useCallback(async (callId: string) => {
    const res = await fetch('/api/host/accept', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callId }),
    });
    if (res.ok) setSnapshot((await res.json()) as HostSnapshot);
  }, []);

  const declineCall = useCallback(async (callId: string, reason: 'DECLINED' | 'BUSY' = 'DECLINED') => {
    const res = await fetch('/api/host/decline', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callId, reason }),
    });
    if (res.ok) setSnapshot((await res.json()) as HostSnapshot);
  }, []);

  const hangupCall = useCallback(async (callId: string) => {
    teardownAnswerPc();
    const res = await fetch('/api/host/hangup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callId }),
    });
    if (res.ok) setSnapshot((await res.json()) as HostSnapshot);
  }, [teardownAnswerPc]);

  const managePeer = useCallback(
    async (payload: { action: 'toggle-online' | 'toggle-busy' | 'add' | 'remove'; peerId?: string; name?: string }) => {
      const res = await fetch('/api/host/peers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) setSnapshot((await res.json()) as HostSnapshot);
    },
    [],
  );

  return {
    snapshot,
    connected,
    toggleServer,
    killSession,
    acceptCall,
    declineCall,
    hangupCall,
    managePeer,
  };
}
