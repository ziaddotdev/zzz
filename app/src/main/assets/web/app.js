"use strict";
const S = {
    title: 'إنتركم',
    nameLabel: 'اسمك إيه؟',
    nameHint: 'الاسم ده اللي هيظهر على التليفون',
    enter: 'يلا',
    peersTitle: 'الأجهزة اللي على الشبكة',
    peersEmpty: 'مفيش أجهزة ظاهرة. اتأكد إن التطبيق شغال على التليفونات التانية.',
    call: 'اتصل',
    calling: 'بيرن…',
    inCall: 'في مكالمة',
    mute: 'اكتم',
    unmute: 'شغّل الصوت',
    hangup: 'اقفل',
    ended: 'انتهت المكالمة',
    declined: 'مرفوضة',
    busy: 'مشغول',
    noAnswer: 'مفيش رد',
    networkLost: 'انقطع الاتصال',
    connectFailed: 'مش قادر أوصل للجهاز',
    qualityGood: 'الاتصال كويس',
    qualityFair: 'الاتصال متوسط',
    qualityPoor: 'الاتصال ضعيف',
    moveCloser: 'قرّب من الراوتر',
    secureNote: 'دي شاشة تحذير عادية لأن الشهادة من التليفون نفسه. دوس متقدم وبعدين متابعة، وهتحتاج تعملها مرة واحدة بس على الجهاز ده.',
    noMedia: 'المتصفح مش بيدّيك المايك على العنوان ده. لازم تفتح العنوان اللي بيبدأ بـ https من التطبيق.',
    micDenied: 'المتصفح رفض المايك. افتح إعدادات الموقع في المتصفح واسمح بالمايك.',
    tapToHear: 'دوس علشان تسمع',
    sessionBusy: 'في حد تاني فاتح الصفحة. اقفلها وحاول تاني.',
    sessionDead: 'الاتصال بالتليفون اتقطع.',
    reconnect: 'جرّب تاني',
    incognitoNote: 'لو فاتح الصفحة في وضع التخفي، الشهادة هتتسأل كل مرة.',
    privacy: 'أي حد على نفس الواي فاي يعرف العنوان ده يقدر يفتح الصفحة ويتصل.',
    keepOpen: 'سيب الصفحة مفتوحة طول المكالمة.',
    genericErr: 'حصلت مشكلة، جرّب تاني.',
    callBusyErr: 'في مكالمة شغالة.',
    selfLabel: 'التليفون المضيف',
    offlineLabel: 'مش متصل',
    busyLabel: 'مشغول',
    onlineLabel: 'متاح',
    dismiss: 'فهمت',
    backToPeers: 'رجوع للأجهزة',
};
const state = {
    screen: 'name',
    displayName: '',
    token: null,
    sessionId: null,
    self: null,
    peers: [],
    lastSeq: 0,
    callId: null,
    activePeer: null,
    phase: 'idle',
    statusText: '',
    muted: false,
    durationSec: 0,
    quality: 'GOOD',
    poorSinceMs: null,
    tapToHear: false,
    errorText: null,
    showSecureNote: true,
    noMedia: !window.isSecureContext || !navigator.mediaDevices,
    pollFailures: 0,
    submitting: false,
};
let pc = null;
let localStream = null;
let pendingCandidates = [];
let pollAbort = null;
let durationTimer = null;
let statsTimer = null;
let endedResetTimer = null;
let prevPacketsLost = 0;
let prevPacketsReceived = 0;
let destroyed = false;
const root = document.getElementById('app');
const remoteAudio = document.getElementById('remote');
try {
    if (sessionStorage.getItem('intercom_secure_hint_seen') === '1') {
        state.showSecureNote = false;
    }
}
catch {
    state.showSecureNote = true;
}
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    if (text !== undefined)
        node.textContent = text;
    return node;
}
function formatDuration(totalSec) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
function mapEndReason(reason) {
    switch (reason) {
        case 'DECLINED': return S.declined;
        case 'BUSY': return S.busy;
        case 'NO_ANSWER': return S.noAnswer;
        case 'CONNECT_FAILED': return S.connectFailed;
        case 'NETWORK_LOST': return S.networkLost;
        case 'ERROR': return S.genericErr;
        case 'HANGUP_LOCAL':
        case 'HANGUP_REMOTE':
        default: return S.ended;
    }
}
function mapErrorCode(code) {
    switch (code) {
        case 'busy': return S.callBusyErr;
        case 'session': return S.sessionDead;
        case 'badpeer': return S.connectFailed;
        case 'nocall': return S.ended;
        default: return S.genericErr;
    }
}
async function apiPost(path, body, includeToken = true) {
    const headers = { 'Content-Type': 'application/json' };
    if (includeToken && state.token) {
        headers['X-Session'] = state.token;
    }
    return fetch(path, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        cache: 'no-store',
    });
}
function stopTimers() {
    if (durationTimer !== null) {
        window.clearInterval(durationTimer);
        durationTimer = null;
    }
    if (statsTimer !== null) {
        window.clearInterval(statsTimer);
        statsTimer = null;
    }
    if (endedResetTimer !== null) {
        window.clearTimeout(endedResetTimer);
        endedResetTimer = null;
    }
}
function teardownMedia() {
    stopTimers();
    if (pc) {
        pc.getSenders().forEach((sender) => {
            if (sender.track)
                sender.track.stop();
        });
        pc.getReceivers().forEach((receiver) => {
            if (receiver.track)
                receiver.track.stop();
        });
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.close();
        pc = null;
    }
    if (localStream) {
        localStream.getTracks().forEach((t) => t.stop());
        localStream = null;
    }
    remoteAudio.srcObject = null;
    pendingCandidates = [];
    state.tapToHear = false;
    state.muted = false;
    state.poorSinceMs = null;
    prevPacketsLost = 0;
    prevPacketsReceived = 0;
}
function startActiveTimers() {
    if (durationTimer === null) {
        state.durationSec = 0;
        durationTimer = window.setInterval(() => {
            state.durationSec += 1;
            render();
        }, 1000);
    }
    if (statsTimer === null) {
        statsTimer = window.setInterval(() => {
            void sampleQualityStats();
        }, 2000);
    }
}
async function sampleQualityStats() {
    if (!pc || state.phase !== 'active')
        return;
    try {
        const stats = await pc.getStats();
        let packetsLost = 0;
        let packetsReceived = 0;
        let rttMs = 0;
        stats.forEach((report) => {
            if (report.type === 'inbound-rtp' && report.kind === 'audio') {
                packetsLost = Number(report.packetsLost ?? 0);
                packetsReceived = Number(report.packetsReceived ?? 0);
            }
            else if (report.type === 'candidate-pair' && report.nominated && report.currentRoundTripTime !== undefined) {
                rttMs = Number(report.currentRoundTripTime) * 1000;
            }
        });
        const dLost = Math.max(0, packetsLost - prevPacketsLost);
        const dRecv = Math.max(0, packetsReceived - prevPacketsReceived);
        prevPacketsLost = packetsLost;
        prevPacketsReceived = packetsReceived;
        const total = dLost + dRecv;
        const lossPct = total > 0 ? (dLost / total) * 100 : 0;
        let level = 'GOOD';
        if (lossPct < 1 && rttMs < 80) {
            level = 'GOOD';
        }
        else if (lossPct < 5 || rttMs < 200) {
            level = 'FAIR';
        }
        else {
            level = 'POOR';
        }
        state.quality = level;
        if (level === 'POOR') {
            if (state.poorSinceMs === null)
                state.poorSinceMs = Date.now();
        }
        else {
            state.poorSinceMs = null;
        }
        render();
    }
    catch {
    }
}
function finishCall(message) {
    teardownMedia();
    state.phase = 'ended';
    state.statusText = message;
    state.callId = null;
    render();
    endedResetTimer = window.setTimeout(() => {
        if (state.screen === 'call' && state.phase === 'ended') {
            state.screen = 'peers';
            state.activePeer = null;
            state.phase = 'idle';
            state.statusText = '';
            render();
        }
    }, 2400);
}
async function handleEvents(events) {
    for (const ev of events) {
        if (ev.seq > state.lastSeq)
            state.lastSeq = ev.seq;
        if (ev.type === 'peers' && Array.isArray(ev.peers)) {
            state.peers = ev.peers;
            render();
            continue;
        }
        if (ev.type === 'ringing' && ev.callId === state.callId) {
            state.phase = 'ringing';
            state.statusText = S.calling;
            render();
            continue;
        }
        if (ev.type === 'accepted' && ev.callId === state.callId) {
            state.phase = 'connecting';
            state.statusText = S.inCall;
            render();
            continue;
        }
        if (ev.type === 'declined' && ev.callId === state.callId) {
            finishCall(mapEndReason(ev.reason));
            continue;
        }
        if (ev.type === 'answer' && ev.callId === state.callId && ev.sdp && pc) {
            try {
                await pc.setRemoteDescription({ type: 'answer', sdp: ev.sdp });
                const buffered = pendingCandidates.splice(0, pendingCandidates.length);
                for (const c of buffered) {
                    await pc.addIceCandidate({
                        candidate: c.candidate,
                        sdpMid: c.sdpMid ?? null,
                        sdpMLineIndex: c.sdpMLineIndex ?? null,
                    }).catch(() => undefined);
                }
            }
            catch {
                finishCall(S.connectFailed);
            }
            continue;
        }
        if (ev.type === 'ice' && ev.callId === state.callId && ev.candidate && pc) {
            if (pc.remoteDescription) {
                await pc.addIceCandidate({
                    candidate: ev.candidate.candidate,
                    sdpMid: ev.candidate.sdpMid ?? null,
                    sdpMLineIndex: ev.candidate.sdpMLineIndex ?? null,
                }).catch(() => undefined);
            }
            else {
                pendingCandidates.push(ev.candidate);
            }
            continue;
        }
        if (ev.type === 'connected' && ev.callId === state.callId) {
            state.phase = 'active';
            state.statusText = S.inCall;
            startActiveTimers();
            render();
            continue;
        }
        if (ev.type === 'ended' && ev.callId === state.callId) {
            finishCall(mapEndReason(ev.reason));
            continue;
        }
        if (ev.type === 'error') {
            state.errorText = mapErrorCode(ev.code);
            render();
        }
    }
}
async function startPollLoop() {
    if (pollAbort)
        pollAbort.abort();
    pollAbort = new AbortController();
    const signal = pollAbort.signal;
    while (!destroyed && !signal.aborted && state.token) {
        try {
            const res = await fetch(`/api/events?after=${state.lastSeq}`, {
                method: 'GET',
                headers: { 'X-Session': state.token },
                cache: 'no-store',
                signal,
            });
            if (res.status === 401) {
                teardownMedia();
                state.token = null;
                state.screen = 'disconnected';
                state.errorText = S.sessionDead;
                render();
                return;
            }
            if (res.status === 204) {
                state.pollFailures = 0;
                continue;
            }
            if (!res.ok) {
                throw new Error('poll_failed');
            }
            state.pollFailures = 0;
            const batch = (await res.json());
            await handleEvents(batch);
        }
        catch {
            if (signal.aborted || destroyed)
                return;
            state.pollFailures += 1;
            const delays = [500, 1000, 2000];
            const delay = delays[Math.min(state.pollFailures - 1, delays.length - 1)] ?? 2000;
            if (state.pollFailures >= 3) {
                teardownMedia();
                state.screen = 'disconnected';
                state.errorText = S.sessionDead;
                render();
                return;
            }
            await new Promise((r) => window.setTimeout(r, delay));
        }
    }
}
async function enterSession() {
    const name = state.displayName.trim();
    if (!name || state.submitting)
        return;
    state.submitting = true;
    state.errorText = null;
    render();
    try {
        const res = await apiPost('/api/hello', { name }, false);
        if (res.status === 409) {
            state.screen = 'busy';
            state.submitting = false;
            render();
            return;
        }
        if (!res.ok) {
            state.errorText = S.genericErr;
            state.submitting = false;
            render();
            return;
        }
        const data = (await res.json());
        state.token = data.token;
        state.sessionId = data.sessionId;
        state.self = data.self;
        state.peers = data.peers;
        state.lastSeq = 0;
        state.pollFailures = 0;
        state.screen = 'peers';
        state.submitting = false;
        render();
        void startPollLoop();
    }
    catch {
        state.errorText = S.sessionDead;
        state.submitting = false;
        render();
    }
}
async function startCall(peer) {
    if (!state.token || state.noMedia) {
        state.errorText = S.noMedia;
        render();
        return;
    }
    state.errorText = null;
    remoteAudio.play().catch(() => undefined);
    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
                channelCount: 1,
            },
            video: false,
        });
    }
    catch {
        state.errorText = S.micDenied;
        render();
        return;
    }
    localStream = stream;
    let callId;
    try {
        const res = await apiPost('/api/call', { peerId: peer.id });
        if (res.status === 409) {
            teardownMedia();
            state.errorText = S.callBusyErr;
            render();
            return;
        }
        if (res.status === 401) {
            teardownMedia();
            state.token = null;
            state.screen = 'disconnected';
            state.errorText = S.sessionDead;
            render();
            return;
        }
        if (!res.ok) {
            teardownMedia();
            state.errorText = S.connectFailed;
            render();
            return;
        }
        const payload = (await res.json());
        callId = payload.callId;
    }
    catch {
        teardownMedia();
        state.errorText = S.sessionDead;
        render();
        return;
    }
    state.callId = callId;
    state.activePeer = peer;
    state.phase = 'ringing';
    state.statusText = S.calling;
    state.durationSec = 0;
    state.screen = 'call';
    render();
    const peerConn = new RTCPeerConnection({
        iceServers: [],
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
        iceCandidatePoolSize: 0,
    });
    pc = peerConn;
    for (const track of stream.getAudioTracks()) {
        peerConn.addTrack(track, stream);
    }
    peerConn.addTransceiver('audio', { direction: 'sendrecv' });
    peerConn.ontrack = async (event) => {
        const remoteStream = event.streams[0] ?? new MediaStream([event.track]);
        remoteAudio.srcObject = remoteStream;
        try {
            await remoteAudio.play();
            state.tapToHear = false;
        }
        catch {
            state.tapToHear = true;
        }
        render();
    };
    peerConn.onicecandidate = (event) => {
        if (!event.candidate || !state.callId)
            return;
        void apiPost('/api/signal', {
            callId: state.callId,
            kind: 'ice',
            candidate: event.candidate.toJSON(),
        }).catch(() => undefined);
    };
    peerConn.onconnectionstatechange = () => {
        if (peerConn.connectionState === 'connected' && state.phase !== 'active') {
            state.phase = 'active';
            state.statusText = S.inCall;
            startActiveTimers();
            render();
        }
        else if (peerConn.connectionState === 'failed') {
            finishCall(S.networkLost);
        }
    };
    try {
        const offer = await peerConn.createOffer();
        await peerConn.setLocalDescription(offer);
        const localSdp = peerConn.localDescription?.sdp ?? '';
        await apiPost('/api/signal', {
            callId,
            kind: 'offer',
            sdp: localSdp,
        });
    }
    catch {
        finishCall(S.connectFailed);
    }
}
async function hangup() {
    const cid = state.callId;
    if (cid) {
        try {
            await apiPost('/api/hangup', { callId: cid });
        }
        catch {
        }
    }
    finishCall(S.ended);
}
function toggleMute() {
    state.muted = !state.muted;
    if (localStream) {
        localStream.getAudioTracks().forEach((track) => {
            track.enabled = !state.muted;
        });
    }
    render();
}
function dismissSecureNote() {
    state.showSecureNote = false;
    try {
        sessionStorage.setItem('intercom_secure_hint_seen', '1');
    }
    catch {
    }
    render();
}
function render() {
    while (root.firstChild)
        root.removeChild(root.firstChild);
    const header = el('header', 'header');
    header.appendChild(el('h1', 'brand', S.title));
    if (state.displayName && state.screen !== 'name') {
        header.appendChild(el('span', 'sub', state.displayName));
    }
    root.appendChild(header);
    if (state.noMedia) {
        const warn = el('div', 'notice notice-error', S.noMedia);
        root.appendChild(warn);
    }
    if (state.showSecureNote && state.screen === 'name') {
        const note = el('div', 'notice');
        const row = el('div', 'notice-row');
        row.appendChild(el('span', undefined, S.secureNote));
        const closeBtn = el('button', 'btn btn-ghost', S.dismiss);
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', dismissSecureNote);
        row.appendChild(closeBtn);
        note.appendChild(row);
        root.appendChild(note);
    }
    if (state.errorText) {
        root.appendChild(el('div', 'notice notice-error', state.errorText));
    }
    if (state.screen === 'name') {
        const card = el('form', 'card');
        card.addEventListener('submit', (e) => {
            e.preventDefault();
            void enterSession();
        });
        const label = el('label', 'label', S.nameLabel);
        label.htmlFor = 'display-name';
        const hint = el('p', 'hint', S.nameHint);
        const input = el('input', 'input');
        input.id = 'display-name';
        input.type = 'text';
        input.maxLength = 60;
        input.value = state.displayName;
        input.placeholder = 'لابتوب زياد';
        input.autocomplete = 'off';
        input.addEventListener('input', () => {
            state.displayName = input.value;
        });
        const submit = el('button', 'btn btn-primary btn-full', S.enter);
        submit.type = 'submit';
        submit.disabled = state.submitting;
        card.appendChild(label);
        card.appendChild(hint);
        card.appendChild(input);
        card.appendChild(submit);
        root.appendChild(card);
        const footer = el('div', 'footer-notes');
        footer.appendChild(el('div', undefined, S.privacy));
        footer.appendChild(el('div', undefined, S.incognitoNote));
        root.appendChild(footer);
        return;
    }
    if (state.screen === 'busy') {
        const card = el('div', 'card call-screen');
        card.appendChild(el('p', 'call-state', S.sessionBusy));
        const retry = el('button', 'btn btn-primary', S.reconnect);
        retry.type = 'button';
        retry.addEventListener('click', () => {
            state.screen = 'name';
            state.errorText = null;
            render();
        });
        card.appendChild(retry);
        root.appendChild(card);
        return;
    }
    if (state.screen === 'disconnected') {
        const card = el('div', 'card call-screen');
        card.appendChild(el('p', 'call-state', S.sessionDead));
        const retry = el('button', 'btn btn-primary', S.reconnect);
        retry.type = 'button';
        retry.addEventListener('click', () => {
            state.errorText = null;
            state.screen = 'name';
            render();
        });
        card.appendChild(retry);
        root.appendChild(card);
        return;
    }
    if (state.screen === 'peers') {
        const card = el('section', 'card');
        card.appendChild(el('h2', 'section-title', S.peersTitle));
        if (state.peers.length === 0) {
            card.appendChild(el('p', 'hint', S.peersEmpty));
        }
        else {
            const list = el('ul', 'peer-list');
            for (const peer of state.peers) {
                const item = el('li', 'peer-item');
                const meta = el('div', 'peer-meta');
                meta.appendChild(el('div', 'peer-name', peer.name));
                const parts = [];
                if (peer.isSelf)
                    parts.push(S.selfLabel);
                parts.push(!peer.online ? S.offlineLabel : peer.busy ? S.busyLabel : S.onlineLabel);
                meta.appendChild(el('div', 'peer-sub', parts.join(' · ')));
                const callBtn = el('button', 'btn btn-primary', S.call);
                callBtn.type = 'button';
                callBtn.disabled = !peer.online || Boolean(peer.busy) || state.noMedia;
                callBtn.addEventListener('click', () => {
                    void startCall(peer);
                });
                item.appendChild(meta);
                item.appendChild(callBtn);
                list.appendChild(item);
            }
            card.appendChild(list);
        }
        root.appendChild(card);
        const footer = el('div', 'footer-notes');
        footer.appendChild(el('div', undefined, S.keepOpen));
        footer.appendChild(el('div', undefined, S.privacy));
        root.appendChild(footer);
        return;
    }
    if (state.screen === 'call') {
        const card = el('section', 'card call-screen');
        card.appendChild(el('h2', 'call-name', state.activePeer?.name ?? ''));
        card.appendChild(el('p', 'call-state', state.statusText));
        if (state.phase === 'active') {
            card.appendChild(el('div', 'call-timer', formatDuration(state.durationSec)));
            const qLine = el('div', 'quality-line');
            const dot = el('span', `quality-dot ${state.quality === 'GOOD' ? 'q-good' : state.quality === 'FAIR' ? 'q-fair' : 'q-poor'}`);
            const qLabel = state.quality === 'GOOD'
                ? S.qualityGood
                : state.quality === 'FAIR'
                    ? S.qualityFair
                    : S.qualityPoor;
            qLine.appendChild(dot);
            qLine.appendChild(el('span', undefined, qLabel));
            card.appendChild(qLine);
            if (state.poorSinceMs !== null && Date.now() - state.poorSinceMs >= 10_000) {
                card.appendChild(el('div', 'notice', S.moveCloser));
            }
        }
        if (state.tapToHear) {
            const hearBtn = el('button', 'btn btn-ghost btn-full', S.tapToHear);
            hearBtn.type = 'button';
            hearBtn.style.marginBottom = '16px';
            hearBtn.addEventListener('click', () => {
                remoteAudio.play().then(() => {
                    state.tapToHear = false;
                    render();
                }).catch(() => undefined);
            });
            card.appendChild(hearBtn);
        }
        const actions = el('div', 'call-actions');
        if (state.phase === 'ended') {
            const backBtn = el('button', 'btn btn-primary', S.backToPeers);
            backBtn.type = 'button';
            backBtn.addEventListener('click', () => {
                stopTimers();
                state.screen = 'peers';
                state.activePeer = null;
                state.phase = 'idle';
                state.statusText = '';
                render();
            });
            actions.appendChild(backBtn);
        }
        else {
            const muteBtn = el('button', 'btn btn-ghost', state.muted ? S.unmute : S.mute);
            muteBtn.type = 'button';
            muteBtn.addEventListener('click', toggleMute);
            const endBtn = el('button', 'btn btn-danger', S.hangup);
            endBtn.type = 'button';
            endBtn.addEventListener('click', () => {
                void hangup();
            });
            actions.appendChild(muteBtn);
            actions.appendChild(endBtn);
        }
        card.appendChild(actions);
        root.appendChild(card);
        const footer = el('div', 'footer-notes');
        footer.appendChild(el('div', undefined, S.keepOpen));
        root.appendChild(footer);
    }
}
window.addEventListener('pagehide', () => {
    destroyed = true;
    if (pollAbort)
        pollAbort.abort();
    if (state.callId && state.token) {
        const body = JSON.stringify({ callId: state.callId });
        try {
            void fetch('/api/hangup', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Session': state.token,
                },
                body,
                keepalive: true,
            });
        }
        catch {
        }
    }
    teardownMedia();
});
render();
