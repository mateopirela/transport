import type { Stage } from './config.js';

/**
 * Address of the web on AWS Amplify in each account (AWS16). There is no own
 * domain (Mateo, 2026-12-14): these are the default amplify.app addresses.
 * The Amplify CLI assigns them, not CDK, so deploy-aws.yml compares the
 * address of every web deployment with this file and fails if they differ.
 *
 * - staging: the `preview` environment of the app `transport-web`.
 * - production: the `production` environment of the app `transport`. The address
 *   is the app's name unless somebody already has it, in which case Amplify
 *   adds a suffix; then the first production run fails and this line changes.
 */
export const AMPLIFY_WEB_ORIGINS: Record<Stage, string> = {
  staging: 'https://preview-x3h3--transport-web.amplify.app',
  production: 'https://transport.amplify.app',
};
