import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { ANDROID_APP } from '../android-app.js';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp } from '../test-utils.js';
import {
  ANDROID_KEY_ACTIONS,
  SERVER_KEY_ACTIONS,
  WEB_KEY_ACTIONS,
  WEB_REFERERS,
  locationStacks,
} from './location-stack.js';

interface KeyProperties {
  KeyName: string;
  NoExpiry: boolean;
  ForceUpdate: boolean;
  Restrictions: {
    AllowActions: string[];
    AllowResources: unknown[];
    AllowReferers?: string[];
    AllowAndroidApps?: unknown[];
    AllowAppleApps?: unknown[];
  };
}

function locationTemplate(stage: Stage): Template {
  const { stacks } = buildApp(testApp(), resolveStageConfig(stage), { locationStacks });
  const stack = stacks.find((s) => s.stackName === 'TransportLocation');
  if (!stack) throw new Error('TransportLocation was not created');
  return Template.fromStack(stack);
}

function keys(template: Template): Record<string, KeyProperties> {
  const found = template.findResources('AWS::Location::APIKey');
  return Object.fromEntries(
    Object.values(found).map((r) => {
      const props = (r as { Properties: KeyProperties }).Properties;
      return [props.KeyName, props];
    }),
  );
}

const resource = (service: string) => ({
  'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, `:${service}:us-east-1::provider/default`]],
});

describe('LocationStack (AWS2)', () => {
  const staging = locationTemplate('staging');
  const production = locationTemplate('production');

  it('creates a web, a server and an Android key per stage, and nothing else billed', () => {
    staging.resourceCountIs('AWS::Location::APIKey', 3);
    expect(Object.keys(keys(staging)).sort()).toEqual([
      'transport-staging-android',
      'transport-staging-server',
      'transport-staging-web',
    ]);
    expect(Object.keys(keys(production)).sort()).toEqual([
      'transport-production-android',
      'transport-production-server',
      'transport-production-web',
    ]);
    // Amazon Location v2 needs no map, place index nor route calculator.
    for (const type of [
      'AWS::Location::Map',
      'AWS::Location::PlaceIndex',
      'AWS::Location::RouteCalculator',
    ]) {
      staging.resourceCountIs(type, 0);
    }
  });

  it('limits the web key to tiles and place search, from the web origins only', () => {
    const web = keys(staging)['transport-staging-web'];
    expect(web?.Restrictions.AllowActions).toEqual([...WEB_KEY_ACTIONS]);
    expect(web?.Restrictions.AllowResources).toEqual([
      resource('geo-maps'),
      resource('geo-places'),
    ]);
    expect(web?.Restrictions.AllowReferers).toEqual([...WEB_REFERERS.staging]);
    expect(keys(production)['transport-production-web']?.Restrictions.AllowReferers).toEqual([
      ...WEB_REFERERS.production,
    ]);
    expect(web?.Restrictions.AllowActions.some((a) => a.startsWith('geo-routes'))).toBe(false);
  });

  it('limits the server key to truck routes', () => {
    const server = keys(staging)['transport-staging-server'];
    expect(server?.Restrictions.AllowActions).toEqual([...SERVER_KEY_ACTIONS]);
    expect(server?.Restrictions.AllowResources).toEqual([resource('geo-routes')]);
  });

  it('limits the Android key to map tiles, from the signed app only', () => {
    for (const [stage, template] of Object.entries({ staging, production })) {
      expect(keys(template)[`transport-${stage}-android`]?.Restrictions).toEqual({
        AllowActions: [...ANDROID_KEY_ACTIONS],
        AllowResources: [resource('geo-maps')],
        AllowAndroidApps: [
          {
            Package: ANDROID_APP.package,
            CertificateFingerprint: ANDROID_APP.certificateFingerprint,
          },
        ],
      });
    }
    expect(ANDROID_KEY_ACTIONS).toEqual(['geo-maps:GetTile']);
    // The shapes Amazon Location takes (API_AndroidApp).
    expect(ANDROID_APP.certificateFingerprint).toMatch(/^([A-F0-9]{2}:){19}[A-F0-9]{2}$/u);
    expect(ANDROID_APP.package).toMatch(/^([A-Za-z][A-Za-z\d_]*\.)+[A-Za-z][A-Za-z\d_]*$/u);
  });

  it('keeps the logical ids of the keys in use, so a deployment never replaces them', () => {
    for (const template of [staging, production]) {
      expect(Object.keys(template.findResources('AWS::Location::APIKey')).sort()).toEqual([
        'AndroidKey',
        'ServerKey',
        'WebKey',
      ]);
    }
  });

  it('never uses wildcard actions and keeps referers within the limit of 5', () => {
    for (const template of [staging, production]) {
      for (const key of Object.values(keys(template))) {
        expect(key.Restrictions.AllowActions.every((a) => !a.endsWith('*'))).toBe(true);
        expect(key.Restrictions.AllowReferers?.length ?? 0).toBeLessThanOrEqual(5);
        expect(key.ForceUpdate).toBe(true);
      }
    }
    for (const referers of Object.values(WEB_REFERERS)) {
      for (const referer of referers) expect(referer).toMatch(/^https?:\/\/[^*\s]+\/\*$/u);
    }
  });

  it('outputs the key names, never their values', () => {
    const outputs = JSON.stringify(staging.findOutputs('*'));
    expect(outputs).toContain('transport-staging-web');
    expect(outputs).not.toMatch(/GetAtt/u);
  });
});
