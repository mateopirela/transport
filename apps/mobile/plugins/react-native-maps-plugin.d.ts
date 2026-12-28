// The config plugin of react-native-maps ships as JavaScript without types.
// Only what plugins/maps-plugin.test.ts reads of it.
declare module 'react-native-maps/plugin/build/ios' {
  interface MergeResults {
    contents: string;
    didClear: boolean;
    didMerge: boolean;
  }
  export function addGoogleMapsAppDelegateImport(src: string): MergeResults;
  export function addGoogleMapsAppDelegateInit(src: string, apiKey: string): MergeResults;
}
