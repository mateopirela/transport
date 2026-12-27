import { readFileSync } from 'node:fs';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, STAGES, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import { AMPLIFY_WEB_ORIGINS } from '../web-origins.js';
import { WEB_REFERERS } from './location-stack.js';
import { STORAGE_SETTINGS } from './storage-stack.js';
import { WEB_PARAMETERS, WebStack, webStacks } from './web-stack.js';

function build(stage: Stage) {
  const app = testApp();
  const { stacks } = buildApp(app, resolveStageConfig(stage), { webStacks });
  return { app, stack: stacks.find((s) => s instanceof WebStack) };
}

describe('WebStack', () => {
  it('keeps the access password of staging in one secret, with no value in the template', () => {
    const { app, stack } = build('staging');
    if (!stack) throw new Error('no web stack');
    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::SecretsManager::Secret', 1);
    template.hasResourceProperties('AWS::SSM::Parameter', { Name: WEB_PARAMETERS.accessSecretArn });
    // Nobody is granted the secret, and the template never holds a password.
    template.resourceCountIs('AWS::SecretsManager::ResourcePolicy', 0);
    template.resourceCountIs('AWS::IAM::Policy', 0);
    expect(JSON.stringify(template.toJSON())).not.toContain('"SecretString"');
    app.synth();
    expect(validationViolations(app)).toEqual([]);
  });

  it('creates nothing in production, whose web is public', () => {
    expect(build('production').stack).toBeUndefined();
  });
});

describe('AMPLIFY_WEB_ORIGINS', () => {
  it('lets each web use the map key and the file uploads of its own account only', () => {
    for (const stage of STAGES) {
      const other = stage === 'staging' ? 'production' : 'staging';
      const origin = AMPLIFY_WEB_ORIGINS[stage];
      expect(origin).toMatch(/^https:\/\/[a-z0-9-]+\.amplify\.app$/u);
      expect(WEB_REFERERS[stage]).toContain(`${origin}/*`);
      expect(STORAGE_SETTINGS[stage].webOrigins).toContain(origin);
      expect(WEB_REFERERS[other]).not.toContain(`${origin}/*`);
      expect(STORAGE_SETTINGS[other].webOrigins).not.toContain(origin);
    }
  });

  it('is the address that aws-rehearsal.yml checks before copying real data to staging', () => {
    const workflow = readFileSync(
      new URL('../../../.github/workflows/aws-rehearsal.yml', import.meta.url),
      'utf8',
    );
    expect(workflow).toContain(`STAGING_WEB: ${AMPLIFY_WEB_ORIGINS.staging}\n`);
  });
});
