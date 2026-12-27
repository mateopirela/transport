import {
  addGoogleMapsAppDelegateImport,
  addGoogleMapsAppDelegateInit,
} from 'react-native-maps/plugin/build/ios';
import { describe, expect, it } from 'vitest';

import { expo57AppDelegate as template } from './__fixtures__/app-delegate-expo57.ts';
import { adoptSceneLifecycleInAppDelegate } from './with-ios-scene-lifecycle.ts';

// The config plugin of react-native-maps (T3, D31-E1) edits the same
// AppDelegate as our scene life cycle plugin when the build has an iOS Google
// Maps key (app.config.ts). No such key exists yet, so nothing exercises the
// two together in a build: this does, in both orders, so the day the key
// arrives the native build does not fail on a missing anchor.
const KEY = 'test-key-not-a-real-one';

function withGoogleMaps(appDelegate: string): string {
  const imported = addGoogleMapsAppDelegateImport(appDelegate).contents;
  return addGoogleMapsAppDelegateInit(imported, KEY).contents;
}

describe('react-native-maps with the scene life cycle AppDelegate', () => {
  it('provides the key before the app finishes launching, after our plugin ran', () => {
    const out = withGoogleMaps(adoptSceneLifecycleInAppDelegate(template));
    expect(out).toContain('import GoogleMaps');
    expect(out).toContain(`GMSServices.provideAPIKey("${KEY}")`);
    expect(out.indexOf('GMSServices.provideAPIKey')).toBeLessThan(
      out.indexOf('return super.application(application, didFinishLaunchingWithOptions'),
    );
    expect(out).toContain('class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {');
  });

  it('leaves our plugin what it needs when it runs first', () => {
    const out = adoptSceneLifecycleInAppDelegate(withGoogleMaps(template));
    expect(out).toContain(`GMSServices.provideAPIKey("${KEY}")`);
    expect(out).toContain('class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {');
    expect(out).not.toContain('UIScreen');
  });
});
