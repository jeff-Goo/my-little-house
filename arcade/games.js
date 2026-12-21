// The arcade's game list. Each entry becomes one machine in the 3D room.
// Every external game is mirrored into ./games/<id>/ so it loads cleanly under
// file://, https://.../arcade/, and the standalone macOS HouseDesktop.app.
'use strict';

const GAMES = [
  { id: 'blockshift', title: 'BLOCKSHIFT', subtitle: '极光方块 · 连消充能', url: './games/blockshift/index.html',
    color: '#7047EB', accent: '#55F6EE', icon: '🔷' },
  { id: 'bubble', title: 'Bubble Rush', subtitle: '泡泡冲击 · 8关连消', url: './games/bubble/index.html',
    color: '#FF4F9A', accent: '#62F5FF', icon: '🫧' },
  { id: 'midmaze', title: 'MIDNIGHT MAZE', subtitle: '午夜迷城 · 四鬼追逐', url: './games/midmaze/index.html',
    color: '#253BB8', accent: '#FFD84A', icon: '🌙' },
  { id: 'snake', title: 'Lotus Loop', subtitle: '荷塘贪吃蛇 · C 自动', url: './games/snake/index.html',
    color: '#46D6A4', accent: '#FF705F', icon: '🐍' },
  { id: 'nova', title: 'NOVA DRIFT', subtitle: '星尘突围 · 矢量太空', url: './games/nova/index.html',
    color: '#144D65', accent: '#66FFE0', icon: '🚀' },
  { id: 'hop', title: 'Ravel Run', subtitle: '织时快跑 · 1–3 关', url: './games/mario/index.html',
    color: '#FF654A', accent: '#62E5ED', icon: '✨' },
  { id: 'voltage', title: 'VOLTAGE PINBALL', subtitle: '雷霆弹球 · 三球风暴', url: './games/voltage/index.html',
    color: '#C42C64', accent: '#FFCF59', icon: '⚡' },
  { id: 'beat', title: 'BEAT CIRCUIT', subtitle: '节拍回路 · 四轨音游', url: './games/beat/index.html',
    color: '#A62BE5', accent: '#FF69BB', icon: '🎵' },
  { id: 'starcatch', title: '团子接星星', subtitle: '接星星与小鱼干', url: '#starcatch',
    color: '#9B79EF', accent: '#FFDA76', icon: '🐱', builtin: 'starcatch' },
  { id: 'guess', title: 'Guess It', subtitle: '猜数字 1–100', url: './games/guess/index.html',
    color: '#E09B2D', accent: '#9DF5D6', icon: '🔢' },
  { id: 'sunset', title: 'SUNSET RUSH', subtitle: '落日狂飙 · 海岸漂移', url: './games/sunset/index.html',
    color: '#FF653D', accent: '#49DEF9', icon: '🌅' },
  { id: 'gc', title: 'Garbage GC', subtitle: '标记清除可视化', url: './games/gc/index.html',
    color: '#DE554B', accent: '#FFD27A', icon: '🤖' },
];
