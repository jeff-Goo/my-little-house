/* The map registry. An entry is plain data plus, for a playable map, `geometry()` (collision, spawns, sites,
   callouts) used by the lobby card and the briefing. No DOM. */
(() => {
  'use strict';
  const entry = data => Object.freeze({ locked: false, tags: Object.freeze([]), geometry: null, ...data });
  const LIST = Object.freeze([
    entry({ id: 'sandtown', name: '正午砂城', desc: '砂岩小城的正午：A 穹顶、蓝拱中路、B 洞光束。',
      tags: Object.freeze(['爆破', '两个包点', '中路狙击线']), geometry: () => globalThis.ArenaMap }),
    entry({ id: 'harbor', name: '海港集装箱 · 即将开放', desc: '吊机与集装箱之间的近距离交火。', tags: Object.freeze(['扩展地图']), locked: true }),
    entry({ id: 'frost', name: '极地核电 · 即将开放', desc: '风雪中的冷却塔与长走廊。', tags: Object.freeze(['扩展地图']), locked: true }),
  ]);
  const UNKNOWN = '请更新小屋';
  const get = id => LIST.find(m => m.id === id) || null;
  const playable = id => { const m = get(id); return !!m && !m.locked; };
  const nameOf = id => get(id)?.name || UNKNOWN;

  // Floor plan of a map on a 2D canvas: the silhouette shown on cards and in the briefing.
  function drawMini(canvas, id, color = 'rgba(232,202,150,.9)') {
    const map = get(id)?.geometry?.(), g = canvas.getContext('2d');
    if (!g) return false;
    g.clearRect(0, 0, canvas.width, canvas.height);
    if (!map) return false;
    const k = Math.min(canvas.width / map.W, canvas.height / map.D), ox = (canvas.width - map.W * k) / 2, oz = (canvas.height - map.D * k) / 2;
    g.fillStyle = color;
    for (const r of map.FLOORS) g.fillRect(ox + (r.x0 - map.X0) * k, oz + (r.z0 - map.Z0) * k, (r.x1 - r.x0) * k + .5, (r.z1 - r.z0) * k + .5);
    g.fillStyle = 'rgba(232,96,60,.95)';
    g.font = 'bold 13px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [name, [x0, x1, z0, z1]] of Object.entries(map.PLANT)) g.fillText(name, ox + ((x0 + x1) / 2 - map.X0) * k, oz + ((z0 + z1) / 2 - map.Z0) * k);
    return true;
  }

  globalThis.ArenaMaps = Object.freeze({ LIST, UNKNOWN, DEFAULT: 'sandtown', get, playable, nameOf, drawMini });
})();
