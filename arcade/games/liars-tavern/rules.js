/* 骗子酒馆 rules. Pure and deterministic under a seeded rng; no DOM, timers or storage. */
(() => {
  'use strict';
  const SEATS = 4, HAND = 5, CHAMBERS = 6;
  const TABLE_RANKS = Object.freeze(['Q', 'K', 'A']);

  // mulberry32: a small seeded generator for replays and tests.
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const deck = () => [...'QQQQQQKKKKKKAAAAAA'].concat('JOKER', 'JOKER').map((rank, i) => ({ id: 'c' + i, rank }));
  const copy = c => ({ id: c.id, rank: c.rank });
  const matches = (card, tableRank) => card.rank === tableRank || card.rank === 'JOKER';

  function create({ seatCount, players = SEATS, rng: random = Math.random, matchId = 'm1' } = {}) {
    const n = Math.max(2, Math.min(SEATS, (seatCount ?? players) | 0));
    const fill = v => Array.from({ length: n }, () => v);
    return {
      rng: random, matchId, phase: 'lobby', round: 0, turnId: 0, turn: 0, starter: -1, tableRank: null,
      alive: fill(true), hands: fill(null).map(() => []), chambers: fill(0),
      bullets: fill(0).map(() => Math.floor(random() * CHAMBERS)),     // once per match, never reshuffled
      rounds: fill(0), calls: fill(0),
      pileCount: 0, lastPlay: null, reveal: null, shot: null, winner: null,
    };
  }

  const aliveSeats = s => s.alive.map((a, i) => (a ? i : -1)).filter(i => i >= 0);
  // The next seat after `from` (never `from` itself) that passes, or -1.
  function after(s, from, ok) {
    const n = s.alive.length;
    for (let i = 1; i < n; i++) { const t = (from + i + n) % n; if (ok(t)) return t; }
    return -1;
  }

  function deal(s) {
    const cards = deck();
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(s.rng() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    s.round++;
    s.turnId++;
    s.tableRank = TABLE_RANKS[Math.floor(s.rng() * TABLE_RANKS.length)];
    s.hands = s.alive.map(a => (a ? cards.splice(0, HAND) : []));
    s.pileCount = 0;
    s.lastPlay = s.reveal = s.shot = null;
    s.starter = after(s, s.starter, t => s.alive[t]);
    s.turn = s.starter;
    s.phase = 'dealing';
  }
  function start(s) {
    if (s.phase !== 'lobby') return false;
    deal(s);
    return true;
  }
  function beginPlay(s) {
    if (s.phase !== 'dealing') return false;
    s.phase = 'playing';
    return true;
  }

  // Nobody else holds cards, or this seat has none: the only move left is to call.
  function mustCallLiar(s, seat) {
    if (s.phase !== 'playing' || seat !== s.turn || !s.lastPlay) return false;
    return !s.hands[seat].length || !s.hands.some((h, i) => i !== seat && s.alive[i] && h.length);
  }
  const acting = (s, seat, turnId) => s.phase === 'playing' && seat === s.turn && turnId === s.turnId && s.alive[seat];

  function play(s, seat, cardIds, turnId) {
    if (!acting(s, seat, turnId) || mustCallLiar(s, seat) || !Array.isArray(cardIds)
      || cardIds.length < 1 || cardIds.length > 3 || new Set(cardIds).size !== cardIds.length) return false;
    const hand = s.hands[seat];
    const cards = cardIds.map(id => hand.find(c => c.id === id));
    if (cards.some(c => !c)) return false;
    s.hands[seat] = hand.filter(c => !cardIds.includes(c.id));
    s.lastPlay = { seat, count: cards.length, cards };
    s.pileCount += cards.length;
    let next = after(s, seat, t => s.alive[t] && s.hands[t].length > 0);
    if (next < 0) next = after(s, seat, t => s.alive[t]);
    s.turn = next;
    s.turnId++;
    return true;
  }

  function callLiar(s, seat, turnId) {
    if (!acting(s, seat, turnId) || !s.lastPlay || s.lastPlay.seat === seat) return false;
    const { cards, seat: accused } = s.lastPlay;
    const lied = !cards.every(c => matches(c, s.tableRank));
    if (lied) s.calls[seat]++;
    s.reveal = { cards: cards.map(copy), lied, accused, challenger: seat, loser: lied ? accused : seat };
    s.turn = s.reveal.loser;
    s.turnId++;
    s.phase = 'reveal';
    return true;
  }

  function beginRoulette(s) {
    if (s.phase !== 'reveal') return false;
    s.phase = 'roulette';
    return true;
  }

  // One bullet per player in six chambers; each pull advances that player's own cylinder.
  function pullTrigger(s, seat) {
    if ((s.phase !== 'reveal' && s.phase !== 'roulette') || s.shot || !s.reveal || s.reveal.loser !== seat) return null;
    const k = s.chambers[seat];
    s.chambers[seat] = k + 1;
    const live = k === s.bullets[seat];
    if (live) s.alive[seat] = false;
    s.phase = 'roulette';
    s.shot = { seat, live, k };
    return { ...s.shot };
  }

  function nextRound(s) {
    if (s.phase !== 'roulette' || !s.shot) return false;
    for (const i of aliveSeats(s)) s.rounds[i]++;
    const left = aliveSeats(s);
    if (left.length <= 1) {
      s.winner = left.length ? left[0] : null;
      s.phase = 'ended';
      return true;
    }
    deal(s);
    return true;
  }

  const score = (s, seat) => 100 + s.rounds[seat] * 25 + s.calls[seat] * 30;

  // Everything the whole table may know. Hands, face-down cards and bullets are never included.
  function publicState(s) {
    const shown = s.reveal && s.phase !== 'playing' && s.phase !== 'dealing';
    return {
      matchId: s.matchId, round: s.round, phase: s.phase, turnId: s.turnId, turn: s.turn,
      tableRank: s.tableRank, pileCount: s.pileCount,
      handCounts: s.hands.map(h => h.length), chambers: s.chambers.slice(), alive: s.alive.slice(),
      scores: s.alive.map((_, i) => score(s, i)),
      lastPlay: s.lastPlay ? { seat: s.lastPlay.seat, count: s.lastPlay.count } : null,
      mustCall: mustCallLiar(s, s.turn), winner: s.winner,
      reveal: shown ? { ...s.reveal, cards: s.reveal.cards.map(copy) } : null,
      shot: s.shot ? { ...s.shot } : null,
    };
  }
  const privateHand = (s, seat) => ({ matchId: s.matchId, round: s.round, cards: (s.hands[seat] || []).map(copy) });

  globalThis.TavernRules = Object.freeze({
    SEATS, HAND, CHAMBERS, TABLE_RANKS, rng, deck, matches, create, start, beginPlay, play, callLiar,
    mustCallLiar, beginRoulette, pullTrigger, nextRound, score, publicState, privateHand,
  });
})();
