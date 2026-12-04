/**
 * expo-constants for the kit's tests: a build without Google Maps keys, which
 * on the stubbed iPhone draws its maps with the phone's own provider.
 */
export default { expoConfig: { extra: { googleMaps: { ios: false, android: false } } } };
