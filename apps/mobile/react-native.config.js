// MapLibre draws only the Android map (X11): iPhone keeps Apple's maps, so its
// build does not link MapLibre nor grow with it. components/street-map.tsx is
// the matching rule for the JavaScript.
module.exports = {
  dependencies: {
    '@maplibre/maplibre-react-native': { platforms: { ios: null } },
  },
};
