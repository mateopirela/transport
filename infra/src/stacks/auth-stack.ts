import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Aspects,
  Aws,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  Validations,
} from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as cr from 'aws-cdk-lib/custom-resources';
import type { Construct } from 'constructs';
import type { Stage, StageConfig } from '../config.js';
import {
  APP_USER_ID_ATTRIBUTE,
  SIGNUP_ATTRIBUTE,
  SIGNUP_MAX_LENGTH,
} from '../lambda/auth/claims.js';
import {
  cognitoEmail,
  cognitoEmailCopy,
  COGNITO_INVITATION_DAYS,
} from '../../../packages/shared/src/copy/cognito-email.ts';
import {
  EMAIL_CONFIGURATION_SET,
  EMAIL_FROM_NAME,
  EMAIL_STACK_ID,
  emailFromAddress,
  resolveEmailSettings,
} from './email-stack.js';
import { SMS_CONFIGURATION_SET, SMS_PARAMETERS, SMS_STACK_ID } from './sms-stack.js';
import type { StackFactory } from './types.js';

/**
 * What changes between staging and production for sign-in (AWS7). It lives
 * here and not in config.ts so the AWS blocks never edit the same lines.
 */
export interface AuthSettings {
  /**
   * Cognito threat protection (Plus feature plan): blocks sign-ins from
   * compromised credentials and risky attempts. Staging stays on Essentials
   * (cheaper) with the lockout every user pool has.
   */
  readonly threatProtection: boolean;
  readonly logRetention: logs.RetentionDays;
  readonly removalPolicy: RemovalPolicy;
}

export const AUTH_SETTINGS: Record<Stage, AuthSettings> = {
  staging: {
    threatProtection: false,
    logRetention: logs.RetentionDays.ONE_MONTH,
    removalPolicy: RemovalPolicy.DESTROY,
  },
  production: {
    threatProtection: true,
    logRetention: logs.RetentionDays.ONE_YEAR,
    removalPolicy: RemovalPolicy.RETAIN,
  },
};

/** SSM parameters where the apps' configuration and PostgREST (AWS8) find the pool. */
export const AUTH_PARAMETERS = {
  userPoolId: '/transport/auth/user-pool-id',
  webClientId: '/transport/auth/web-client-id',
  mobileClientId: '/transport/auth/mobile-client-id',
  issuer: '/transport/auth/issuer',
  jwksUrl: '/transport/auth/jwks-url',
} as const;

/** Password policy of supabase/config.toml and packages/shared/src/schemas/password.ts. */
export const PASSWORD_MIN_LENGTH = 8;

/** External id Cognito presents when it assumes the SMS role (confused deputy). */
const SMS_EXTERNAL_ID = 'transport-cognito-sms';

const LAMBDA_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'lambda', 'auth');

export interface AuthStackProps extends StackProps {
  readonly config: StageConfig;
  readonly settings: AuthSettings;
  /**
   * AWS19: the verified SES domain Cognito sends its emails with
   * (DEVELOPER). Undefined keeps Cognito's own sender (COGNITO_DEFAULT).
   */
  readonly sesDomain?: string;
}

/**
 * Sign-in with Amazon Cognito (AWS7, docs/plan-aws.md §3 and §3.1).
 *
 *   - A user pool where people sign in with their email or phone and
 *     password, with the platform's password policy, TOTP as the second
 *     factor (required by the app for the admin and Logística, D46),
 *     verification SMS through End User Messaging (the configuration set of
 *     AWS3, Mexico only) and Cognito's lockout after failed attempts (plus
 *     threat protection in production).
 *   - Pre token generation (event version 2): `role`, `app_user_id` and
 *     `aal` in the access token, for PostgREST and auth.uid() (AWS5).
 *   - Migrate user: moves each account from Supabase Auth the first time
 *     its owner signs in, keeping its uuid. The Supabase URL and anon key
 *     live in a secret Mateo fills (docs/release.md §7.6).
 *   - Pre sign-up (AWS12): refuses a self sign-up with an email that still
 *     lives only in Supabase, so it moves at sign-in instead of being
 *     duplicated. The Migrate user trigger also moves an account when its
 *     owner asks to recover the password (Supabase's admin API).
 *   - Two public app clients (web and app) with only the password flow
 *     (the one migration needs) and refresh tokens.
 *   - Spanish email templates (AWS19); with `SES_DOMAIN` verified and out
 *     of the SES sandbox, the emails leave through SES from the platform's
 *     domain (email-stack.ts) and a Custom message trigger picks the email
 *     of each event.
 *
 * Production users stay on Supabase Auth until the cutover (D60): the apps
 * use this pool only with AUTH_BACKEND=cognito.
 */
export class AuthStack extends Stack {
  readonly userPool: cognito.UserPool;
  readonly webClient: cognito.UserPoolClient;
  readonly mobileClient: cognito.UserPoolClient;
  readonly preTokenFunction: NodejsFunction;
  readonly migrateUserFunction: NodejsFunction;
  readonly preSignUpFunction: NodejsFunction;
  readonly supabaseSecret: secretsmanager.Secret;
  /** Only with SES (AWS19): Cognito ignores a trigger's email otherwise. */
  readonly customMessageFunction?: NodejsFunction;

  constructor(scope: Construct, id: string, props: AuthStackProps) {
    super(scope, id, props);
    const { config, settings, sesDomain } = props;

    this.supabaseSecret = new secretsmanager.Secret(this, 'SupabaseMigrationSecret', {
      description:
        'Supabase project the Cognito triggers look at until it is shut down: {"url","anonKey","serviceRoleKey"} (AWS7, AWS12). Filled by Mateo.',
      // A placeholder without values: the trigger refuses every account until
      // Mateo writes the URL and the anon key (never in the repository).
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ url: '', anonKey: '' }),
        generateStringKey: 'unused',
        excludePunctuation: true,
      },
      removalPolicy: settings.removalPolicy,
    });

    this.preTokenFunction = this.triggerFunction('PreTokenGeneration', 'pre-token-generation.ts', {
      description: 'Cognito pre token generation: role, app_user_id and aal claims (AWS7)',
      settings,
      environment: { SUPABASE_SECRET_ARN: this.supabaseSecret.secretArn },
    });
    // X7: whether an operator still only in Supabase has the new phone.
    this.supabaseSecret.grantRead(this.preTokenFunction);
    this.migrateUserFunction = this.triggerFunction('MigrateUser', 'migrate-user.ts', {
      description: 'Cognito migrate user: checks the password against Supabase Auth (AWS7)',
      settings,
      environment: { SUPABASE_SECRET_ARN: this.supabaseSecret.secretArn },
    });
    this.supabaseSecret.grantRead(this.migrateUserFunction);
    // AWS12: refuses a sign-up with an email Supabase still has (it moves at sign-in).
    this.preSignUpFunction = this.triggerFunction('PreSignUp', 'pre-sign-up.ts', {
      description: 'Cognito pre sign-up: refuses emails that still live in Supabase (AWS12)',
      settings,
      environment: { SUPABASE_SECRET_ARN: this.supabaseSecret.secretArn },
    });
    this.supabaseSecret.grantRead(this.preSignUpFunction);

    const smsRole = new iam.Role(this, 'SmsRole', {
      description: 'Lets Cognito send verification SMS through End User Messaging (AWS7)',
      assumedBy: new iam.ServicePrincipal('cognito-idp.amazonaws.com', {
        conditions: {
          StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID },
        },
      }),
      externalIds: [SMS_EXTERNAL_ID],
      inlinePolicies: {
        SendVerificationSms: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              actions: ['sms-voice:SendTextMessage'],
              // Scoped to the configuration set of AWS3 only, Cognito refused
              // to create the pool ("Role does not have permission to send
              // SMS with EUMS", first staging deploy). SendTextMessage is
              // also authorized against the origination identity and the
              // protect configuration, and which ones Cognito's check names
              // is not documented. The Mexico-only rule is kept for every SMS
              // of the account instead: the AWS3 protect configuration
              // becomes the account default below.
              resources: ['*'],
            }),
          ],
        }),
      },
    });

    this.userPool = new cognito.UserPool(this, 'UserPool', {
      featurePlan: settings.threatProtection
        ? cognito.FeaturePlan.PLUS
        : cognito.FeaturePlan.ESSENTIALS,
      ...(settings.threatProtection
        ? { standardThreatProtectionMode: cognito.StandardThreatProtectionMode.FULL_FUNCTION }
        : {}),
      selfSignUpEnabled: true,
      signInAliases: { email: true, phone: true },
      signInCaseSensitive: false,
      autoVerify: { email: true, phone: true },
      keepOriginal: { email: true, phone: true },
      standardAttributes: {
        email: { required: false, mutable: true },
        phoneNumber: { required: false, mutable: true },
        fullname: { required: false, mutable: true },
      },
      customAttributes: {
        // Set once by Migrate user; never writable by an app client.
        app_user_id: new cognito.StringAttribute({ minLen: 36, maxLen: 36, mutable: false }),
        // AWS12: the sign-up form's choices (JSON), Supabase's user metadata.
        // User-controlled like it: Postgres keeps only the keys of a public
        // sign-up and validates them (public.cognito_sync_account).
        [SIGNUP_ATTRIBUTE.replace(/^custom:/u, '')]: new cognito.StringAttribute({
          minLen: 0,
          maxLen: SIGNUP_MAX_LENGTH,
          mutable: true,
        }),
      },
      passwordPolicy: {
        minLength: PASSWORD_MIN_LENGTH,
        requireDigits: true,
        requireLowercase: false,
        requireUppercase: false,
        requireSymbols: false,
        tempPasswordValidity: Duration.days(COGNITO_INVITATION_DAYS),
      },
      mfa: cognito.Mfa.OPTIONAL,
      // Cognito refuses a pool with an SMS configuration and optional MFA
      // unless SMS MFA is on too ("Can't turn off SMS_MFA when SMS
      // configuration is set", first staging deploy). The apps never turn it
      // on for an account, and the pre token trigger only gives aal2 to
      // accounts whose only MFA method is TOTP, so an account with SMS MFA
      // on gets aal1.
      mfaSecondFactor: { otp: true, sms: true, email: false },
      // Emails: packages/shared/src/copy/cognito-email.ts (AWS19). Cognito
      // uses this one template for confirmation, a new email and recovery,
      // so it is the generic `code` email; with SES, the Custom message
      // trigger below tells the three apart. SMS: the wording of the
      // Supabase SMS hook (packages/shared/src/copy/identity.ts).
      userVerification: {
        emailStyle: cognito.VerificationEmailStyle.CODE,
        emailSubject: cognitoEmail('code').subject,
        emailBody: cognitoEmail('code').html,
        smsMessage: '{####} es tu código de Transport. No lo compartas con nadie.',
      },
      userInvitation: {
        emailSubject: cognitoEmail('invitation').subject,
        emailBody: cognitoEmail('invitation').html,
        smsMessage: cognitoEmailCopy.invitationSms,
      },
      // AWS19: SES with the platform's domain once it is verified and out of
      // the sandbox (email-stack.ts); until then Cognito's own sender.
      ...(sesDomain
        ? {
            email: cognito.UserPoolEmail.withSES({
              fromEmail: emailFromAddress(sesDomain),
              fromName: EMAIL_FROM_NAME,
              sesRegion: config.region,
              sesVerifiedDomain: sesDomain,
              configurationSetName: EMAIL_CONFIGURATION_SET,
            }),
          }
        : {}),
      accountRecovery: cognito.AccountRecovery.PHONE_WITHOUT_MFA_AND_EMAIL,
      deletionProtection: config.stage === 'production',
      removalPolicy: settings.removalPolicy,
      lambdaTriggers: {
        userMigration: this.migrateUserFunction,
        preSignUp: this.preSignUpFunction,
      },
      // Given so CDK does not create its default role (sns:Publish on "*");
      // the SMS configuration is replaced below by the End User Messaging one.
      smsRole,
      smsRoleExternalId: SMS_EXTERNAL_ID,
    });
    // Event version 2: the only one that customizes the access token.
    this.userPool.addTrigger(
      cognito.UserPoolOperation.PRE_TOKEN_GENERATION_CONFIG,
      this.preTokenFunction,
      cognito.LambdaVersion.V2_0,
    );

    // AWS19: with SES, the email of each event in Spanish (confirmation, new
    // email, recovery, invitation). Cognito takes emailSubject and
    // emailMessage from a trigger only with DEVELOPER, so with its own
    // sender there is no trigger and the templates above go out. It reads
    // nothing: only its own logs.
    if (sesDomain) {
      this.customMessageFunction = this.triggerFunction('CustomMessage', 'custom-message.ts', {
        description: 'Cognito custom message: the Spanish email of each event (AWS19)',
        settings,
      });
      this.userPool.addTrigger(
        cognito.UserPoolOperation.CUSTOM_MESSAGE,
        this.customMessageFunction,
      );
      this.limitSendingToCognito(sesDomain);
    }

    // SMS straight through End User Messaging (no SNS), with the
    // configuration set of AWS3.
    const cfnPool = this.userPool.node.defaultChild as cognito.CfnUserPool;
    cfnPool.smsConfiguration = {
      eumsSms: {
        callerArn: smsRole.roleArn,
        externalId: SMS_EXTERNAL_ID,
        configurationSetName: SMS_CONFIGURATION_SET,
        region: Aws.REGION,
      },
    };

    this.useProtectConfigurationAsAccountDefault(smsRole);

    // The pre token trigger reads the account's MFA settings. A separate
    // policy (not the role's default one) avoids a dependency cycle between
    // the function and the pool.
    new iam.Policy(this, 'PreTokenReadMfa', {
      roles: [this.preTokenFunction.role as iam.IRole],
      statements: [
        new iam.PolicyStatement({
          actions: ['cognito-idp:AdminGetUser'],
          resources: [this.userPool.userPoolArn],
        }),
      ],
    });
    // X7 (phone-login.ts): the pre token trigger changes the sign-in of an
    // operator without an email to the phone Cognito verified; the three of
    // them ask whether an account already did.
    new iam.Policy(this, 'PreTokenMovePhoneLogin', {
      roles: [this.preTokenFunction.role as iam.IRole],
      statements: [
        new iam.PolicyStatement({
          actions: ['cognito-idp:AdminUpdateUserAttributes'],
          resources: [this.userPool.userPoolArn],
        }),
      ],
    });
    new iam.Policy(this, 'FindMovedPhoneLogins', {
      roles: [this.preTokenFunction, this.migrateUserFunction, this.preSignUpFunction].map(
        (fn) => fn.role as iam.IRole,
      ),
      statements: [
        new iam.PolicyStatement({
          actions: ['cognito-idp:ListUsers'],
          resources: [this.userPool.userPoolArn],
        }),
      ],
    });

    this.webClient = this.appClient('WebClient', 'transport-web');
    this.mobileClient = this.appClient('MobileClient', 'transport-mobile');

    const issuer = `https://cognito-idp.${Aws.REGION}.amazonaws.com/${this.userPool.userPoolId}`;
    const parameters: [keyof typeof AUTH_PARAMETERS, string][] = [
      ['userPoolId', this.userPool.userPoolId],
      ['webClientId', this.webClient.userPoolClientId],
      ['mobileClientId', this.mobileClient.userPoolClientId],
      ['issuer', issuer],
      ['jwksUrl', `${issuer}/.well-known/jwks.json`],
    ];
    for (const [key, value] of parameters) {
      new ssm.StringParameter(this, `Parameter${key[0]?.toUpperCase()}${key.slice(1)}`, {
        parameterName: AUTH_PARAMETERS[key],
        stringValue: value,
        description: `Transport sign-in (AWS7): ${key}`,
      });
      new CfnOutput(this, `Output${key[0]?.toUpperCase()}${key.slice(1)}`, { value });
    }

    this.acknowledgeChecks(settings);
  }

  /** A trigger function: Node.js 26 (the newest Lambda runtime), bundled with esbuild, its own log group. */
  private triggerFunction(
    id: string,
    entry: string,
    options: { description: string; settings: AuthSettings; environment?: Record<string, string> },
  ): NodejsFunction {
    const logGroup = new logs.LogGroup(this, `${id}Logs`, {
      retention: options.settings.logRetention,
      removalPolicy: options.settings.removalPolicy,
    });
    const role = new iam.Role(this, `${id}Role`, {
      description: `Execution role of the ${id} trigger (AWS7)`,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });
    logGroup.grantWrite(role);
    return new NodejsFunction(this, id, {
      entry: join(LAMBDA_DIR, entry),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      // Cognito waits 5 seconds for a trigger.
      timeout: Duration.seconds(5),
      description: options.description,
      role,
      logGroup,
      environment: options.environment,
      bundling: {
        format: OutputFormat.ESM,
        target: 'node26',
        minify: true,
        sourceMap: false,
        // The AWS SDK v3 ships with the Node.js runtime.
        externalModules: ['@aws-sdk/*'],
      },
    });
  }

  /**
   * AWS19: the sending authorization policy of the SES identity lets only
   * Cognito, for this user pool and this account, send as the domain.
   * Cognito with DEVELOPER sends through its service-linked role
   * (AWSServiceRoleForAmazonCognitoIdp, created on the first deployment by
   * the CloudFormation role, which may create it); the policy is the one
   * the Cognito guide gives for a custom FROM address and keeps any other
   * service principal out. CloudFormation has no resource for it, so a
   * custom resource calls PutIdentityPolicy (create or replace) and
   * DeleteIdentityPolicy when the stack stops using SES.
   */
  private limitSendingToCognito(domain: string): void {
    const identityArn = `arn:${Aws.PARTITION}:ses:${Aws.REGION}:${Aws.ACCOUNT_ID}:identity/${domain}`;
    const policy = Stack.of(this).toJsonString({
      Version: '2012-10-17',
      Statement: [
        {
          Sid: 'CognitoUserPoolOnly',
          Effect: 'Allow',
          Principal: { Service: 'email.cognito-idp.amazonaws.com' },
          Action: ['ses:SendEmail', 'ses:SendRawEmail'],
          Resource: identityArn,
          Condition: {
            StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID },
            ArnLike: { 'aws:SourceArn': this.userPool.userPoolArn },
          },
        },
      ],
    });
    const policyName = 'transport-cognito-only';
    const put: cr.AwsSdkCall = {
      service: 'SES',
      action: 'PutIdentityPolicy',
      parameters: { Identity: domain, PolicyName: policyName, Policy: policy },
      physicalResourceId: cr.PhysicalResourceId.of(`transport-ses-policy-${domain}`),
    };
    const sendingPolicy = new cr.AwsCustomResource(this, 'SesSendingPolicy', {
      onCreate: put,
      onUpdate: put,
      onDelete: {
        service: 'SES',
        action: 'DeleteIdentityPolicy',
        parameters: { Identity: domain, PolicyName: policyName },
      },
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({
          actions: ['ses:PutIdentityPolicy', 'ses:DeleteIdentityPolicy'],
          resources: [identityArn],
        }),
      ]),
      installLatestAwsSdk: false,
    });
    sendingPolicy.node.addDependency(this.userPool);
  }

  private appClient(id: string, name: string): cognito.UserPoolClient {
    // custom:app_user_id is readable but never writable: a user could
    // otherwise point their token at another account.
    const standard = { email: true, phoneNumber: true, fullname: true };
    const signup = SIGNUP_ATTRIBUTE.replace(/^custom:/u, '');
    return this.userPool.addClient(id, {
      userPoolClientName: name,
      generateSecret: false,
      authFlows: { userPassword: true, userSrp: false, adminUserPassword: false, custom: false },
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      readAttributes: new cognito.ClientAttributes()
        .withStandardAttributes({ ...standard, emailVerified: true, phoneNumberVerified: true })
        .withCustomAttributes(APP_USER_ID_ATTRIBUTE.replace(/^custom:/u, ''), signup),
      writeAttributes: new cognito.ClientAttributes()
        .withStandardAttributes(standard)
        .withCustomAttributes(signup),
      // Only the user pools API (InitiateAuth): no hosted UI or OAuth flows.
      disableOAuth: true,
    });
  }

  /**
   * Makes the AWS3 protect configuration (only Mexico) the account default,
   * so it applies to every SMS of the account, the Cognito ones included,
   * with or without the configuration set. The pool waits for it.
   */
  private useProtectConfigurationAsAccountDefault(smsRole: iam.Role): void {
    const protectConfigurationId = ssm.StringParameter.valueForStringParameter(
      this,
      SMS_PARAMETERS.protectConfigurationId,
    );
    const protectArn = `arn:${Aws.PARTITION}:sms-voice:${Aws.REGION}:${Aws.ACCOUNT_ID}:protect-configuration/${protectConfigurationId}`;
    const call = (action: string, parameters?: Record<string, string>): cr.AwsSdkCall => ({
      service: 'PinpointSMSVoiceV2',
      action,
      ...(parameters ? { parameters } : {}),
      physicalResourceId: cr.PhysicalResourceId.of('transport-sms-account-default-protect'),
    });
    const accountDefault = new cr.AwsCustomResource(this, 'SmsAccountDefaultProtect', {
      onCreate: call('SetAccountDefaultProtectConfiguration', {
        ProtectConfigurationId: protectConfigurationId,
      }),
      onUpdate: call('SetAccountDefaultProtectConfiguration', {
        ProtectConfigurationId: protectConfigurationId,
      }),
      onDelete: call('DeleteAccountDefaultProtectConfiguration'),
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({
          actions: ['sms-voice:SetAccountDefaultProtectConfiguration'],
          resources: [protectArn],
        }),
        // This action names no resource (Service Authorization Reference).
        new iam.PolicyStatement({
          actions: ['sms-voice:DeleteAccountDefaultProtectConfiguration'],
          resources: ['*'],
        }),
      ]),
      installLatestAwsSdk: false,
    });
    // No SMS can leave through Cognito before the account default is set.
    this.userPool.node.addDependency(accountDefault);
    smsRole.node.addDependency(accountDefault);

    Validations.of(smsRole).acknowledge({
      id: 'AwsSolutions::AwsSolutions-IAM5[Resource::*]',
      reason:
        'Only sms-voice:SendTextMessage for the Cognito SMS role: Cognito refused the role scoped to the configuration set. The account default protect configuration (set here) keeps every SMS of the account limited to Mexico.',
    });
    Validations.of(accountDefault).acknowledge({
      id: 'AwsSolutions::AwsSolutions-IAM5[Resource::*]',
      reason:
        'Only sms-voice:DeleteAccountDefaultProtectConfiguration, which names no resource, run when the stack is deleted.',
    });
    // AwsCustomResource runs on one function per stack, created at the stack
    // level under this fixed id.
    const sdkFunction = this.node.tryFindChild('AWS679f53fac002430cb0da5b7982bd2287');
    if (!sdkFunction) throw new Error('AwsCustomResource function not found');
    Validations.of(sdkFunction).acknowledge(
      {
        id: 'AwsSolutions::AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]',
        reason:
          'AWSLambdaBasicExecutionRole only lets the function write its own CloudWatch logs; CDK attaches it to the custom resource function.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-L1',
        reason: 'The custom resource function uses the runtime CDK pins for AwsCustomResource.',
      },
    );
  }

  private acknowledgeChecks(settings: AuthSettings): void {
    const acknowledgements = [
      {
        id: 'AwsSolutions::AwsSolutions-COG1',
        reason:
          'The policy is the platform one (8 characters with letters and digits, supabase/config.toml and packages/shared/src/schemas/password.ts): accounts migrate with their current passwords and the apps validate letters, which Cognito can only require as lowercase or uppercase separately.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-COG2',
        reason:
          'MFA is optional for clients, carriers and operators (D46). The admin and Logística must use TOTP: is_admin() requires aal2, which the pre token trigger only issues when TOTP is on.',
      },
    ];
    if (!settings.threatProtection) {
      acknowledgements.push({
        id: 'AwsSolutions::AwsSolutions-COG3',
        reason:
          'Staging stays on the Essentials plan to keep its cost low; it keeps the lockout after failed attempts every user pool has. Production turns threat protection on (Plus plan).',
      });
      acknowledgements.push({
        id: 'AwsSolutions::AwsSolutions-COG8',
        reason:
          'Staging uses the Essentials plan (cheaper, with access token customization); production uses Plus.',
      });
    }
    Validations.of(this.userPool).acknowledge(...acknowledgements);
    Validations.of(this.supabaseSecret).acknowledge({
      id: 'AwsSolutions::AwsSolutions-SMG4',
      reason:
        'It holds the URL and public anon key of the Supabase project, issued by Supabase: there is nothing AWS can rotate. It is deleted after the cutover.',
    });
  }
}

/** AWS7 · Cognito. */
export const authStacks: StackFactory = (scope, { config, env }) => {
  // AWS19: Cognito uses SES only when deploy-aws.yml says the identity of
  // SES_DOMAIN is verified and the account is out of the sandbox.
  const email = resolveEmailSettings(scope);
  const sesDomain = email.ready ? email.domain : undefined;
  const stack = new AuthStack(scope, 'TransportAuth', {
    env,
    config,
    settings: AUTH_SETTINGS[config.stage],
    sesDomain,
    terminationProtection: config.stage === 'production',
    description:
      'Transport sign-in: Cognito user pool, pre token generation and migrate user triggers (AWS7)',
  });
  // TransportAuth reads the protect configuration id that TransportSms (AWS3)
  // writes to SSM, so it deploys after it. The SMS stack is created after
  // this factory runs (alphabetical order of the registry), so the
  // dependency is added once every stack exists, before synthesis.
  Aspects.of(stack).add({
    visit(node) {
      if (node !== stack) return;
      const sms = scope.node.tryFindChild(SMS_STACK_ID);
      if (sms instanceof Stack) stack.node.addDependency(sms);
    },
  });
  // AWS19: with SES, the identity (TransportEmail) exists before the pool
  // names it. Same reason as above for doing it once every stack exists.
  if (sesDomain) {
    Aspects.of(stack).add({
      visit(node) {
        if (node !== stack) return;
        const emailStack = scope.node.tryFindChild(EMAIL_STACK_ID);
        if (emailStack instanceof Stack) stack.node.addDependency(emailStack);
      },
    });
  }
  return stack;
};
