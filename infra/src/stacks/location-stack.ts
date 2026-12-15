import { CfnOutput, Stack, type StackProps } from 'aws-cdk-lib';
import * as location from 'aws-cdk-lib/aws-location';
import type { Construct } from 'constructs';
import type { Stage, StageConfig } from '../config.js';
import { AMPLIFY_WEB_ORIGINS } from '../web-origins.js';
import type { StackFactory } from './types.js';

// Amazon Location Service (AWS2, docs/plan-aws.md §8): the API keys of the
// maps, places and truck routes. Amazon Location v2 needs no map, place
// index nor route calculator resources: the keys name the provider's
// resources (`provider/default`) and only the actions each client uses.
//
// The keys are created here; their values never are in the repo nor in an
// output. `docs/release.md` §7.6 says how to read them (DescribeKey) and
// where each one goes: the web key in the hosting's environment
// (NEXT_PUBLIC_AWS_LOCATION_API_KEY) and the server key in the secrets of the
// Edge Function `trip-route-path` (AWS_LOCATION_API_KEY).
//
// The app has no key: it draws with react-native-maps (its own provider),
// its trace comes from the server (trip_routes.path_polyline) and it has no
// place search. A key compiled into the binary would only be exposure.

/**
 * Where the web key may be used from (HTTP Referer, at most 5): the web on
 * Amplify of the account (AWS16), plus the local web of the developers in
 * staging and the web of today (Vercel) in production.
 */
export const WEB_REFERERS: Record<Stage, readonly string[]> = {
  staging: [
    'http://localhost:3020/*',
    'http://127.0.0.1:3020/*',
    `${AMPLIFY_WEB_ORIGINS.staging}/*`,
  ],
  production: ['https://transport-five-delta.vercel.app/*', `${AMPLIFY_WEB_ORIGINS.production}/*`],
};

/** The web draws maps (tiles of the style) and searches places for the load form. */
export const WEB_KEY_ACTIONS = [
  'geo-maps:GetTile',
  'geo-places:Autocomplete',
  'geo-places:GetPlace',
] as const;

/** The server only asks for the truck's route (CalculateRoutes). */
export const SERVER_KEY_ACTIONS = ['geo-routes:CalculateRoutes'] as const;

export interface LocationStackProps extends StackProps {
  readonly config: StageConfig;
}

/** The API keys of Amazon Location (AWS2). */
export class LocationStack extends Stack {
  readonly webKey: location.CfnAPIKey;
  readonly serverKey: location.CfnAPIKey;

  constructor(scope: Construct, id: string, props: LocationStackProps) {
    super(scope, id, props);
    const { config } = props;
    const provider = (service: string) =>
      `arn:${this.partition}:${service}:${this.region}::provider/default`;

    // A key that leaks is replaced by renaming it (a new key) once the
    // clients have the new value; restrictions and actions change in place.
    // forceUpdate: Amazon Location refuses to change a key used in the last
    // 7 days without it. forceDelete: the same for removing one.
    this.webKey = new location.CfnAPIKey(this, 'WebKey', {
      keyName: `transport-${config.stage}-web`,
      description: 'Transport web: map tiles and place search for the load form (AWS2)',
      noExpiry: true,
      forceUpdate: true,
      forceDelete: true,
      restrictions: {
        allowActions: [...WEB_KEY_ACTIONS],
        allowResources: [provider('geo-maps'), provider('geo-places')],
        allowReferers: [...WEB_REFERERS[config.stage]],
      },
    });

    this.serverKey = new location.CfnAPIKey(this, 'ServerKey', {
      keyName: `transport-${config.stage}-server`,
      description:
        'Transport server: truck routes of trip-route-path, never sent to browsers (AWS2)',
      noExpiry: true,
      forceUpdate: true,
      forceDelete: true,
      restrictions: {
        allowActions: [...SERVER_KEY_ACTIONS],
        allowResources: [provider('geo-routes')],
      },
    });

    // Names only: the values are read with DescribeKey (docs/release.md §7.6).
    new CfnOutput(this, 'WebKeyName', { value: this.webKey.keyName });
    new CfnOutput(this, 'ServerKeyName', { value: this.serverKey.keyName });
  }
}

export const locationStacks: StackFactory = (scope, { config, env }) =>
  new LocationStack(scope, 'TransportLocation', {
    env,
    config,
    terminationProtection: config.stage === 'production',
    description: 'Transport Amazon Location API keys: maps, places and truck routes (AWS2)',
  });
