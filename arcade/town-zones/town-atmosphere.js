// Sunset Atmosphere: intentionally empty. The sky already supplies the mountains, and
// each district carries its own lamps; the zone stays registered so the registry is stable.
(function () {
  'use strict';

  if (typeof houseTownZones !== 'undefined' && houseTownZones && typeof houseTownZones.registerZone === 'function') {
    houseTownZones.registerZone({
      id: 'town-atmosphere',
      ambient: true,
      title: { en: 'Sunset Atmosphere', zh: '晚霞氛围' },
      bounds: { x0: -95, x1: 95, z0: 18, z1: 122 },
      staticItems: function () { return []; },
      buildMeshes: function () { return {}; },
      drawLive: function () {},
      blocks: function () { return false; },
      elevation: function () { return null; }
    });
  }
})();
