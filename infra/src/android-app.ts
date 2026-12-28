/**
 * The Android app the map key answers to (X11): its package and the SHA-1 of
 * the certificate EAS signs its builds with. Both are public: they travel in
 * every APK. The app sends the same values (apps/mobile/src/lib/maps.ts, whose
 * test compares them). A new signing certificate changes both places.
 */
export const ANDROID_APP = {
  package: 'mx.transport.app',
  certificateFingerprint: 'F9:EC:89:1C:CF:48:BE:7D:1A:84:6F:9D:A7:A1:9D:4E:9A:83:86:C9',
} as const;
