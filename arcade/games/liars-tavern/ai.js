/* Tavern regulars. They see their own hand and the public state, nothing else. */
(() => {
  'use strict';
  const EMOTES = Object.freeze([
    ['truth', '绝对真牌'], ['eyes', '眼神飘了'], ['blink', '别眨眼'], ['gamble', '赌命了'], ['lol', '笑死'],
  ].map(([id, text]) => Object.freeze({ id, text })));

  // bluff: chance to lie with a true card in hand. nerve: how readily they call.
  // counting: how much the card odds sway them. bigPlay: extra suspicion of three cards.
  const person = (id, name, mask, shirt, traits, emotes, lines) => Object.freeze({
    id, name, mask, shirt, ...traits, emotes: Object.freeze(emotes), lines: Object.freeze(lines),
  });
  const PERSONALITIES = Object.freeze([
    person('fox', '狐狸夫人', 'fox', '#8e4a6b',
      { bluff: 0.34, nerve: 0.08, counting: 0.55, bigPlay: 0.04, most: 3 }, ['truth', 'blink', 'lol'],
      { play: ['亲爱的，信我一次嘛。', '这手牌，漂亮得很。'], liar: ['哎呀，尾巴露出来啦。', '你的眼神在撒谎哦。'] }),
    person('captain', '老船长', 'wolf', '#2e6b62',
      { bluff: 0.12, nerve: -0.06, counting: 0.75, bigPlay: 0.26, most: 2 }, ['eyes', 'blink'],
      { play: ['慢慢来，风还没变。', '稳着点。'], liar: ['三张？当我没见过大浪？', '翻开瞧瞧。'] }),
    person('crow', '乌鸦医生', 'crow', '#3b4e7a',
      { bluff: 0.2, nerve: 0, counting: 1, bigPlay: 0.08, most: 2 }, ['eyes', 'gamble'],
      { play: ['概率站在我这边。', '请记录在案。'], liar: ['数量对不上。', '根据计算，你在说谎。'] }),
  ]);

  // Short in-character answers when you talk to the table on your own.
  const CHAT_REPLIES = Object.freeze({
    fox: Object.freeze(['嘴这么甜，牌一定很苦吧？', '我可全听见了哦。', '别急嘛，夜还长。', '你猜我信不信？']),
    captain: Object.freeze(['话多的水手先落水。', '嗯……风向变了。', '少说两句，多看牌。', '这话我记下了。']),
    crow: Object.freeze(['语速偏快，可疑。', '已记录在案。', '你的脉搏出卖了你。', '有趣的样本。']),
  });

  const good = (card, rank) => card.rank === rank || card.rank === 'JOKER';

  // Chance that `count` unseen cards are all true, drawn at random from what this hand cannot see.
  function honestOdds(count, held, handSize) {
    let pool = 20 - handSize, goods = 8 - held, p = 1;
    for (let i = 0; i < count; i++, pool--, goods--) p *= Math.max(0, goods) / pool;
    return p;
  }

  function callChance(pub, hand, who) {
    const { count } = pub.lastPlay;
    const held = hand.filter(c => good(c, pub.tableRank)).length;
    if (count > 8 - held) return 1;                        // impossible: there are not that many
    // Players lie less than a random draw would, so the card odds are only part of the picture.
    const doubt = (1 - honestOdds(count, held, hand.length)) * 0.45 * who.counting;
    const crowded = Math.max(0, (pub.pileCount || 0) - 4) * 0.06;
    const big = count === 3 ? who.bigPlay : 0;
    return Math.max(0.02, Math.min(0.95, doubt + crowded + big + who.nerve - 0.04 + held * 0.03));
  }

  function decideAction(pub, ownHand, personality, rng = Math.random) {
    const who = personality || PERSONALITIES[0];
    const delayMs = 850 + Math.floor(rng() * 901);
    const finish = out => {
      if (rng() < 0.18) out.emoteId = who.emotes[Math.floor(rng() * who.emotes.length)];
      return { ...out, delayMs };
    };
    const canCall = !!pub.lastPlay && pub.lastPlay.seat !== pub.turn;
    if (canCall && (pub.mustCall || !ownHand.length || rng() < callChance(pub, ownHand, who)))
      return finish({ action: 'liar' });

    const truths = ownHand.filter(c => good(c, pub.tableRank));
    const lies = ownHand.filter(c => !good(c, pub.tableRank));
    truths.sort((a, b) => (a.rank === 'JOKER') - (b.rank === 'JOKER'));      // keep jokers back
    const bluff = !truths.length || (lies.length && rng() < who.bluff);
    const from = bluff ? lies : truths;
    const most = Math.min(who.most, from.length);
    const cards = from.slice(0, 1 + Math.floor(rng() * most));
    // A bold player sometimes tucks one false card in among the true ones.
    if (!bluff && lies.length && cards.length < 3 && rng() < who.bluff * 0.4) cards.push(lies[0]);
    return finish({ action: 'play', cardIds: cards.map(c => c.id) });
  }

  globalThis.TavernAI = Object.freeze({ PERSONALITIES, EMOTES, CHAT_REPLIES, callChance, decideAction });
})();
