import { RemovalPolicy, Stack, type StackProps, Validations } from 'aws-cdk-lib';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { StackFactory } from './types.js';

// Access password of the staging web (AWS16). The web itself has no stack:
// the Amplify CLI deploys it (registry.ts, AWS4). Before real data reaches
// staging, its web asks for a user and password (apps/web/src/lib/
// web-access.ts). deploy-aws.yml makes a new password in every deployment,
// gives it to Amplify as a secret variable and stores it here, so Mateo can
// read it in the console. No role of this app can read it.

export const WEB_PARAMETERS = {
  accessSecretArn: '/transport/web/access-secret-arn',
} as const;

export class WebStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const secret = new secretsmanager.Secret(this, 'WebAccessSecret', {
      description:
        'User and password that the staging web on Amplify asks for (AWS16). Replaced by every deployment.',
      // Opens nothing: the first web deployment stores the real one.
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: 'transport' }),
        generateStringKey: 'password',
        excludePunctuation: true,
      },
      removalPolicy: RemovalPolicy.DESTROY,
    });
    Validations.of(secret).acknowledge({
      id: 'AwsSolutions-SMG4',
      reason:
        'deploy-aws.yml replaces the value in every deployment of the staging web. A rotation by Secrets Manager would not reach the Amplify variable that the web compares with.',
    });

    new ssm.StringParameter(this, 'ParamAccessSecretArn', {
      parameterName: WEB_PARAMETERS.accessSecretArn,
      stringValue: secret.secretArn,
      description: 'Secret with the access password of the staging web (AWS16)',
    });
  }
}

/** Staging only: the production web is public, as the one on Vercel. */
export const webStacks: StackFactory = (scope, { config, env }) =>
  config.stage === 'staging'
    ? new WebStack(scope, 'TransportWeb', {
        env,
        description: 'Transport web on Amplify: access password of staging (AWS16)',
      })
    : [];
