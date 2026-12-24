/* The table controller: solo, host (authoritative) and guest, over the house's postMessage bridge.
   All host choreography runs on timers, never rAF, so a background tab cannot stall the table.
   Needs rules.js and ai.js. No DOM access. */
(() => {
  'use strict';
  const GAME = 'liars-tavern';
  const MASKS = Object.freeze(['fox', 'wolf', 'owl', 'crow']);
  const HOST_KINDS = ['lobby', 'hand', 'state', 'reveal', 'shot', 'emote', 'chat', 'looks', 'end'];
  const TIMING = Object.freeze({
    deal: 1200, turn: 30000, reveal: 3200, trigger: 3600, after: 2600,
    heartbeat: 5000, hello: 2000, hostSilent: 16000, emote: 1500, chat: 1200, look: 300, looks: 550,
  });
  const CHAT_MAX = 48, LOOK_DELTA = 0.06, YAW_MAX = 1.6, PITCH_MAX = 0.7;
  // One line of plain text: no control or direction-override characters, at most CHAT_MAX characters.
  const cleanText = v => (typeof v === 'string' ? Array.from(v.slice(0, 400)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim()).slice(0, CHAT_MAX).join('').trim() : '');
  // Voice signalling shares the relay budget with the game and never takes its last slots.
  const RTC_PACE = 60, RTC_MAX = 8;
  const bound = (v, limit) => Math.round(Math.max(-limit, Math.min(limit, v)) * 100) / 100;
  // The relay drops a peer's messages beyond 12 per 2 s; stay safely under it.
  const SEND_MAX = 10, SEND_WINDOW = 2100;

  // Global seat -> place around this player's own screen: 0 is me, then clockwise by 360/count degrees.
  const toLocalSeat = (globalSeat, myGlobalSeat, count = 4) => (globalSeat - (myGlobalSeat || 0) + count) % count;
  const maskOr = (mask, fallback) => (MASKS.includes(mask) ? mask : fallback);

  function create(options = {}) {
    const rules = options.rules || globalThis.TavernRules;
    const ai = options.ai || globalThis.TavernAI;
    const post = options.post || (() => {});
    const later = options.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const cancel = options.clearTimeout || (id => clearTimeout(id));
    const now = options.now || (() => Date.now());
    const rng = options.rng || Math.random;
    const timing = { ...TIMING, ...options.timing };

    let selfName = '房主', selfShirt = '#e52521', myMask = maskOr(options.mask, 'fox');
    let ctx = null;                  // latest net context from the house
    let mode = 'solo', choseSolo = false, hostId = null, hostGone = false, disposed = false;
    let seats = [], pub = null, hand = [], handRound = '', reveal = null, shot = null, ended = null;
    let match = null;                // authoritative rules state (solo and host only)
    const roster = new Map();        // host: guests at the table, peerId -> {peerId,name,shirt,mask}
    const lastEmote = new Map();
    const rtcQueue = [];
    let rtcTimer = null;
    const lastChat = new Map(), lastLookIn = new Map(), looksDirty = new Map();
    let wantAi = true, remoteAi = true;                 // the host's AI backfill switch, and a guest's copy of it
    let lookSent = { yaw: 0, pitch: 0, at: -Infinity }, lookTimer = null, looksAt = -Infinity, replyTimer = null;
    let seq = 0, lastSeq = 0, lastHostAt = 0, lastHelloAt = -Infinity, scored = '';
    let flow = null, ticker = null, drain = null, lastBeat = 0;
    const queue = [], sentAt = [];

    const online = () => !!(ctx && ctx.online);
    const selfId = () => (online() ? ctx.self.peerId : null);
    const authority = () => mode !== 'guest';
    const mySeat = () => {
      if (mode === 'solo') return seats.length ? 0 : null;
      const found = seats.find(s => s.peerId && s.peerId === selfId());
      return found ? found.seat : null;
    };
    const emit = (name, data) => {
      options.onEvent?.(name, data);
      options.onChange?.(view());
    };
    const toParent = (type, extra) => post({ v: 1, type, game: GAME, ...extra });

    // ------------------------------------------------------------ outgoing

    function transmit(payload, to) {
      toParent('table_send', to ? { to, payload } : { payload });
    }
    function flush() {
      drain = null;
      const t = now();
      while (sentAt.length && t - sentAt[0] >= SEND_WINDOW) sentAt.shift();
      while (queue.length && sentAt.length < SEND_MAX) {
        const [payload, to] = queue.shift();
        sentAt.push(t);
        transmit(payload, to);
      }
      if (queue.length) drain = later(flush, SEND_WINDOW - (t - sentAt[0]));
    }
    // Host -> guests. Every message carries a rising sequence number.
    function hostSend(payload, to) {
      if (mode !== 'host' || !online() || !ctx.peers.length) return;
      if (payload.k === 'emote' && queue.length) return;            // chatter is the first thing to drop
      if (payload.k === 'chat' && queue.length > 4) return;
      seq = Math.max(seq + 1, now());
      queue.push([{ ...payload, seq }, to]);
      if (drain === null) flush();
    }
    // Guest -> host only. Without a known host nothing is sent, so nothing can be broadcast.
    // Guests share the same relay limit: gaze gives way first, then chatter; moves always go.
    const spoken = [];
    // WebRTC set-up goes straight to one friend, paced so it cannot crowd out the game.
    function drainRtc() {
      rtcTimer = null;
      if (disposed || !rtcQueue.length || !online()) { rtcQueue.length = 0; return; }
      const t = now(), log = mode === 'host' ? sentAt : spoken;
      while (log.length && t - log[0] >= SEND_WINDOW) log.shift();
      let wait = 300;
      if (log.length < RTC_MAX && !(mode === 'host' && queue.length)) {
        const [payload, to] = rtcQueue.shift();
        log.push(t);
        transmit(payload, to);
        wait = RTC_PACE;
      }
      if (rtcQueue.length) rtcTimer = later(drainRtc, wait);
    }
    function room(limit) {
      const t = now();
      while (spoken.length && t - spoken[0] >= SEND_WINDOW) spoken.shift();
      return spoken.length < limit;
    }
    function toHost(payload) {
      if (mode !== 'guest' || !online() || !hostId) return;
      room(0);
      spoken.push(now());
      transmit(payload, hostId);
    }
    function hello() {
      lastHelloAt = now();
      toHost({ k: 'hello', mask: myMask });
    }

    // ------------------------------------------------------------ host: lobby and match

    const meSeat = () => ({ seat: 0, name: selfName, shirt: selfShirt, mask: myMask, peerId: selfId(), ai: false });
    const fillAi = () => (mode === 'guest' ? remoteAi : mode === 'host' ? wantAi : true);
    function lobbySeats() {
      const humans = mode === 'host' ? [...roster.values()].slice(0, 3) : [];
      return Array.from({ length: fillAi() ? 4 : 1 + humans.length }, (_, seat) => {
        if (!seat) return meSeat();
        const guest = humans[seat - 1];
        if (guest) return { seat, name: guest.name, shirt: guest.shirt, mask: guest.mask, peerId: guest.peerId, ai: false };
        const p = ai.PERSONALITIES[seat - 1];
        return { seat, name: p.name, shirt: p.shirt, mask: p.mask, peerId: null, ai: true };
      });
    }
    function publishLobby(to) {
      if (!authority() || match) return;
      seats = lobbySeats();
      hostSend({ k: 'lobby', seats, fillAi: fillAi() }, to);
      emit('lobby', seats);
    }
    function statePayload() {
      const { reveal: _cards, shot: _shot, scores, ...rest } = pub;
      return { k: 'state', ...rest, scores, seats };
    }
    function publishState(to) {
      pub = rules.publicState(match);
      reveal = pub.reveal;
      shot = pub.shot;
      hostSend(statePayload(), to);
      emit('state', pub);
    }
    function sendHand(seat) {
      const s = seats[seat];
      if (s && !s.ai && s.peerId && seat !== 0) hostSend({ k: 'hand', ...rules.privateHand(match, seat) }, s.peerId);
    }
    const revealPayload = () => {
      const r = match.reveal;
      return { k: 'reveal', matchId: match.matchId, cards: r.cards, liar: r.lied, lied: r.lied,
        accused: r.accused, challenger: r.challenger, loser: r.loser };
    };
    const endPayload = () => ({ k: 'end', matchId: match.matchId, winner: match.winner,
      scores: rules.publicState(match).scores });

    function stopFlow() {
      if (flow !== null) cancel(flow);
      flow = null;
    }
    function step(fn, ms) {
      stopFlow();
      flow = later(() => { flow = null; if (!disposed) fn(); }, ms);
    }

    function start() {
      if (disposed || !authority() || (match && match.phase !== 'ended') || lobbySeats().length < 2) return false;
      stopFlow();
      match = null;
      seats = lobbySeats();
      match = rules.create({ seatCount: seats.length, rng, matchId: 'm' + now().toString(36) + Math.floor(rng() * 1e6).toString(36) });
      ended = null;
      lastEmote.clear();
      rules.start(match);
      dealt();
      return true;
    }
    function dealt() {
      hand = rules.privateHand(match, 0).cards;
      for (const s of seats) sendHand(s.seat);
      publishState();
      emit('deal', match.round);
      step(() => { rules.beginPlay(match); nextTurn(); }, timing.deal);
    }

    const personalityFor = seat => ai.PERSONALITIES[(seat + 2) % 3];
    const decide = seat => ai.decideAction(rules.publicState(match), rules.privateHand(match, seat).cards,
      personalityFor(seat), rng);

    function scheduleTurn() {
      if (!match || match.phase !== 'playing') return;
      const seat = match.turn, turnId = match.turnId;
      if (seats[seat].ai) {
        const move = decide(seat);
        step(() => act(seat, move, turnId), move.delayMs);
      } else if (mode === 'host') {
        step(() => act(seat, decide(seat), turnId), timing.turn);
      } else stopFlow();
    }
    function nextTurn() {
      publishState();
      scheduleTurn();
    }

    // The single door for every move: a human's, a guest's or an AI's. The rules validate it.
    function act(seat, move, turnId) {
      if (!match) return false;
      const ok = move.action === 'liar' ? rules.callLiar(match, seat, turnId)
        : rules.play(match, seat, move.cardIds, turnId);
      if (!ok) return false;
      stopFlow();
      if (move.emoteId && seats[seat].ai) emote(seat, move.emoteId);
      if (seat === 0) hand = rules.privateHand(match, 0).cards;
      else sendHand(seat);
      if (move.action === 'liar') {
        publishState();
        hostSend(revealPayload());
        emit('reveal', reveal);
        step(spin, timing.reveal);
      } else nextTurn();
      return true;
    }
    function spin() {
      rules.beginRoulette(match);
      publishState();
      step(() => {
        const result = rules.pullTrigger(match, match.reveal.loser);
        pub = rules.publicState(match);
        shot = result;
        hostSend({ k: 'shot', matchId: match.matchId, ...result });
        publishState();
        emit('shot', result);
        if (result.live && result.seat === 0) postScore(match.matchId, pub.scores[0]);
        step(advance, timing.after);
      }, timing.trigger);
    }
    function advance() {
      rules.nextRound(match);
      if (match.phase !== 'ended') { dealt(); return; }
      publishState();
      ended = { winner: match.winner, scores: pub.scores };
      hostSend(endPayload());
      postScore(match.matchId, pub.scores[0]);
      emit('end', ended);
    }

    function emote(seat, id) {
      if (!ai.EMOTES.some(e => e.id === id)) return false;
      const t = now();
      if (t - (lastEmote.get(seat) ?? -Infinity) < timing.emote) return false;
      lastEmote.set(seat, t);
      hostSend({ k: 'emote', seat, id });
      emit('emote', { seat, id });
      return true;
    }

    // Free text: shown over the speaker's head. The host is the only relay.
    function chat(seat, text) {
      const line = cleanText(text), t = now();
      if (!line || t - (lastChat.get(seat) ?? -Infinity) < timing.chat) return false;
      lastChat.set(seat, t);
      hostSend({ k: 'chat', seat, text: line });
      options.onEvent?.('chat', { seat, text: line });
      return true;
    }
    // Alone at the table, a regular sometimes answers back.
    function maybeReply() {
      const awake = seats.filter(s => s.ai && (!match || match.alive[s.seat]));
      if (mode !== 'solo' || replyTimer !== null || !awake.length || rng() >= 0.6) return;
      const { seat } = awake[Math.floor(rng() * awake.length)];
      const lines = ai.CHAT_REPLIES[personalityFor(seat).id];
      const line = lines[Math.floor(rng() * lines.length)];
      replyTimer = later(() => { replyTimer = null; if (!disposed) chat(seat, line); }, 900 + Math.floor(rng() * 900));
    }

    // Gaze: the host keeps only the newest look per seat and sends them together, when there is room.
    function relayLook(seat, yaw, pitch) {
      looksDirty.set(seat, [seat, yaw, pitch]);
      if (lookTimer === null) lookTimer = later(flushLooks, Math.max(0, timing.looks - (now() - looksAt)));
    }
    function flushLooks() {
      lookTimer = null;
      if (disposed || mode !== 'host' || !online() || !ctx.peers.length) { looksDirty.clear(); return; }
      // Gaze yields to everything else, but chatter must not freeze heads: once per window it takes its place in the queue.
      const t = now(), starved = t - looksAt >= SEND_WINDOW;
      if (!starved && (queue.length || sentAt.filter(x => t - x < SEND_WINDOW).length >= SEND_MAX - 4)) {
        lookTimer = later(flushLooks, timing.looks);
        return;
      }
      looksAt = t;
      hostSend({ k: 'looks', l: [...looksDirty.values()] });
      looksDirty.clear();
    }
    function quiet() {
      if (lookTimer !== null) cancel(lookTimer);
      if (replyTimer !== null) cancel(replyTimer);
      lookTimer = replyTimer = null;
      looksDirty.clear();
      lastChat.clear();
      lastLookIn.clear();
      lookSent = { yaw: 0, pitch: 0, at: -Infinity };
      looksAt = -Infinity;
    }

    // A guest left (or closed the tavern): their regular takes over the seat, hand, shirt and mask.
    function vacate(peerId) {
      const wasListed = roster.delete(peerId);
      for (const s of seats) if (s.peerId === peerId) looksDirty.delete(s.seat);
      if (!match || match.phase === 'ended') {
        if (match) {
          seats = seats.map(s => (s.peerId === peerId ? { ...s, ai: true } : s));
          emit('lobby', seats);
        } else if (wasListed) publishLobby();
        return;
      }
      const s = seats.find(x => x.peerId === peerId && !x.ai);
      if (!s) return;
      s.ai = true;
      publishState();
      if (match.phase === 'playing' && match.turn === s.seat) scheduleTurn();
    }
    // A seated or returning guest asks for the table: give them exactly what is theirs.
    function welcome(peerId) {
      const s = match && seats.find(x => x.peerId === peerId);
      if (!match) { publishLobby(); return; }
      if (s) {
        const returned = s.ai;
        s.ai = false;
        sendHand(s.seat);
        publishState(returned ? undefined : peerId);
        if (returned && match.phase === 'playing' && match.turn === s.seat) scheduleTurn();
      } else publishState(peerId);                               // a late arrival watches
      if (match.reveal && (match.phase === 'reveal' || match.phase === 'roulette')) hostSend(revealPayload(), peerId);
      if (match.phase === 'ended') hostSend(endPayload(), peerId);
    }

    function fromGuest(msg, k) {
      if (msg.isHost !== false) return;
      const peer = ctx.peers.find(p => p.peerId === msg.from);
      if (!peer) return;
      const id = msg.from, p = msg.payload;
      if (k === 'hello') {
        const old = roster.get(id);
        const seated = match && seats.find(s => s.peerId === id);
        const mask = maskOr(p.mask, old?.mask || seated?.mask || MASKS[(roster.size + 1) % MASKS.length]);
        roster.set(id, {
          peerId: id, name: String(msg.name || peer.name || '朋友').slice(0, 24),
          shirt: msg.shirt || peer.shirt || '#e52521', mask: seated && match.phase !== 'ended' ? seated.mask : mask,
        });
        welcome(id);
        return;
      }
      if (k === 'bye') { vacate(id); return; }
      if (k === 'mask') {
        const guest = roster.get(id);
        if (!guest || !MASKS.includes(p.id) || (match && match.phase !== 'ended')) return;
        guest.mask = p.id;
        if (!match) publishLobby();
        return;
      }
      const s = seats.find(x => x.peerId === id && !x.ai);
      if (!s) return;
      if (k === 'chat') { chat(s.seat, p.text); return; }        // talking and looking work in the lobby too
      if (k === 'look') {
        const t = now();
        if (!Number.isFinite(p.yaw) || !Number.isFinite(p.pitch) || t - (lastLookIn.get(s.seat) ?? -Infinity) < 200) return;
        lastLookIn.set(s.seat, t);
        const yaw = bound(p.yaw, YAW_MAX), pitch = bound(p.pitch, PITCH_MAX);
        relayLook(s.seat, yaw, pitch);
        options.onEvent?.('look', { seat: s.seat, yaw, pitch });
        return;
      }
      if (!match) return;
      if (k === 'play') act(s.seat, { action: 'play', cardIds: p.cardIds }, p.turnId);
      else if (k === 'liar') act(s.seat, { action: 'liar' }, p.turnId);
      else if (k === 'emote') emote(s.seat, p.id);
    }

    // ------------------------------------------------------------ guest

    function fromHost(msg, k) {
      if (msg.isHost !== true || msg.from !== hostId || !HOST_KINDS.includes(k)) return;
      const p = msg.payload;
      if (!Number.isFinite(p.seq) || p.seq <= lastSeq) return;           // stale or replayed
      lastSeq = p.seq;
      lastHostAt = now();
      const back = hostGone;
      hostGone = false;
      if (k === 'lobby') {
        seats = p.seats;
        remoteAi = p.fillAi !== false;
        pub = reveal = shot = ended = null;
        hand = [];
        handRound = '';
        // The host may have reopened the table and not know us yet.
        if (mySeat() === null && now() - lastHelloAt >= timing.hello) hello();
        emit('lobby', seats);
      } else if (k === 'hand') {
        hand = p.cards;
        handRound = `${p.matchId}:${p.round}`;
        emit('hand', hand);
      } else if (k === 'state') {
        const { k: _k, seq: _seq, seats: list, ...state } = p;
        const round = `${state.matchId}:${state.round}`;
        if (!pub || `${pub.matchId}:${pub.round}` !== round) {
          reveal = shot = ended = null;
          if (handRound !== round) hand = [];
          emit('deal', state.round);
        }
        seats = list;
        pub = state;
        // A private hand went missing: ask again.
        const me = mySeat();
        if (me !== null && state.alive[me] && state.handCounts[me] !== hand.length && state.phase === 'playing'
          && now() - lastHelloAt >= timing.hello) hello();
        emit('state', pub);
      } else if (k === 'reveal') {
        reveal = { cards: p.cards, lied: p.lied, accused: p.accused, challenger: p.challenger, loser: p.loser };
        emit('reveal', reveal);
      } else if (k === 'shot') {
        shot = { seat: p.seat, live: p.live, k: p.k };
        emit('shot', shot);
        if (p.live && p.seat === mySeat() && pub) postScore(p.matchId, pub.scores[p.seat]);
      } else if (k === 'emote') {
        emit('emote', { seat: p.seat, id: p.id });
      } else if (k === 'chat') {
        const line = cleanText(p.text);
        if (line && Number.isInteger(p.seat) && p.seat >= 0 && p.seat < 4)
          options.onEvent?.('chat', { seat: p.seat, text: line });
      } else if (k === 'looks') {
        const me = mySeat();
        for (const entry of Array.isArray(p.l) ? p.l.slice(0, 4) : []) {
          const [seat, yaw, pitch] = Array.isArray(entry) ? entry : [];
          if (Number.isInteger(seat) && seat >= 0 && seat < 4 && seat !== me && Number.isFinite(yaw) && Number.isFinite(pitch))
            options.onEvent?.('look', { seat, yaw: bound(yaw, YAW_MAX), pitch: bound(pitch, PITCH_MAX) });
        }
      } else if (p.reason === 'host_left') {
        loseHost();
      } else {
        ended = { winner: p.winner, scores: p.scores };
        const me = mySeat();
        if (me !== null) postScore(p.matchId, p.scores[me]);
        emit('end', ended);
      }
      if (back && !hostGone) emit('host-back');
    }
    function loseHost() {
      if (hostGone) return;
      hostGone = true;
      emit('host-gone', '房主离席');
    }

    function postScore(matchId, value) {
      if (scored === matchId || !Number.isFinite(value)) return;
      scored = matchId;
      toParent('score', { value });
    }

    // ------------------------------------------------------------ modes and context

    function reset() {
      stopFlow();
      if (drain !== null) cancel(drain);
      drain = null;
      queue.length = 0;
      spoken.length = 0;
      rtcQueue.length = 0;
      if (rtcTimer !== null) cancel(rtcTimer);
      rtcTimer = null;
      quiet();
      remoteAi = true;
      match = pub = reveal = shot = ended = null;
      seats = [];
      hand = [];
      handRound = '';
      roster.clear();
      lastSeq = lastHostAt = 0;
      lastHelloAt = -Infinity;
      hostGone = false;
    }
    function enter(next) {
      reset();
      mode = next;
      if (mode === 'guest') { hello(); emit('lobby', seats); }
      else publishLobby();
    }
    function applyContext(net) {
      ctx = net && net.online && net.self && Array.isArray(net.peers) ? net : null;
      if (choseSolo) return;
      const wanted = !online() ? 'solo' : ctx.isHost ? 'host' : 'guest';
      if (mode === 'guest') {
        if (hostGone) return;
        if (!online() || !ctx.peers.some(p => p.peerId === hostId)) { if (hostId) loseHost(); return; }
      }
      if (wanted !== mode) {
        if (mode === 'host' && match) {              // the room dropped: keep playing against the regulars
          mode = 'solo';
          roster.clear();
          seats.forEach(s => { if (s.seat) s.ai = true; s.peerId = null; });
          if (match.phase === 'playing') scheduleTurn();
          emit('state', pub);
          return;
        }
        hostId = wanted === 'guest' ? ctx.hostId : null;
        enter(wanted);
        return;
      }
      if (mode === 'guest') { hostId = ctx.hostId; return; }
      if (mode === 'host') {
        const here = new Set(ctx.peers.map(p => p.peerId));
        const known = new Set([...roster.keys(), ...seats.filter(s => s.peerId && s.seat && !s.ai).map(s => s.peerId)]);
        for (const id of known) if (!here.has(id)) vacate(id);
        emit('net', ctx);
      }
    }

    function startSolo() {
      if (mode === 'guest') toHost({ k: 'bye' });
      else if (mode === 'host') hostSend({ k: 'end', reason: 'host_left' });
      if (drain !== null) flush();
      choseSolo = true;
      hostId = null;
      enter('solo');
      return start();
    }

    // Once a second: resend the table (host), or keep knocking and watch for silence (guest).
    function tick() {
      ticker = later(tick, 1000);
      const t = now();
      if (mode === 'host' && t - lastBeat >= timing.heartbeat) {
        lastBeat = t;
        if (match) hostSend(match.phase === 'ended' ? endPayload() : statePayload());
        else hostSend({ k: 'lobby', seats, fillAi: fillAi() });
      } else if (mode === 'guest' && !hostGone) {
        if (!lastHostAt && t - lastHelloAt >= timing.hello) hello();
        else if (lastHostAt && t - lastHostAt > timing.hostSilent) loseHost();
      }
    }

    // Feed every message from the parent window here (after checking event.source).
    function receive(data) {
      if (disposed || !data || data.v !== 1) return;
      if (data.type === 'init' && data.game === GAME) {
        selfName = String(data.selfName || selfName).slice(0, 24);
        selfShirt = data.selfShirt || selfShirt;
        applyContext(data.net);
        if (mode !== 'guest' && !match) publishLobby();
        emit('init', { muted: !!data.muted, reducedMotion: !!data.reducedMotion });
      } else if (data.type === 'net_ctx') {
        applyContext(data.net);
      } else if (data.type === 'table_recv') {
        const msg = data.msg;
        if (!msg || msg.game !== GAME || !msg.payload || !online()) return;
        const k = msg.payload.k;
        if (k === 'rtc') {                                   // only friends seated at this table
          if (mode !== 'solo' && seats.some(s => !s.ai && s.peerId === msg.from) && ctx.peers.some(p => p.peerId === msg.from))
            options.onEvent?.('rtc', { from: msg.from, msg: msg.payload });
          return;
        }
        if (mode === 'host') fromGuest(msg, k);
        else if (mode === 'guest') fromHost(msg, k);
      }
    }

    function view() {
      const me = mySeat();
      const turn = !!pub && me !== null && pub.phase === 'playing' && pub.turn === me && !hostGone;
      const seatCount = Math.max(2, seats.length || 4);
      return {
        selfId: selfId(), mode, online: online(), hostGone, mySeat: me, mask: myMask, phase: pub ? pub.phase : 'lobby',
        seatCount, fillAi: fillAi(), canStart: mode !== 'host' || wantAi || roster.size > 0,
        seats: seats.map(s => ({ ...s, local: toLocalSeat(s.seat, me, seatCount) })),
        state: pub, hand: hand.slice(), reveal, shot, ended,
        canPlay: turn && !pub.mustCall && hand.length > 0,
        canCall: turn && !!pub.lastPlay && pub.lastPlay.seat !== me,
        mustCall: turn && pub.mustCall,
      };
    }

    function move(action, cardIds) {
      const me = mySeat();
      if (me === null || !pub || hostGone) return false;
      if (authority()) return act(me, { action, cardIds }, pub.turnId);
      if (pub.phase !== 'playing' || pub.turn !== me) return false;
      toHost(action === 'liar' ? { k: 'liar', turnId: pub.turnId } : { k: 'play', cardIds, turnId: pub.turnId });
      return true;
    }

    function setMask(id) {
      if (!MASKS.includes(id) || (pub && pub.phase !== 'ended')) return false;
      myMask = id;
      if (mode === 'guest') toHost({ k: 'mask', id });
      else if (!match) publishLobby();
      else { if (seats[0]) seats[0].mask = id; emit('lobby', seats); }
      return true;
    }

    function dispose() {
      disposed = true;
      stopFlow();
      quiet();
      if (rtcTimer !== null) cancel(rtcTimer);
      rtcQueue.length = 0;
      if (ticker !== null) cancel(ticker);
      if (drain !== null) cancel(drain);
      ticker = drain = null;
    }
    // Leave the table: tell the others, then ask the house to close the player.
    function exit() {
      if (disposed) return;
      if (mode === 'guest') toHost({ k: 'bye' });
      else if (mode === 'host' && online() && ctx.peers.length)
        transmit({ k: 'end', reason: 'host_left', seq: (seq = Math.max(seq + 1, now())) });
      toParent('exit');
      dispose();
    }

    ticker = later(tick, 1000);
    return Object.freeze({
      receive, view, start, startSolo, setMask, exit, dispose,
      ready: () => toParent('ready'),                 // call after the first 3D frame has rendered
      play: cardIds => move('play', cardIds),
      setFillAi(on) {                                   // host only, between matches
        if (mode !== 'host' || (match && match.phase !== 'ended')) return false;
        wantAi = !!on;
        if (!match) publishLobby();
        else emit('lobby', seats);
        return true;
      },
      sendChat(text) {
        const me = mySeat(), line = cleanText(text);
        if (disposed || me === null || !line || hostGone) return false;
        if (authority()) {
          if (!chat(me, line)) return false;
          maybeReply();
          return true;
        }
        const t = now();
        if (t - (lastChat.get('me') ?? -Infinity) < timing.chat || !room(9)) return false;
        lastChat.set('me', t);
        toHost({ k: 'chat', text: line });
        return true;
      },
      sendRtc(to, payload) {
        if (disposed || mode === 'solo' || !online() || payload?.k !== 'rtc' || rtcQueue.length >= 64
          || !ctx.peers.some(p => p.peerId === to)) return false;
        if (payload.kind === 'bye') { transmit(payload, to); return true; }       // we may be gone next tick
        rtcQueue.push([payload, to]);
        if (rtcTimer === null) drainRtc();
        return true;
      },
      // Where this player is looking (radians, + is their own left / down). Cheap to call every frame.
      sendLook(yaw, pitch) {
        if (disposed || mode === 'solo' || hostGone || !Number.isFinite(yaw) || !Number.isFinite(pitch)) return false;
        const t = now();
        if (t - lookSent.at < timing.look) return false;
        const y = bound(yaw, YAW_MAX), p = bound(pitch, PITCH_MAX);
        if (Math.hypot(y - lookSent.yaw, p - lookSent.pitch) <= LOOK_DELTA) return false;
        const me = mySeat();
        if (me === null) return false;
        if (mode === 'guest' && !room(6)) return false;
        lookSent = { yaw: y, pitch: p, at: t };
        if (mode === 'host') relayLook(me, y, p);
        else toHost({ k: 'look', yaw: y, pitch: p });
        return true;
      },
      callLiar: () => move('liar'),
      sendEmote(id) {
        const me = mySeat();
        if (me === null) return false;
        if (authority()) return emote(me, id);
        const t = now();
        if (t - (lastEmote.get('me') ?? -Infinity) < timing.emote || !room(9)) return false;
        lastEmote.set('me', t);
        toHost({ k: 'emote', id });
        return true;
      },
    });
  }

  globalThis.TavernNet = Object.freeze({ GAME, MASKS, TIMING, toLocalSeat, create });
})();
