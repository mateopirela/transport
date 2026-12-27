/**
 * react-native-maps for the kit's tests: the map, its markers and its lines
 * are host elements whose props the tests read (the route drawn, the provider).
 */
import { createElement, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };

function host(name: string) {
  function Host(props: Props) {
    return createElement(name, props);
  }
  Host.displayName = name;
  return Host;
}

export default host('MapView');
export const Marker = host('Marker');
export const Polyline = host('Polyline');
export const PROVIDER_GOOGLE = 'google';
export const PROVIDER_DEFAULT = undefined;
