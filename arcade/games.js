// The arcade's game list. Each entry becomes one machine in the 3D room.
// To add a game: put it in its own folder next to this one, then add an entry.
//
//   { title: 'Snake', subtitle: 'eat and grow', url: '../snake/index.html',
//     color: '#2fae3e', icon: '🐍' },
//
// Inside your game, this makes the Esc key return to the room (optional):
//   addEventListener('keydown', e => {
//     if (e.key === 'Escape') parent.postMessage('arcade:exit', '*');
//   });
'use strict';

const GAMES = [
  { title: 'Green Hills', subtitle: 'Mario level 1', url: '../mario/index.html?level=1',
    color: '#3fb34f', icon: '🍄' },
  { title: 'Hollow Cave', subtitle: 'Mario level 2', url: '../mario/index.html?level=2',
    color: '#3f6fd8', icon: '💎' },
  { title: 'Sky Islands', subtitle: 'Mario level 3', url: '../mario/index.html?level=3',
    color: '#c0569b', icon: '⭐' },
  { title: 'Snake', subtitle: 'C: Claude mode', url: '../snake/index.html',
    color: '#1f9e8a', icon: '🐍' },
  { title: 'Garbage GC', subtitle: 'free the heap', url: '../Garbage%20Collector.html',
    color: '#c8341f', icon: '🤖' },
  { title: 'Guess It', subtitle: '1 to 100', url: '../guess/index.html',
    color: '#d58a12', icon: '🔢' },
  { title: '团子接星星', subtitle: '接星星和鱼干', url: '#starcatch',
    color: '#8a4be0', icon: '🐱', builtin: 'starcatch' },
];
