# LAN Intercom: Web Client Build Specification

**Version 1.0 · 22 December 2026 · companion to `LAN-Intercom-Build-Spec.md` · audio-first v1**

---

## 0. Start here

You are holding the second half of one product. The first half is the Android app (`LAN-Intercom-Build-Spec.md`): phones on the same Wi-Fi calling each other with no server and no internet. This document adds a **web client**: a page served by the phone itself, opened in a laptop browser, that can place a call to any device the phone can see.

Hand this file, and the Android file, to the coding AI together, and say:

> Build the Android app first, exactly as its spec says. Then add the web client exactly as this one says. Where the two documents name the same constant, message or codec, they must match; section 2.4 lists them.

**بالعربي:** ده الملف التاني. الأول هو ملف تطبيق الأندرويد، وده بيضيف نسخة تفتح من المتصفح على اللابتوب. لازم الاتنين يتعملوا مع بعض، وكل حاجة مكتوبة في القسم 2.4 لازم تبقى زي ما هي في الملف الأول بالظبط.

---

## 0.1 Notes for the coding agent

1. **Do not start this until the Android app builds and calls work phone to phone.** The web client reuses the phone's call engine, its peer list and its protocol. Building it against a half-finished engine produces two broken halves.
2. **The browser is a second client of the phone, not a second server.** The page is served by the phone. Everything the page knows, it learned from the phone. The phone stays the only thing on the network that discovers and signals.
3. **Read section 1 before writing a line of code.** It is the reason this design looks the way it does, and getting it wrong produces a page that silently has no microphone.
4. **Use the versions in section 4.** No framework, no bundler, no npm runtime dependencies.
5. **Everything user-visible is Arabic**, in the same voice as the Android app. Strings are in Appendix A, written out.
6. **No internet, ever.** No CDN, no external font, no analytics, no telemetry, no `fetch` to anything but the phone that served the page. The page must work with the router's WAN cable unplugged.

---

## 1. The secure-context problem, and the route through it

### 1.1 The rule that shapes everything

`navigator.mediaDevices.getUserMedia()` exists only in a **secure context**. Per the Secure Contexts specification and MDN: a document is a secure context when its resources are delivered over HTTPS, or from a loopback address (`127.0.0.1`, `::1`, `localhost`). A page at `http://192.168.1.5:8080` is neither, so:

- `navigator.mediaDevices` is **`undefined`**. Not an error you can catch, not a permission prompt. The API is simply absent.
- There is no flag a user can click, no permission dialog, no "advanced" bypass that turns a plain-HTTP LAN origin into a secure one.
- `RTCPeerConnection` itself still works on plain HTTP. That makes the failure worse, not better: signalling succeeds, the offer is created, and then there is no microphone to put in it.

So the question is not "can we avoid HTTPS". It is "which HTTPS, trusted how".

### 1.2 The options, honestly

| Route | Does it work? | Why |
| --- | --- | --- |
| **A. Plain HTTP from the phone** (`http://192.168.1.5:8080`) | No | Not a secure context. No microphone, silently. |
| **B. A PWA hosted on his own site over HTTPS, calling the phone's LAN endpoint** | No | Three separate walls. (1) The page would `fetch` an `https://192.168.x.x` endpoint whose certificate the browser does not trust; a subresource fetch cannot be clicked through, so it fails with `ERR_CERT_AUTHORITY_INVALID` before any data moves. (2) Chrome gates public-to-local requests behind the Local Network Access permission (prompt launching in Chrome 142, extended to WebSockets in 147), so the user gets a second prompt for a request that is already doomed. (3) The page is useless offline, which contradicts the whole product. |
| **C. A public relay / TURN server** | Works, and is forbidden | It is the one thing the product promises never to do. A relay also needs the internet, an account and someone else's bandwidth. |
| **D. HTTPS served by the phone with a self-signed certificate, accepted once** | **Yes. This is the choice.** | The origin is `https://`, so it is a secure context by scheme. The user clicks through one interstitial, once per browser profile. No domain, no CA, no internet. |
| **E. Same as D, but with a small local CA the laptop trusts once** | Yes, and better | Zero warnings, ever, and no "Not secure" badge. Costs a one-time setup step on each laptop (import a CA file). Documented in 9.6 as the upgrade path, not the default. |
| **F. Chrome's `--unsafely-treat-insecure-origin-as-secure` flag on plain HTTP** | Works, not shippable | Requires editing the browser's launch flags. Fine for a developer, unacceptable for a family. |
| **G. A real certificate for a real domain whose DNS points at the LAN IP** | No, in practice | A public CA will not issue for a private IP. A domain with a private A record needs DNS resolution, which needs the internet or a router configured to answer for it, and the certificate has to be renewed and re-shipped every 90 days. Breaks the offline promise. |

### 1.3 The decision

**The Android app runs a small HTTPS server on the LAN, with a certificate it generates for itself, and serves the web client from it.** The laptop opens `https://<phone-ip>:8443/` once, accepts the certificate warning, and from then on that origin is trusted by that browser profile: no further warnings, and `isSecureContext` is `true`.

Three properties make this the right answer and not merely the least bad one:

1. **It is the only route that needs no internet, no domain, no CA and no relay.** The certificate is generated on the phone, for the phone's own address, and never leaves the house.
2. **One warning, not one per page.** A browser stores the exception per origin (scheme, host, port) in the profile. The page, its script, its stylesheet and every `fetch` to `/api/*` share that origin, so they all inherit the exception. Section 9.4 is about keeping it to exactly one.
3. **It degrades honestly.** If the user will not accept the certificate, the page can still show the peer list and explain the problem in Arabic; it just cannot capture a microphone, and it says so instead of failing silently.

**What is verified and what is not.** The secure-context rule, the mixed-content and Local Network Access behaviour, and the certificate requirements below come from the specifications and the browser documentation cited in Appendix B. The one thing that must be verified on the actual laptops, before anything else is built, is the two-minute test in 1.4.

### 1.4 The first thing to build: the two-minute proof

Before the app has a call engine or a page, prove the route:

1. On the laptop, in a terminal, generate a leaf certificate for the laptop's own IP (this is only a test, not the product):

   ```
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 \
     -keyout t.pem -out c.pem -subj "/CN=test" \
     -addext "subjectAltName=IP:192.168.1.10" \
     -addext "basicConstraints=critical,CA:FALSE" \
     -addext "keyUsage=critical,digitalSignature" \
     -addext "extendedKeyUsage=serverAuth"
   ```

2. Serve a three-line page over it (the standard library's `http.server` does not do HTTPS; use `openssl s_server` or a five-line Python script with `ssl.SSLContext`).
3. The page contains one line: `document.body.textContent = String(window.isSecureContext) + " " + (navigator.mediaDevices ? "media ok" : "no media");`
4. Open `https://<laptop-ip>:<port>/` in each browser you intend to support, click through the warning, and confirm it prints `true media ok`.
5. Then press a button that calls `getUserMedia({audio:true})` and confirm the microphone indicator lights.

If a browser fails that test, that browser is out of scope for v1 and must be named as unsupported in the app's own settings text. Do not discover this at the end.

---

## 2. What the web client is

### 2.1 Scope

The web client is one page, served by one phone, that lets a laptop on the same Wi-Fi:

1. Open the phone's address and see the devices that phone can see, live.
2. Type a display name for itself ("لابتوب زياد").
3. Place an audio call to any of those devices, including the phone that served the page.
4. Talk, with the same quality rules as the native app: Opus, echo cancellation, noise suppression, automatic gain, jitter buffer.
5. Mute, see the call duration and a connection-quality indicator, and hang up.

Everything else is out of scope for v1 (section 14).

### 2.2 How a call actually flows, in one paragraph

The laptop loads the page from phone A over HTTPS. The page asks A for the peer list. The user picks phone B. A signals the call to B over the existing LAN protocol (the same TCP protocol the Android app already speaks), while the page and A exchange the SDP and ICE over the HTTPS link. **The media never passes through A**: the browser and B connect to each other directly, host candidate to host candidate, on the same subnet. A is a signalling bridge, nothing more. If the user picks A itself, it is an ordinary call: A rings, someone answers on the phone, and the browser talks to A.

### 2.3 Non-goals, stated once

No video (v2, same as Android). No incoming calls to the browser. No group calls. No accounts. No relay, ever. No discovery from the browser. No service worker, no offline cache, no install prompt, no push. No file transfer. No text chat.

### 2.4 Where this document must agree with the Android spec

The coding AI must treat this table as a hard interface. If one side changes, the other changes in the same commit.

| Thing | Value, and where it lives in the Android spec |
| --- | --- |
| Protocol version | `PROTO_VERSION = 1` (Android §7.5) |
| Message types and field names | `hello, invite, ringing, accept, reject, offer, answer, ice, bye, ping, pong`, with the exact JSON shapes of Android §9.3. The web link reuses them verbatim; it does not invent a second vocabulary. |
| Call identifier | `callId`, a UUID string generated by the phone for every call, in both directions (Android §12.1). The browser never invents one. |
| Audio codec | Opus, negotiated by WebRTC. No codec is forced on either side. |
| ICE | Host candidates only. `iceServers` empty on both sides. No STUN, no TURN (Android §11.3). |
| SDP dialect | Unified Plan, `bundlePolicy: max-bundle`, `rtcpMuxPolicy: require` (Android §11.3). |
| Signalling TCP port | 47821, unchanged, still used phone-to-phone. The web link uses HTTPS on 8443 and never touches 47821. |
| Discovery beacon port | 47822, unchanged. The web client does not use it. |
| Identity | `deviceId` is a UUID generated on the phone (Android §10). A web session has its own `sessionId`, prefixed `web:` when it is passed to another phone, so no phone ever confuses a laptop with a device. |
| Call states | The same six: `Idle, Outgoing, Incoming, Connecting, Active, Ended` (Android §7.7). The web client adds no states; it observes a subset. |
| End reasons | The same `EndReason` values (Android §7.7): `HANGUP_LOCAL, HANGUP_REMOTE, DECLINED, BUSY, NO_ANSWER, CONNECT_FAILED, NETWORK_LOST, ERROR`. |
| UI language | Arabic, RTL, same voice. Reuse the Android strings where the meaning is identical (Appendix A marks the shared ones). |
| Audio-first | v1 is audio only on both sides. A video m-line from a future version must be ignored, not rejected. |

---

## 3. Discovery: how the laptop finds the phone

**A browser cannot do mDNS, and cannot scan the network.** `RTCPeerConnection` is not a discovery API, `fetch` to a guessed address is blocked by the Local Network Access permission on modern Chrome, and JavaScript has no access to the ARP table or to multicast. So the laptop must be *told* the address. That is not a limitation to work around; it is the shape of the feature.

### 3.1 The decision

**The phone displays its address. That is the discovery mechanism.** In the app:

- The home screen shows a row: `من المتصفح` with the address `https://192.168.1.5:8443` in a monospace, selectable, copyable line, plus a QR button.
- The settings screen has the same row and a toggle `الاتصال من المتصفح` (default on).
- The QR dialog shows the same URL as a QR code, large, with the address underneath in text.

The user types four numbers into the laptop's address bar, or copies the line if the app can share it. That is the whole flow.

### 3.2 Why not a short code

A short code only helps if there is something to send it to. There is no rendezvous server, no DNS record, no cloud directory: the code would have to be typed *somewhere*, and that somewhere needs an address anyway. A six-digit code in front of an unknown IP adds a step and removes nothing.

### 3.3 Why the QR is secondary, not primary

A QR code is a second rendering of the same URL. It is genuinely useful when the second screen is a tablet or a phone with a camera pointed at the first phone's screen. It is not useful for the main case, a laptop, which usually has no camera pointed at the phone and cannot scan its own screen. So: the address is primary, the QR is a convenience for camera-equipped clients, and both carry the identical string. Do not build a QR-only flow.

### 3.4 What the phone must guarantee for this to work

- The address shown is the phone's current Wi-Fi IPv4 address on the LAN interface, not a cellular address and not `127.0.0.1`. Recompute it whenever the network changes, and update the row live.
- The address is only shown when the server is actually listening. If the toggle is off, the row reads `مقفول` and explains how to turn it on.
- The IP is stable across reboots if the router gives it a DHCP reservation. The settings text says so in one line, because a changing IP means a new certificate warning (9.4).

---
## 4. Toolchain: the least that works

### 4.1 The decision

**Plain TypeScript, one file, no framework, no bundler, no runtime dependencies.** The page has one screen, one peer connection and about twenty API calls. React, Vue, Svelte or a bundler would each add a build chain, a runtime and a second vocabulary for the same three hundred lines of DOM work, and every one of them would have to be pinned and verified for a page that never leaves the house.

| Piece | Version | Role |
| --- | --- | --- |
| Node.js | 26.15.1 LTS | Build machine only. Nothing from Node ships. |
| TypeScript | 7.1.2 | The only dev dependency. Compiles `app.ts` to `app.js`. |
| Browser APIs | none pinned | `getUserMedia`, `RTCPeerConnection`, `fetch`. Standard, no polyfills, no libraries. |

Verified 22 December 2026: TypeScript 7.1.2 (released 17 Dec 2026, the current stable), Node 26.15.1 LTS (released 17 Dec 2026). If TypeScript 7.1.2 fails to install on the build machine, 7.0.2 is the fallback; do not go below 7.0, and do not switch to Babel or esbuild.

### 4.2 Why not a framework, why not a bundler

- The page is: a name field, a list, three buttons, a timer and a status line. Compose-level state management is unnecessary; a single mutable `state` object and a `render()` function are enough.
- Native ES2022 runs in every browser that supports the rest of the requirements. There is nothing to transpile down to.
- A bundler adds a dependency tree that has to be installed, audited and rebuilt, and its output has to be copied into Android assets. `tsc` output can be copied as-is.
- A framework also invites a router, a state library and a CSS solution. Every one of those is another thing that can fetch something from the internet by accident.

### 4.3 Project layout

The web client lives inside the Android repository, so the two halves cannot drift apart.

```
web/
├─ package.json
├─ tsconfig.json
├─ src/
│  ├─ app.ts            the whole client
│  └─ app.css
├─ static/
│  └─ index.html
└─ dist/                build output, copied into the app
   ├─ app.js
   ├─ app.css
   └─ index.html

app/src/main/assets/web/   ← copy of web/dist, committed
```

`web/dist` and `app/src/main/assets/web` must be identical. Add a Gradle task `copyWebAssets` that runs `npm run build` and copies, wired into `preBuild`, or a one-line shell script if the build machine has no Node: the assets are small and static, so committing them is acceptable as long as the two copies match.

### 4.4 `web/package.json`

```json
{
  "name": "intercom-web",
  "private": true,
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "build": "tsc && cp src/app.css dist/app.css && cp static/index.html dist/index.html"
  },
  "devDependencies": {
    "typescript": "7.1.2"
  }
}
```

No `dependencies`. If a `dependencies` block ever appears, the design has gone wrong.

### 4.5 `web/tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "none",
    "lib": ["DOM", "DOM.Iterable", "ES2022"],
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "exactOptionalPropertyTypes": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,
    "sourceMap": false,
    "removeComments": true
  },
  "include": ["src/app.ts"]
}
```

One input file, `module: "none"`, so the output is one classic script. That is deliberate: no module resolution, no import maps, no MIME-type pitfalls with ES modules, and one `<script defer src="/app.js">` tag.

### 4.6 `web/static/index.html`

```html
<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <title>إنتركم</title>
  <link rel="stylesheet" href="/app.css">
  <script defer src="/app.js"></script>
</head>
<body>
  <main id="app" aria-live="polite"></main>
  <audio id="remote" autoplay playsinline></audio>
</body>
</html>
```

The `<audio>` element is in the markup, not created in script, so it exists before the first user gesture and can be started inside the click handler (section 8.6).

### 4.7 Build and verification

```
cd web
npm install
npm run build
ls -l dist            # app.js, app.css, index.html
```

Then confirm the three files are byte-identical to `app/src/main/assets/web/`. The Android build embeds them; nothing else about the Android build changes.

---

## 5. Architecture

### 5.1 The shape

```
   ┌──────────────────────────── Laptop browser ────────────────────────────┐
   │  page (https://192.168.1.5:8443)                                       │
   │   ├─ state + render                                                    │
   │   ├─ api: fetch /api/* + long-poll /api/events                         │
   │   └─ RTCPeerConnection  ──────── SRTP/SCTP, host candidates ────────┐   │
   └───────────────────────────────┬─────────────────────────────────────┼───┘
                                   │ HTTPS (TLS 1.2+)                    │
   ┌───────────────────────────────▼──────────── Phone A ────────────────┼───┐
   │ IntercomService                                                      │   │
   │  ├─ WebServer (SSLServerSocket :8443, static + /api)                 │   │
   │  ├─ WebSession (token, event queue, long-poll waiters)               │   │
   │  ├─ WebGateway ── maps browser calls onto CallEngine ──┐             │   │
   │  ├─ CallEngine (existing) ─────────────────────────────┘             │   │
   │  ├─ SignalingServer/Client (TCP :47821, existing)                    │   │
   │  └─ WebRtcEngine (existing)                                          │   │
   └───────────────────────────────┬──────────────────────────────────────┼───┘
                                   │ TCP :47821 (existing protocol)        │
   ┌───────────────────────────────▼──────────── Phone B ────────────────▼───┐
   │  CallEngine ── WebRtcEngine  ◄────────── media, direct, no relay ────────┘
   └───────────────────────────────────────────────────────────────────────────┘
```

### 5.2 The three cases the gateway must handle

| Case | Who talks to whom | Who runs WebRTC |
| --- | --- | --- |
| **Direct**, the laptop calls the phone that served the page (A) | Browser ⇄ A over HTTPS | Browser and A |
| **Bridged**, the laptop calls another phone (B) | Browser ⇄ A over HTTPS; A ⇄ B over TCP 47821 | Browser and B. A is not in the media path and never sees an RTP packet. |
| **Incoming to a web session** | Not in v1. Rejected with `busy` and an Arabic explanation on the page. | none |

### 5.3 Components on the Android side

| Component | Responsibility | Must not |
| --- | --- | --- |
| `WebServer` | TLS listener on 8443, HTTP/1.1 parsing, static files, `/api/*` routing, keep-alive, request limits | Contain call logic |
| `WebSession` | One browser session: token, display name, event queue, long-poll waiters, idle timeout | Touch WebRTC |
| `WebGateway` | Translates `/api/call`, `/api/signal`, `/api/hangup` into `CallEngine` operations; bridges SDP/ICE to the remote phone | Interpret SDP |
| `CertStore` | Generate, store, rotate the self-signed certificate (section 9) | Serve traffic |
| `CallEngine` (extended) | Gains `origin = WEB_DIRECT` or `WEB_BRIDGED`, a `SignalLink` abstraction, and a relay mode | Know what HTTP is |
| `WebRtcEngine` (existing) | Unchanged except: an answer path for a browser offer, and candidate rewriting (8.4) | none |

### 5.4 The `SignalLink` refactor

Today `CallEngine` talks to `SignalingClient` (TCP). It must talk to an interface instead, so the same engine can drive a TCP peer, a browser, or both at once during a bridged call.

```kotlin
interface SignalLink {
    val kind: LinkKind                 // TCP_PEER | WEB_CLIENT
    fun send(message: Envelope)
    fun close()
}

class TcpSignalLink(private val conn: Connection) : SignalLink { /* existing socket code */ }
class WebSignalLink(private val session: WebSession, private val callId: String) : SignalLink {
    override fun send(message: Envelope) = session.push(message.toEvent())
    override fun close() = session.push(Event.CallClosed(callId))
}
```

`CallEngine` keeps one `SignalLink` for a normal call, and for a bridged call it holds two: the `WebSignalLink` to the browser and the `TcpSignalLink` to B, with a `RelayMode` that forwards `offer`, `answer`, `ice`, `bye` between them and translates `ringing`/`accept`/`reject` into browser events. It never forwards raw `invite` to the browser; the browser already knows which call it started.

### 5.5 Sequence: direct call (laptop to the hosting phone)

```
browser                                  phone A
  |  GET /                                  |
  |  ◄──────── index.html, app.js, app.css   |
  |  POST /api/hello {name:"لابتوب زياد"}     |
  |  ◄──── {token, sessionId, peers[]}       |
  |  POST /api/call {peerId:"<A's own id>"}  |
  |                                          |  CallEngine: Incoming (origin WEB_DIRECT)
  |                                          |  rings on the phone, notification posted
  |  ◄──── {callId}                          |
  |  getUserMedia({audio})                   |
  |  addTransceiver('audio', sendrecv)       |
  |  createOffer → setLocalDescription       |
  |  POST /api/signal {callId, kind:"offer"} |
  |                                          |  waits for the human to answer
  |  ◄──── event {type:"accepted"}           |  (on answer: mic FGS type added)
  |                                          |  setRemoteDescription(offer), addTrack,
  |                                          |  createAnswer, setLocalDescription
  |  ◄──── event {type:"answer", sdp}        |
  |  setRemoteDescription(answer)            |
  |  POST /api/signal {callId, kind:"ice"} ⇄ |  addIceCandidate / onIceCandidate
  |  ◄──── event {type:"connected"}          |
```

Note the order: the browser creates the offer **before** the phone has answered. That is fine and it is deliberate. The offer sits in the phone's queue until the call is accepted, so the media path is ready the instant someone picks up, instead of adding a round trip after the answer.

### 5.6 Sequence: bridged call (laptop to another phone)

```
browser                 phone A                         phone B
  | POST /api/call {B}     |                               |
  | ◄── {callId}           | TCP :47821 → hello,           |
  |                        | invite{callId, via:"web",     |
  |                        |        callerName, callerId}  |
  | ◄── {ringing}          | ◄──────────── ringing         |
  | offer ────────────────►| offer (rewritten candidates) ►|
  |                        | ◄──────────── answer          |
  | ◄── {answer}           |                               |
  | ice ──────────────────►| ice (rewritten) ─────────────►|
  | ◄── {ice}              | ◄──────────── ice             |
  | ◄── {connected}        | ◄──────────── connected       |
  | ══════════════ SRTP directly browser ⇄ phone B ══════ |
```

Phone A's `CallEngine` is in `RelayMode` for the duration. Its own `WebRtcEngine` is not involved, so no microphone permission is touched on A and no mic foreground-service type is added on A. Phone B sees an ordinary incoming call whose caller name is the laptop's, with `callerId = "web:<sessionId>"`, and answers it exactly like any other call.

### 5.7 Limits

- **One web session at a time.** A second browser gets `409` and a page that says `في حد تاني فاتح الصفحة` with a retry button. Rationale: two laptops calling at once would need a second relay path, and the house does not need it.
- **One call at a time across the whole phone**, browser calls included. `CallEngine` already enforces this; the web gateway must not bypass it.
- **Session idle timeout: 10 minutes** with no request. Close the session, drop the event queue, log it.
- **Max 8 concurrent HTTP connections**; beyond that, `503` and close. Browsers open up to 6 per origin, so 8 is enough for a page plus its long-poll.
- **Max request body: 64 KB** (an SDP with candidates is a few KB).

---

## 6. The HTTP surface

Everything is same-origin. There is no CORS header anywhere, and no endpoint accepts a request from a non-private address.

### 6.1 Endpoints

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/` | none | `index.html` |
| GET | `/app.js`, `/app.css` | none | the built assets, `Cache-Control: no-store` |
| POST | `/api/hello` | `{"name":"لابتوب زياد"}` | `{"token":"…","sessionId":"…","self":{"id":"…","name":"…"},"peers":[{"id":"…","name":"…","online":true}]}` |
| POST | `/api/call` | `{"peerId":"…"}` | `{"callId":"…"}` or `409 {"error":"busy"}` |
| POST | `/api/answer` | `{"callId":"…"}` | `204` (only for a call ringing **on the phone** that the browser is answering; unused in v1, reserved) |
| POST | `/api/decline` | `{"callId":"…"}` | `204` |
| POST | `/api/hangup` | `{"callId":"…"}` | `204` |
| POST | `/api/signal` | `{"callId":"…","kind":"offer","sdp":"…"}` or `{"callId":"…","kind":"ice","candidate":{…}}` | `204` |
| GET | `/api/peers` | none | the current peer list, same shape as in `/api/hello` |
| GET | `/api/events?after=<seq>` | none | `200` with `[{seq,type,…}]`, or `204` after a 25 s wait with nothing |

Rules:

- Every `/api/*` call except `/api/hello` requires the header `X-Session: <token>`. A missing or stale token is `401 {"error":"session"}`.
- All bodies are JSON, `Content-Type: application/json`. Responses are JSON with the correct `Content-Length`. `204` responses have no body and no `Content-Length`.
- Errors are `{"error":"<machine code>"}` with the machine codes `session`, `busy`, `nocall`, `badpeer`, `badrequest`, `unsupported`. The page maps each to an Arabic line; it never shows the code to the user.
- No cookies, no `Authorization` header, no query-string tokens except `after`.

### 6.2 Events

The event queue is per session, monotonically numbered, bounded at 200 entries (oldest dropped). Event types:

| `type` | Fields | Meaning |
| --- | --- | --- |
| `peers` | `peers[]` | the peer list changed |
| `ringing` | `callId` | the remote phone is ringing |
| `accepted` | `callId` | the human on the phone answered; send the offer now |
| `declined` | `callId`, `reason` | refused (`declined` or `busy`) |
| `answer` | `callId`, `sdp` | the phone's SDP answer (direct or relayed) |
| `ice` | `callId`, `candidate` | a candidate from the phone or the remote phone |
| `connected` | `callId` | ICE connected on the phone side |
| `ended` | `callId`, `reason` | the call is over; `reason` is one of the `EndReason` names |
| `error` | `code` | a recoverable problem with an Arabic explanation |

The browser keeps `lastSeq` and re-polls immediately after each response. On `204`, it polls again. On a network error, it backs off 500 ms, 1 s, 2 s, then shows the disconnected banner.

### 6.3 Static serving

- Assets are read once at service start into a `Map<String, ByteArray>`; there are three files and they never change while the process lives.
- `Content-Type`: `.html` → `text/html; charset=utf-8`, `.js` → `text/javascript; charset=utf-8`, `.css` → `text/css; charset=utf-8`.
- `Cache-Control: no-store` on everything. A stale page after an app update is a support call.
- `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. This is not decoration: it makes it impossible for the page to load anything from the internet even if someone later pastes a CDN link into it.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`.

### 6.4 The HTTP implementation, in the Android app

No web framework. `com.sun.net.httpserver` does not exist on Android, and Ktor/NanoHTTPD would be a dependency for a hundred lines of parsing.

- `SSLServerSocket` from the `SSLContext` in section 9, bound to `0.0.0.0:8443`, backlog 8.
- Accept loop on `Dispatchers.IO`. One coroutine per connection, reading requests until the client closes or 30 s of idleness.
- Parse: request line (method, target, version), headers up to 8 KB, body by `Content-Length` up to 64 KB. Reject `Transfer-Encoding: chunked` with `411`. Reject unknown methods with `405`.
- Respond: status line, headers, body, `Connection: keep-alive` unless the client asked to close.
- Long-poll: the request coroutine registers a waiter with the `WebSession`, suspends until an event arrives or 25 s elapse, then writes the response. Never hold longer than 25 s: browsers and any intermediate proxy get twitchy past 30 s.
- Log one line per request at debug level: method, path, status, remote address. Never log tokens or SDP.

### 6.5 Security posture, stated plainly

- The server binds to the LAN and rejects any request whose remote address is not site-local. There is no authentication beyond the session token, which exists to keep two browser tabs from confusing each other, not to keep people out.
- Anyone on the Wi-Fi who knows the address can open the page and call the phones on it. That is the same posture as the native app (Android §10), and the page says so in one line.
- When a session connects, the phone shows it: the home screen grows a row `لابتوب زياد متصل من المتصفح` with a `اقفل` button that kills the session and ends any call it owns. The phone's user is never blind to a browser on the network.

---

## 7. Signalling between the browser and the phone

### 7.1 The mapping

The web link carries the same messages as the TCP link, wrapped in HTTP actions. Nothing new is invented.

| Android protocol message | Web equivalent | Direction |
| --- | --- | --- |
| `hello` | `POST /api/hello` | browser → phone |
| `invite` | `POST /api/call` | browser → phone (the phone creates the `callId`) |
| `ringing` | event `ringing` | phone → browser |
| `accept` | event `accepted` | phone → browser |
| `reject` | event `declined` | phone → browser |
| `offer` | `POST /api/signal {kind:"offer"}` | browser → phone (the browser is always the offerer) |
| `answer` | event `answer` | phone → browser |
| `ice` | `POST /api/signal {kind:"ice"}` / event `ice` | both ways |
| `bye` | `POST /api/hangup` / event `ended` | both ways |
| `ping`/`pong` | not used | the HTTPS request itself is the liveness signal |

**The browser is always the offerer, in every case.** Direct or bridged, the browser creates the offer and the phone answers. This removes an entire class of glare bugs and means the Android side only ever needs to answer a browser offer.

### 7.2 The exact message bodies

`POST /api/signal` with an offer:

```json
{"callId":"6b1f4c1e-...","kind":"offer","sdp":"v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\n..."}
```

`POST /api/signal` with a candidate:

```json
{"callId":"6b1f4c1e-...","kind":"ice","candidate":{"candidate":"candidate:1 1 udp 2122260223 192.168.1.10 54321 typ host","sdpMid":"0","sdpMLineIndex":0,"usernameFragment":"abcd"}}
```

The `candidate` object is exactly what `RTCIceCandidate.toJSON()` returns; the phone maps it to `org.webrtc.IceCandidate(sdpMid, sdpMLineIndex, candidate)` and ignores `usernameFragment` (WebRTC's Java API does not take it).

Event with an answer:

```json
{"seq":42,"type":"answer","callId":"6b1f4c1e-...","sdp":"v=0\r\n..."}
```

Event with a candidate:

```json
{"seq":43,"type":"ice","callId":"6b1f4c1e-...","candidate":{"candidate":"candidate:842163049 1 udp 1677729535 192.168.1.5 51234 typ host","sdpMid":"0","sdpMLineIndex":0}}
```

### 7.3 Timeouts and failure paths

| Situation | Behaviour |
| --- | --- |
| No `accepted` within 45 s | Phone ends the call with `NO_ANSWER`; browser gets `ended{reason:"NO_ANSWER"}` and shows `مفيش رد` |
| Remote declines | `ended{reason:"DECLINED"}` → `مرفوضة` |
| Remote is busy | `ended{reason:"BUSY"}` → `مشغول` |
| Phone cannot reach the remote device | `ended{reason:"CONNECT_FAILED"}` → `مش قادر أوصل للجهاز` |
| Browser never sends an offer after `accepted` | Phone waits 8 s, then `ended{reason:"CONNECT_FAILED"}` |
| ICE never connects | Phone waits 15 s, then `NETWORK_LOST` |
| Browser closes the tab mid-call | The pending long-poll's socket closes, so the phone notices immediately and ends the call with `HANGUP_LOCAL`. The page also sends `navigator.sendBeacon('/api/hangup', …)` in `pagehide`, which lands even before the socket teardown. Use both. |
| Phone's service is killed mid-call | The browser's poll fails; the page shows `انقطع الاتصال` and stops the microphone (`track.stop()` on every local track). Never leave the mic open after the call is gone. |
| Second call attempt while one is active | `409 {"error":"busy"}` → `في مكالمة شغالة` |

### 7.4 Liveness

There is no `ping`. The long-poll *is* the heartbeat: if a poll fails, the page retries with backoff and, after three consecutive failures, treats the session as dead, stops the microphone, and shows the disconnected state with a reconnect button. The phone closes a session that has made no request for 10 minutes.

---
## 8. The media path

### 8.1 Configuration on both sides

The browser:

```ts
const pc = new RTCPeerConnection({
  iceServers: [],                 // no STUN, no TURN, ever
  bundlePolicy: 'max-bundle',
  rtcpMuxPolicy: 'require',
  iceCandidatePoolSize: 0,
});
```

Android, unchanged from the Android spec §11.3: `RTCConfiguration(emptyList())`, `UNIFIED_PLAN`, `MAXBUNDLE`, `REQUIRE`, TCP candidates disabled.

Both sides are libwebrtc (Chrome's engine on the laptop, the same engine compiled into the app on the phone), so the SDP they produce is mutually intelligible without translation. Do not post-process SDP on either side.

### 8.2 Capture, in the click handler

```ts
const stream = await navigator.mediaDevices.getUserMedia({
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
  },
  video: false,
});
for (const track of stream.getAudioTracks()) pc.addTrack(track, stream);
pc.addTransceiver('audio', { direction: 'sendrecv' });
```

- `getUserMedia` is called **inside the click handler** that starts the call, not later from a promise chain. Safari requires the gesture; Chrome's autoplay policy is happier with it.
- `addTransceiver` after `addTrack` is intentional: it guarantees a `sendrecv` m-line even if the track is later muted.
- Mono, 48 kHz, Opus. Do not request stereo, do not set a sample rate, do not apply constraints after the fact.

### 8.3 Offer, answer, and what the SDP looks like

The browser creates the offer immediately after `/api/call` returns a `callId`:

```ts
const offer = await pc.createOffer();
await pc.setLocalDescription(offer);
await post('/api/signal', { callId, kind: 'offer', sdp: pc.localDescription!.sdp });
```

The offer the phone receives looks like this (abridged; the real one has more attributes, all of them normal):

```
v=0
o=- 4611731400430051336 2 IN IP4 127.0.0.1
s=-
t=0 0
a=group:BUNDLE 0
a=msid-semantic: WMS 6a1f...
m=audio 9 UDP/TLS/RTP/SAVPF 111 63 9 0 8 13 110 126
c=IN IP4 0.0.0.0
a=rtcp:9 IN IP4 0.0.0.0
a=ice-ufrag:4ZcD
a=ice-pwd:2/1muCWoOi3uLifh0NuRHlZw
a=ice-options:trickle
a=fingerprint:sha-256 7B:8D:...:1F
a=setup:actpass
a=mid:0
a=sendrecv
a=rtcp-mux
a=rtpmap:111 opus/48000/2
a=fmtp:111 minptime=10;useinbandfec=1
a=rtpmap:63 red/48000/2
a=rtpmap:9 G722/8000
```

What the Android side must do, in this order:

1. `setRemoteDescription(SessionDescription(Offer, sdp))`
2. **Add its audio track before creating the answer** (`addTrack(audioTrack, listOf("stream0"))`). If the track is added after `createAnswer`, the answer is `recvonly` and the laptop hears nothing.
3. `createAnswer()`, `setLocalDescription(answer)`
4. Send the answer to the browser as the `answer` event.

`a=setup:actpass` in the offer means the answering side chooses the DTLS role. WebRTC does this itself; do not touch it.

Codec selection is automatic: Opus is first in the browser's list, WebRTC's answer accepts it. Do not call `setCodecPreferences`, do not rewrite `m=audio` payload types, do not strip `red`.

### 8.4 ICE, and the `.local` candidate problem

Candidates are trickled both ways as they are gathered.

**The problem.** Chromium may replace the laptop's host IP addresses with random `.local` names (`a4f2c1d8-....local`) before putting them in candidates, as an anti-fingerprinting measure. Chromium makes that obfuscation contingent on the page holding a media-capture permission, and this page calls `getUserMedia` before it creates the offer, so in current Chrome the candidates normally carry real IPs. Do not rely on it: other browsers, older versions, and the enterprise policies that force obfuscation will still send `.local` names, and libwebrtc on Android does not resolve remote mDNS candidates by itself.

**The rule, which must be implemented on the phone:**

> When an `ice` message arrives from a web session, look at the candidate string. If its address is an mDNS name ending in `.local`, replace it with the remote address of the HTTP connection that delivered it, keep the port and the rest of the candidate, and pass the rewritten candidate to WebRTC.

Why the socket address is correct: the laptop reached the phone from the interface that can route to the LAN, so that address is the one the other peer must dial. If the laptop has both Wi-Fi and Ethernet on the same subnet, the socket address is still the right one, because it is the one that provably reaches this network.

```kotlin
fun rewriteCandidate(raw: String, remoteIp: String): String {
    // candidate:1 1 udp 2122260223 a4f2c1d8-....local 54321 typ host ...
    val parts = raw.split(" ")
    if (parts.size > 4 && parts[4].endsWith(".local", ignoreCase = true)) {
        parts[4] = remoteIp
    }
    return parts.joinToString(" ")
}
```

Do the same rewriting when relaying a browser's candidate to phone B in a bridged call, and apply it before the candidate is buffered, not after.

The reverse direction needs nothing: Android's libwebrtc emits real IP host candidates, and every browser accepts those.

**Buffer before the remote description.** Candidates that arrive before the SDP is set must be queued and flushed after `setRemoteDescription`, on both the browser and the phone. This is not optional: with trickle, the first candidate usually beats the offer's processing.

### 8.5 What the phone sends back

The phone's `ice` events carry the phone's host candidates (and, in a bridged call, the remote phone's). The browser adds them with:

```ts
await pc.addIceCandidate({ candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex });
```

If `addIceCandidate` throws, log it and continue. A failed candidate is not a failed call; the others may connect.

### 8.6 Playback and the autoplay policy

Chrome's autoplay policy blocks audio that starts without a user gesture. Two rules make this a non-issue:

1. **Start the `<audio>` element inside the click handler**, before awaiting the offer: `await remote.play().catch(() => {})`. It will be silent (no `srcObject` yet) but it establishes the element as gesture-started.
2. **Attach the stream in `ontrack` and call `play()` again**:

```ts
pc.ontrack = async (event) => {
  remote.srcObject = event.streams[0] ?? new MediaStream([event.track]);
  try { await remote.play(); } catch { showTapToHear(); }
};
```

If `play()` still rejects, show a one-line, tappable banner: `دوس علشان تسمع` which calls `play()` again on the tap. Never leave a call connected and silent with no explanation.

Do not use Web Audio (`AudioContext`) in v1. An `<audio>` element is enough, it routes through the system's default output, and it avoids the extra autoplay rules that `AudioContext` carries.

### 8.7 Quality

Sample `getStats()` every 2 s while connected:

```ts
const stats = await pc.getStats();
// inbound-rtp (audio): packetsLost, jitter, packetsReceived
// candidate-pair (nominated): currentRoundTripTime
```

Map to the same three levels the Android app shows (Android §11.6): GOOD (loss < 1 %, rtt < 80 ms), FAIR (loss < 5 % or rtt < 200 ms), POOR otherwise. Show the same coloured dot and the same Arabic labels. On POOR for 10 s, show `قرّب من الراوتر`.

### 8.8 Teardown

```ts
pc.getSenders().forEach(s => s.track?.stop());
pc.getReceivers().forEach(r => r.track.stop());
pc.close();
remote.srcObject = null;
```

Stop the tracks explicitly: closing a peer connection does not always release the microphone, and a laptop with a live mic indicator after a call has ended is a trust problem, not a cosmetic one. Do this on hang-up, on `ended`, on `pagehide`, and on the disconnect path.

---

## 9. The certificate

### 9.1 What the certificate must be

A self-signed **leaf** certificate, not a CA. This distinction matters: `openssl req -x509` with default settings produces a CA certificate with no extended key usage, and Apple's documented rules for TLS server certificates (serverAuth EKU, subjectAltName, validity of 825 days or fewer) reject exactly that. A cert that violates them is not worth shipping to discover the failure on someone's Mac.

| Property | Value | Why |
| --- | --- | --- |
| Key | EC P-256 (fallback RSA 2048) | Small, fast, universally accepted |
| Subject | `CN=Intercom Local` | Cosmetic; browsers ignore CN for hostname matching |
| subjectAltName | `IP:<current LAN IP>`, `DNS:intercom.local`, `DNS:localhost` | The IP entry is the one that matters: browsers match on SAN only |
| basicConstraints | `critical, CA:FALSE` | It is a leaf, not an authority |
| keyUsage | `critical, digitalSignature` (`keyEncipherment` too if RSA) | |
| extendedKeyUsage | `serverAuth` | Required by Apple's rules and by Chrome's expectations |
| Validity | 397 days | Under Apple's 398-day limit for certificates issued after 1 Sep 2020, and under the 825-day rule that older Apple systems enforce |
| Signature | SHA-256 with ECDSA (or RSA) | |

### 9.2 Generating it on the phone

Use BouncyCastle's PKIX builders. They are pure Java, they do not require registering a JCE provider (which is where BouncyCastle on Android usually goes wrong), and they produce a correct DER certificate.

```kotlin
// org.bouncycastle:bcpkix-jdk18on:1.87
fun generate(ip: String): Pair<X509Certificate, PrivateKey> {
    val kpg = KeyPairGenerator.getInstance("EC")
    kpg.initialize(ECGenParameterSpec("secp256r1"))
    val kp = kpg.generateKeyPair()

    val now = System.currentTimeMillis()
    val notBefore = Date(now - 24 * 60 * 60 * 1000L)
    val notAfter = Date(now + 397L * 24 * 60 * 60 * 1000L)
    val subject = X500Name("CN=Intercom Local")

    val builder = JcaX509v3CertificateBuilder(
        subject,
        BigInteger(64, SecureRandom()),
        notBefore, notAfter,
        subject,
        kp.publicKey
    )
    builder.addExtension(Extension.subjectAlternativeName, false,
        GeneralNames(arrayOf(
            GeneralName(GeneralName.iPAddress, ip),
            GeneralName(GeneralName.dNSName, "intercom.local"),
            GeneralName(GeneralName.dNSName, "localhost")
        )))
    builder.addExtension(Extension.basicConstraints, true, BasicConstraints(false))
    builder.addExtension(Extension.keyUsage, true, KeyUsage(KeyUsage.digitalSignature))
    builder.addExtension(Extension.extendedKeyUsage, false,
        ExtendedKeyUsage(KeyPurposeId.id_kp_serverAuth))

    val signer = JcaContentSignerBuilder("SHA256withECDSA").build(kp.private)
    val cert = JcaX509CertificateConverter().getCertificate(builder.build(signer))
    return cert to kp.private
}
```

Storage:

- Write a PKCS12 keystore to `filesDir/web/tls.p12`, alias `intercom`, containing the private key and the certificate.
- The keystore password is 32 random bytes, base64, stored in DataStore under `web_tls_password`. It protects nothing from a rooted device; it exists so the file is not a naked key.
- `android:allowBackup="false"` (Android §17.5) already keeps the key off any backup.

### 9.3 Serving it

```kotlin
val ks = KeyStore.getInstance("PKCS12").apply { FileInputStream(file).use { load(it, password) } }
val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
kmf.init(ks, password)
val ctx = SSLContext.getInstance("TLS").apply { init(kmf.keyManagers, null, null) }
val server = ctx.serverSocketFactory.createServerSocket(8443) as SSLServerSocket
server.enabledProtocols = arrayOf("TLSv1.2", "TLSv1.3")   // 1.3 is ignored below API 29
server.needClientAuth = false
```

- TLS 1.2 minimum. Browsers refuse 1.0/1.1, and Android 7 does not do 1.3, so both versions are listed and the platform picks.
- No client certificates. The session token in section 6 is the only application-level identity.
- The server lives inside `IntercomService`, so it dies with the service and the ongoing notification is always telling the truth: if the notification is gone, the page is not being served.

### 9.4 Keeping it to one warning

The browser stores a certificate exception per origin (scheme + host + port) in the browser profile. Everything the page needs shares that origin, so the first click covers the page, the script, the stylesheet, the API calls and the long-poll. What breaks that:

| What breaks it | Why | What the app does about it |
| --- | --- | --- |
| The phone's IP changes | New origin, new warning | The settings row says `خلّي الراوتر يدّي التليفون نفس العنوان` and explains a DHCP reservation in one line |
| Incognito or a different browser profile | Exceptions are per profile | The page says so when it detects no session: `لو فاتح الصفحة في وضع التخفي، الشهادة هتتسأل كل مرة` |
| A second port or hostname (`https://intercom.local:8443`) | Different origin | Never link to a second origin. One URL, one port, one name, everywhere |
| Regenerating the certificate for no reason | New cert, new decision for the browser | Regenerate only on expiry (< 30 days left), an IP not in the SAN, or corruption |
| Navigating to `http://` anywhere | Different scheme | Never emit an `http://` URL in the page or the app |

### 9.5 What the user sees, per browser

| Browser | First visit | After accepting |
| --- | --- | --- |
| Chrome / Edge (Windows, macOS, Linux) | "Your connection is not private" (`NET::ERR_CERT_AUTHORITY_INVALID`) → **Advanced** → **Proceed to 192.168.1.5 (unsafe)** | Address bar shows "Not secure"; the page works; `isSecureContext` is `true`; microphone prompt appears on first call |
| Firefox | "Warning: Potential Security Risk Ahead" → **Advanced…** → **Accept the Risk and Continue** | Page works; a padlock-with-slash icon in the address bar |
| Safari (macOS) | "This Connection Is Not Private" → **Show Details** → **visit this website** → authenticate | Page works; Safari may still show a warning icon |
| Chrome on Android / iOS | Same as Chrome, but typing an IP on a phone is not the use case | none |

The page shows a one-time Arabic hint the first time it loads: `دي شاشة تحذير عادية لأن الشهادة من التليفون نفسه. دوس متقدم وبعدين متابعة، وهتحتاج تعملها مرة واحدة بس على الجهاز ده.` Show it only when `sessionStorage` says it has not been shown, and never block the UI on it.

### 9.6 The zero-warning upgrade (documented, not built in v1)

A small local CA, generated once on the phone, signing the leaf, with the CA certificate importable on each laptop:

- The CA certificate is served at `https://<ip>:8443/ca.crt` with a button in the app's settings: `نزّل شهادة الثقة`.
- The laptop imports it once (Windows: double-click → Trusted Root Certification Authorities; macOS: Keychain Access → System → always trust). Then no warning ever, and no "Not secure" badge.
- Why it is not v1: it is a per-laptop setup step with OS-specific instructions, and it puts a CA private key on a phone. If that phone is compromised, the key can sign certificates for any domain. If this is built later, the CA must be generated with name constraints limited to the LAN IP and `intercom.local`, and the settings text must say what installing it means.

**Do not build 9.6 in v1.** The self-signed leaf with one accepted warning is the v1 contract.

---

## 10. What the Android side has to add

### 10.1 New code

```
app/src/main/java/com/ziad/intercom/web/
├─ WebServer.kt        TLS listener, HTTP/1.1, static files, routing
├─ Http.kt             request parsing, response writing, keep-alive
├─ WebSession.kt       token, event queue, long-poll waiters, idle timeout
├─ WebGateway.kt       /api/* → CallEngine, bridged-call relay
├─ CertStore.kt        generate / load / rotate the certificate
├─ StaticAssets.kt     reads assets/web/* once into memory
└─ Qr.kt               QR bitmap from the URL (ZXing core)
```

### 10.2 New dependencies, pinned

Add to `gradle/libs.versions.toml` and `app/build.gradle.kts` (Android spec §5.5, §5.7):

```toml
bcpkix = "1.87"
zxing = "3.6.0"

androidx-bcpkix = { module = "org.bouncycastle:bcpkix-jdk18on", version.ref = "bcpkix" }
zxing-core = { module = "com.google.zxing:core", version.ref = "zxing" }
```

- `org.bouncycastle:bcpkix-jdk18on:1.87` (released 11 Nov 2026) for certificate generation. It pulls `bcprov-jdk18on` and `bcutil-jdk18on`. **Do not register the BouncyCastle provider**; use the `Jca*` builders only, which delegate signing to the platform's own JCE.
- `com.google.zxing:core:3.6.0` (released 21 Dec 2026) for the QR code. Pure Java, Apache-2.0, no Android dependency. Render with `QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 512, 512)` into a `BitMatrix`, then to a Compose `ImageBitmap`.
- Both are Java 8 bytecode and work at `minSdk 24`. Cost: roughly 8 MB of APK for BouncyCastle. Accept it; there is no smaller correct way to build an X.509 certificate on Android. If APK size ever becomes a problem, the alternative is `com.squareup.okhttp3:okhttp-tls`, which generates the same certificate through the same BouncyCastle dependency and saves nothing.

### 10.3 Manifest and permissions

**Nothing new.** No permission is added:

- `INTERNET` is already declared (Android §6.1) and covers listening on a socket.
- The server runs inside `IntercomService`, which already holds the foreground-service notification. No new foreground-service type: serving HTTP is not a while-in-use capability, and a web call's microphone lives on the *remote* phone (or, for a direct call, on the phone answering its own ringing call, where the existing microphone rule already applies).
- No `CAMERA`, no storage permission, no `QUERY_ALL_PACKAGES`.

### 10.4 Settings and home-screen UI

- **Home screen:** a new row above the device list, `من المتصفح`, showing the URL and a copy button; tapping opens the QR dialog. When a session is active it changes to `لابتوب زياد متصل من المتصفح` with a `اقفل` button.
- **Settings:** a `الاتصال من المتصفح` switch (default on), the same address row, the QR entry, and the one-line note about a DHCP reservation.
- **QR dialog:** a 240 dp QR of the URL, the URL as selectable text, and `اقفل` / `نسخ`.

### 10.5 CallEngine changes

1. **`CallSession.origin`**: `NATIVE`, `WEB_DIRECT`, `WEB_BRIDGED`.
2. **`SignalLink`** replaces the direct `SignalingClient` reference (5.4).
3. **`RelayMode`**: a new internal mode that holds two links and forwards `offer`, `answer`, `ice`, `bye`, while translating `ringing`/`accept`/`reject` into web events. In this mode `WebRtcEngine` is never started and the microphone is never touched on the host phone.
4. **`invite` gains three optional fields**: `via` (`"web"`), `callerId` (`"web:<sessionId>"`), `callerName` (the laptop's chosen name). A phone that does not understand them ignores them and shows the caller as the phone it is connected to; that degradation is acceptable and must not crash anything. `PROTO_VERSION` stays `1`.
5. **Incoming UI**: when `via == "web"`, phone B shows the laptop's name with a small chip `من المتصفح`.
6. **Home screen while bridging**: phone A shows `مكالمة من المتصفح مع <B>` with a hang-up action, so the phone's owner can see and end a call that is using their network.
7. **The existing "one call at a time" rule** covers web calls. `CallEngine` is the only place that decides, and the web gateway asks it, never bypasses it.

### 10.6 Failure handling the gateway must own

| Failure | Required behaviour |
| --- | --- |
| Browser disconnects mid-call | End the call as soon as the session's socket fails (normally immediate), and free the remote phone with a `bye` |
| Remote phone hangs up | `ended{reason}` to the browser, then close the session's call state |
| Remote phone becomes unreachable | `ended{reason:"NETWORK_LOST"}` within 15 s |
| Certificate rotation while a session is live | Existing sessions keep the old cert until they close; the new cert applies to the next connection |
| Wi-Fi changes while a session is live | Close the session, end any call, stop the server, restart on the new address, and tell the browser nothing (its poll fails and it shows the disconnected state) |
| `assets/web` missing or empty | Serve a plain-text Arabic page saying the app build is broken, and log it. Do not crash the service. |

---
## 11. What the browser cannot do

State these in the app and in the page, in Arabic, without hedging. A user who expects a browser tab to behave like a phone app will conclude the product is broken.

1. **No background operation.** Closing the tab ends the call. Putting the laptop to sleep ends the call. There is no notification for an incoming call, because there are no incoming calls to the browser in v1.
2. **No discovery.** The browser cannot see the network. The address must be typed or scanned from the phone's screen.
3. **Nothing works if the phone's app is not running.** The page is served by the phone's foreground service. If the phone's service stops, the page stops loading, and a call in progress ends.
4. **The browser asks for the microphone itself.** That prompt is the browser's, not the app's, and it is per origin and per profile. Revoking it in the browser's site settings silently removes the microphone; the page must detect that and say so.
5. **The laptop's audio devices only.** No speaker/earpiece toggle, no routing to the phone's speaker, no Bluetooth picker. Whatever the laptop's OS is doing is what the call uses.
6. **The phone's owner must answer.** A browser call to the phone that serves the page makes that phone ring. The browser cannot make a phone answer.
7. **The tab must stay open.** A backgrounded tab keeps the audio (WebRTC does not depend on timers), but the browser may throttle the page's timers, so status updates can lag by up to a minute. Do not design anything that depends on prompt polling while the tab is hidden.
8. **One browser at a time.** A second tab or a second laptop gets a clear refusal, not a broken call.
9. **No call log, no contacts, no history in the browser.** The phone keeps the call log.
10. **No recording, no device selection, no video.**

---

## 12. Verification

### 12.1 Hardware

- One phone running the app, on the home Wi-Fi, with the web server on.
- A second phone on the same Wi-Fi, for the bridged-call tests.
- A laptop with Chrome or Edge. A macOS laptop with Safari if one is available.
- The router's admin page, so the WAN cable can be unplugged and the DHCP reservation can be checked.

### 12.2 Functional matrix

| # | Test | Pass criteria |
| --- | --- | --- |
| 1 | Open `https://<ip>:8443/` in Chrome for the first time | Certificate interstitial appears once; after Proceed, the page loads |
| 2 | In DevTools console: `isSecureContext` | `true` |
| 3 | Enter a name, submit | Peer list appears within 2 s and matches the phone's list |
| 4 | Call the phone that serves the page | The phone rings; answering connects audio both ways in under 5 s |
| 5 | Call a second phone (bridged) | B rings with the laptop's name and a `من المتصفح` chip; audio both ways |
| 6 | Mute on the page | The other side hears nothing; unmute restores |
| 7 | Hang up on the page | Both phones' calls end; the phone's notification clears |
| 8 | Hang up on the phone | The page shows `انتهت المكالمة` within 1 s and releases the mic |
| 9 | Decline from the phone | The page shows `مرفوضة` |
| 10 | Let it ring 45 s | The page shows `مفيش رد`; the phone posts a missed call |
| 11 | Call a second phone that is already in a call | The page shows `مشغول`; the existing call is untouched |
| 12 | 10-minute call, laptop and phone | No dropouts; the duration stays accurate; the quality dot stays green |
| 13 | Close the tab mid-call | The call ends on both phones within 2 s (`sendBeacon` path) |
| 14 | Force-stop the phone's app mid-call | The page shows `انقطع الاتصال` and releases the mic within 5 s |
| 15 | Refresh the page mid-call | The call ends cleanly; the page comes back to the peer list, not to a dead call screen |
| 16 | Open the page in a second browser | `في حد تاني فاتح الصفحة` with a retry button; the first session is unaffected |
| 17 | Open the page in incognito | Loads; the certificate warning appears again (expected), and the page explains why |
| 18 | Toggle the web server off in the app | The page stops loading; the address row reads `مقفول` |
| 19 | Change the phone's IP (DHCP lease change) | The app shows the new address; the old URL fails; the new URL warns once and works |
| 20 | Delete the certificate (dev build) and reopen | A new certificate is generated, one warning, calls still work |
| 21 | Firefox, same steps as 1 to 5 | Same results, different warning wording |
| 22 | Safari on macOS, steps 1 to 3 | Page and peer list work. If `getUserMedia` fails after accepting, record it and mark Safari unsupported in v1 rather than shipping a half-working path |

### 12.3 Proving the traffic never leaves the LAN

Run all four. Each catches a different mistake.

1. **Unplug the router's internet cable** and repeat tests 4, 5 and 12. Everything must still work. If anything fails, something is reaching for the internet, and the CSP or the code is wrong.
2. **DevTools, Network tab, during a call:** every request goes to `https://192.168.x.x:8443`. Zero requests to any other host, including fonts, maps, telemetry or a CDN. The page must show no failed external requests either, because there must be none.
3. **On the laptop, capture packets during a 2-minute call** (`Wireshark` or `tcpdump`), filtered to exclude private ranges: `tcpdump -n 'not net 192.168.0.0/16'`. The count must be zero for the call's addresses. This is the definitive test: it catches a hidden STUN lookup or a telemetry ping that the DevTools filter would not show.
4. **Grep the shipped assets** for `http://`, `https://`, `.com`, `.net`, `stun:`, `turn:`. The only `https://` in the whole client should be the template that builds the URL from `location.origin`. Nothing else.

### 12.4 What to measure and log

- Time from tapping the call button to `pc.connectionState === 'connected'`. Target under 5 s on the LAN.
- The selected candidate pair type: must be `host` on both sides.
- The negotiated codec: `opus`, 48 kHz.
- `getStats()` every 2 s during a call: `packetsLost`, `jitter`, `currentRoundTripTime`.
- On the phone: the number of live `PeerConnection`s after a call ends (must be zero), and whether the microphone indicator cleared (it must).

---

## 13. Do not guess: the traps

1. **`navigator.mediaDevices` is `undefined` on plain-HTTP LAN origins.** Feature-detect it on load and show the Arabic explanation immediately, with the HTTPS address. Do not let the user press call and watch nothing happen.
2. **A public HTTPS page cannot talk to this server.** Mixed content, the Local Network Access permission, and an untrusted certificate for a subresource fetch are three independent walls. Do not build a "PWA version" as a workaround.
3. **The certificate must be a leaf**: `CA:FALSE`, `keyUsage` critical, `extendedKeyUsage=serverAuth`, `subjectAltName` with the IP, validity 397 days or less. A default `openssl req -x509` certificate is a CA with no EKU and Apple's rules reject it.
4. **Browsers match on SAN, not CN.** A certificate with the right CN and no `subjectAltName` entry for the IP will be rejected by every current browser.
5. **The certificate exception is per origin and per profile.** Changing the IP, the port or the hostname means a new warning; incognito forgets it every time.
6. **`thisisunsafe`** typed on Chrome's interstitial bypasses it. It is a developer trick. Never mention it in user-facing text, and never depend on it.
7. **No STUN, no TURN.** An empty `iceServers` array is the requirement, not an oversight. Adding a public STUN server would leak the LAN's public IP and break the offline promise.
8. **`.local` candidates must be rewritten** to the browser's socket address before they reach WebRTC or the other phone (8.4). Otherwise bridged calls fail intermittently, on some browsers only.
9. **Buffer candidates until the remote description is set**, on both sides.
10. **Add the Android audio track before `createAnswer`.** Adding it afterwards produces a `recvonly` answer and a silent laptop.
11. **Do not edit SDP.** No `setCodecPreferences`, no payload-type surgery, no removing `red`. Both sides are libwebrtc; trust the negotiation.
12. **Autoplay**: `play()` inside the click handler, the `<audio>` element in the HTML, and a tappable fallback banner if it still rejects.
13. **Stop the tracks on every teardown path.** A microphone that stays live after a hang-up is the worst bug this app can have.
14. **Do not end a call because a long-poll was late.** Background tabs throttle timers; the media path is independent of signalling. End calls on `pagehide`, on socket failure, or on explicit hang-up.
15. **Long-poll for at most 25 s**, then return `204`. Longer holds get killed by browsers and proxies.
16. **No CORS headers.** Same origin only. Adding `Access-Control-Allow-Origin: *` would let any page on the network drive the phone.
17. **Do not serve the page from two origins** (an IP and a hostname, or two ports). One origin, one warning.
18. **No service worker in v1.** It caches, it needs its own update story, and a stale page after an app update is worse than a slow load.
19. **Never ship a certificate inside the APK.** One private key across every install is a shared secret pretending to be an identity.
20. **Do not register the BouncyCastle JCE provider.** Use the `Jca*` builders; the platform's own crypto does the signing. Registering BC on Android is how duplicate-class and provider-order bugs get in.
21. **Every `/api/*` call except `/api/hello` requires the session token**, and the server rejects non-site-local remote addresses.
22. **Reject chunked request bodies** and cap bodies at 64 KB. Browsers send `Content-Length` for `fetch` with a string body; anything else is not this client.
23. **Do not let a web call bypass `CallEngine`.** One call at a time is the engine's rule, and the gateway asks it.
24. **Do not use `beforeunload` dialogs.** `pagehide` plus `navigator.sendBeacon('/api/hangup', ...)` is the correct teardown signal.
25. **Do not add `restartIce()`, `iceCandidatePoolSize`, or `iceTransportPolicy: 'relay'`.** Each one needs something on the other side that does not exist in v1.
26. **The phone browser is not a target.** Chrome on Android or iOS may work; it is not tested, not supported, and must not shape any design decision.
27. **Do not bind the web server to anything but the LAN**, and do not run it when the `الاتصال من المتصفح` switch is off. A server that keeps running after the switch is turned off is a bug and a trust problem.

---

## 14. Not in v1

- Incoming calls to the browser (needs a background path the web cannot guarantee).
- Video on either side.
- Group calls, conference, calling all devices.
- Two or more simultaneous web sessions.
- A pairing PIN or any authentication beyond the session token.
- The local CA and the zero-warning path (9.6).
- Service worker, installable PWA, offline shell.
- Device picker (choosing which microphone or speaker on the laptop).
- Call log, contacts, history in the browser.
- Screen sharing, file transfer, text chat.
- Safari on iOS, Chrome on Android as supported targets.
- Any relay, any TURN, any cloud component.

---

## 15. Definition of done

**Build**
- [ ] `npm run build` in `web/` produces `dist/app.js`, `dist/app.css`, `dist/index.html` with no TypeScript errors under `strict`.
- [ ] `dist/` and `app/src/main/assets/web/` are byte-identical.
- [ ] The Android app builds and the APK contains the three assets.
- [ ] No `dependencies` in `web/package.json`. No CDN, no external font, no analytics in the assets.

**Function**
- [ ] The page loads over HTTPS after one certificate acceptance, and `isSecureContext` is `true`.
- [ ] The peer list matches the phone's list and updates live.
- [ ] A direct call to the hosting phone works, audio both ways.
- [ ] A bridged call to a second phone works, audio both ways, with the laptop's name on the phone.
- [ ] Mute, hang up, decline, busy, no-answer and 10-minute stability all behave as in section 12.
- [ ] Closing the tab, refreshing, and force-stopping the phone's app all end the call cleanly and release the microphone.
- [ ] A second browser is refused with a clear Arabic message.

**Quality**
- [ ] No console errors during a normal call.
- [ ] The page is usable at 100 % and 150 % zoom, RTL, in light and dark colour schemes.
- [ ] Every error state has Arabic text; no raw error code or English string is ever shown to the user.
- [ ] The microphone indicator clears within 2 s of every call ending.

**Honesty**
- [ ] The page says, once, that the certificate warning is expected and why.
- [ ] The page says, once, that the browser must stay open and the phone's app must be running.
- [ ] The app says, once, that anyone on the Wi-Fi who knows the address can open the page.
- [ ] The four tests in 12.3 pass with the router's WAN cable unplugged.

---

## Appendix A: Arabic strings for the web client

`(shared)` marks strings that already exist in the Android app's `strings.xml`; reuse them, do not duplicate them.

| key | value |
| --- | --- |
| web_title | إنتركم |
| web_name_label | اسمك إيه؟ |
| web_name_hint | الاسم ده اللي هيظهر على التليفون |
| web_enter | يلا |
| web_peers_title | الأجهزة اللي على الشبكة |
| web_peers_empty | مفيش أجهزة ظاهرة. اتأكد إن التطبيق شغال على التليفونات التانية. |
| web_call | اتصل |
| web_calling | بيرن… |
| web_in_call | في مكالمة |
| web_mute | اكتم (shared) |
| web_unmute | شغّل الصوت (shared) |
| web_hangup | اقفل (shared) |
| web_ended | انتهت المكالمة (shared) |
| web_declined | مرفوضة (shared) |
| web_busy | مشغول (shared) |
| web_no_answer | مفيش رد (shared) |
| web_network_lost | انقطع الاتصال (shared) |
| web_quality_good | الاتصال كويس (shared) |
| web_quality_fair | الاتصال متوسط (shared) |
| web_quality_poor | الاتصال ضعيف (shared) |
| web_secure_note | دي شاشة تحذير عادية لأن الشهادة من التليفون نفسه. دوس متقدم وبعدين متابعة، وهتحتاج تعملها مرة واحدة بس على الجهاز ده. |
| web_no_media | المتصفح مش بيدّيك المايك على العنوان ده. لازم تفتح العنوان اللي بيبدأ بـ https من التطبيق. |
| web_mic_denied | المتصفح رفض المايك. افتح إعدادات الموقع في المتصفح واسمح بالمايك. |
| web_tap_to_hear | دوس علشان تسمع |
| web_session_busy | في حد تاني فاتح الصفحة. اقفلها وحاول تاني. |
| web_session_dead | الاتصال بالتليفون اتقطع. |
| web_reconnect | جرّب تاني |
| web_phone_offline | التليفون اللي فاتح الصفحة مش شغال. |
| web_incognito_note | لو فاتح الصفحة في وضع التخفي، الشهادة هتتسأل كل مرة. |
| web_privacy | أي حد على نفس الواي فاي يعرف العنوان ده يقدر يفتح الصفحة ويتصل. |
| web_keep_open | سيب الصفحة مفتوحة طول المكالمة. |
| web_dhcp_note | خلّي الراوتر يدّي التليفون نفس العنوان، علشان شاشة التحذير متظهرش كل مرة. |
| web_qr_title | افتح من المتصفح |
| web_qr_hint | افتح العنوان ده من متصفح اللابتوب |
| web_copy | نسخ |
| web_copied | اتنسخ (shared) |
| web_close | اقفل |
| web_server_on | الاتصال من المتصفح |
| web_server_off | مقفول |
| web_session_active | %1$s متصل من المتصفح |
| web_kill_session | اقفل الجلسة |
| web_addr_label | من المتصفح |
| web_not_supported_browser | المتصفح ده مش مدعوم في النسخة دي. جرّب Chrome أو Edge. |

---

## Appendix B: sources for the facts in this document

Checked 22 December 2026.

| Fact | Source |
| --- | --- |
| A secure context is HTTPS or loopback; `isSecureContext` reports it | developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts |
| `getUserMedia` requires a secure context | developer.mozilla.org (MediaDevices.getUserMedia) ; chromium.org "Deprecating Powerful Features on Insecure Origins" |
| Chrome's Local Network Access permission prompt, Chrome 142, WebSockets in 147, mixed-content exemption for private IPs | developer.chrome.com/blog/local-network-access |
| Apple's TLS server certificate rules: serverAuth EKU, SAN, 825/398-day limits | williamlfang.github.io/2026-10-29-lan-https-local-ca (quoting Apple's requirements) |
| Chromium makes mDNS candidate obfuscation contingent on the media permission | issues.chromium.org/40613233 ; chromium.googlesource.com commit e8debc1f947c844552d130b4b2e9998d73fc597f |
| Chrome's autoplay policy and the gesture requirement for WebRTC audio | developer.chrome.com/blog/web-audio-autoplay ; webrtcHacks "Autoplay restrictions and WebRTC" |
| TypeScript 7.1.2 current | devblogs.microsoft.com/typescript/announcing-typescript-7-1 ; npmjs.com/package/typescript |
| Node 26.15.1 LTS | nodejs.org/en/blog/release/v26.15.1 |
| BouncyCastle `bcpkix-jdk18on` 1.87 | mvnrepository.com/artifact/org.bouncycastle/bcpkix-jdk18on |
| ZXing core 3.6.0 | mvnrepository.com/artifact/com.google.zxing/core |
| Android-side constants, protocol, ICE and codec rules | `LAN-Intercom-Build-Spec.md` §7.5, §9.3, §11.3, §12 |

---

## Appendix C: browser support

| Browser | v1 status | Notes |
| --- | --- | --- |
| Chrome (Windows, macOS, Linux) | Supported | The reference implementation. One certificate warning. |
| Edge (Windows, macOS) | Supported | Same engine, same flow. |
| Firefox (Windows, macOS, Linux) | Supported | Different warning wording; accept the risk once per profile. |
| Safari (macOS) | Test first, then decide | The secure-context rule is the same, but Safari is stricter about certificate exceptions and gestures. Run test 22 in 12.2 before claiming support. |
| Chrome / Safari on a phone or tablet | Untested, unsupported | Typing an IP on a phone is not the use case; the QR makes it possible, not supported. |

If Safari fails the two-minute proof in 1.4, the settings text in the Android app lists Chrome, Edge and Firefox as the supported browsers. Do not ship a Safari path that has not passed that test.

---

*End of specification.*
