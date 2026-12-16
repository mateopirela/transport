import {
  Camera,
  GeoJSONSource,
  Layer,
  LogManager,
  Map,
  TransformRequestManager,
  type MapRef,
} from '@maplibre/maplibre-react-native';
import { memo, useRef, useState, type ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';

import { AMAZON_MAPS, amazonMapStyle, MAP_PADDING } from '../lib/maps';
import { useTheme } from '../theme';
import type { StreetMapProps } from './street-map';

// What the key of the map is restricted to: without these headers Amazon
// Location refuses the tiles. They go to its maps host only.
for (const [name, value] of Object.entries(AMAZON_MAPS.headers)) {
  TransformRequestManager.addHeader({ id: name, match: AMAZON_MAPS.match, name, value });
}
// MapLibre logs each failed tile with its URL, which carries the key, and the
// console reaches Sentry. A map that fails is told by what it draws instead.
LogManager.onLog(() => true);

const NOT_OURS = ['!', ['has', 'shape']] as ['!', ['has', string]];

/**
 * MapLibre with the streets of Amazon Location (X11) and the shapes of the
 * trips on top. A refused key still gets the style and draws an empty map
 * without an error, so after a complete drawing it looks for something of the
 * map itself, until it finds it: a person may later move to an empty place.
 */
function AndroidStreetMap({ shapes, interactive, onStreets }: StreetMapProps) {
  const { theme } = useTheme();
  const map = useRef<MapRef>(null);
  // Full screen, the view is the person's: a new position does not move it.
  const [opened] = useState(shapes.bounds);
  const seenIn = useRef<typeof theme | null>(null);
  const look = () => {
    if (seenIn.current === theme) return;
    map.current
      ?.queryRenderedFeatures({ filter: NOT_OURS })
      .then((found) => {
        if (found.length === 0) return;
        seenIn.current = theme;
        onStreets(true);
      })
      // The map left the screen while it was asked.
      .catch(() => undefined);
  };
  return (
    // TripMap says what the map shows; MapLibre would read its own words in English.
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents={interactive ? 'auto' : 'none'}
      importantForAccessibility="no-hide-descendants"
    >
      <Map
        ref={map}
        style={StyleSheet.absoluteFill}
        mapStyle={amazonMapStyle(theme)}
        // A texture respects the rounded corners of the group and scrolls with it.
        androidView="texture"
        dragPan={interactive}
        touchZoom={interactive}
        touchRotate={false}
        touchPitch={false}
        compass={false}
        logo={false}
        // Always written in full over the map (TripMap), not behind a button.
        attribution={false}
        onDidFinishRenderingMapFully={look}
        onDidFailLoadingMap={() => {
          seenIn.current = null;
          onStreets(false);
        }}
      >
        <Camera bounds={interactive ? opened : shapes.bounds} padding={MAP_PADDING} duration={0} />
        <GeoJSONSource id="trips" data={shapes.data}>
          <Layer
            id="trips-empty-leg"
            type="line"
            filter={['==', ['get', 'shape'], 'empty']}
            paint={{
              'line-color': ['get', 'color'],
              'line-width': ['get', 'width'],
              'line-dasharray': [2, 2],
            }}
          />
          <Layer
            id="trips-lines"
            type="line"
            filter={['==', ['get', 'shape'], 'line']}
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{ 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] }}
          />
          <Layer
            id="trips-dots"
            type="circle"
            filter={['==', ['get', 'shape'], 'dot']}
            paint={{
              'circle-color': ['get', 'color'],
              'circle-radius': ['get', 'radius'],
              'circle-stroke-color': ['get', 'outline'],
              'circle-stroke-width': 2,
            }}
          />
          <Layer
            id="trips-numbers"
            type="symbol"
            filter={['has', 'number']}
            layout={{
              'text-field': ['get', 'number'],
              'text-font': ['Amazon Ember Bold,Noto Sans Bold'],
              'text-size': 12,
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            }}
            paint={{ 'text-color': ['get', 'outline'] }}
          />
        </GeoJSONSource>
      </Map>
    </View>
  );
}

/**
 * Screens give new arrays on each render (a key typed in a form, a reload):
 * the native map is touched only when what it draws changes. The colours are
 * part of the shapes, so another theme is another drawing.
 */
export const StreetMap: ComponentType<StreetMapProps> | null = memo(
  AndroidStreetMap,
  (a, b) => JSON.stringify(a.shapes) === JSON.stringify(b.shapes),
);
