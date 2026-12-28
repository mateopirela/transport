// Stacks of the AWS blocks (docs/plan-aws.md §8), one line per block.
//
// The network stack (AWS1) is the base and src/app.ts creates it. Each later
// block:
//   1. writes its stack in its own file, src/stacks/<name>-stack.ts, and
//      exports a StackFactory (types.ts) from it;
//   2. adds ONE line under its own comment below, for example
//      `export { locationStacks } from './location-stack.js';`
//
// Every slot keeps its comment and a blank line, so PRs of different blocks
// never edit neighbouring lines and merge without conflicts. The app creates
// the stacks in the order of the export names (alphabetical); a stack that
// needs another block's resources receives them through StackContext or SSM
// parameters, never through the order of this file.

// AWS2 · Amazon Location (maps, places and truck routes)
export { locationStacks } from './location-stack.js';

// AWS3 · SMS with AWS End User Messaging
export { smsStacks } from './sms-stack.js';

// AWS4 · Web on Amplify Hosting
// (no stack: the web deploys with the Amplify CLI in deploy-aws.yml, docs/release.md §7.5)

// AWS5 · Database (Aurora or RDS PostgreSQL)
export { databaseStacks } from './database-stack.js';

// AWS6 · Files in S3
export { storageStacks } from './storage-stack.js';

// AWS7 · Cognito
export { authStacks } from './auth-stack.js';

// AWS8 · PostgREST on Fargate
export { apiStacks } from './api-stack.js';

// AWS9 · Lambda functions
export { functionsStacks } from './functions-stack.js';

// AWS10 · Realtime with AppSync Events
export { realtimeStacks } from './realtime-stack.js';

// AWS11 · Copy of the data from Supabase (staging rehearsal and cutover)
export { dataCopyStacks } from './data-copy-stack.js';

// AWS13 · Service credential for PostgREST (KMS-signed service_role tokens)
export { serviceTokenStacks } from './service-token-stack.js';

// AWS19 · Cognito emails through SES with the platform's domain (nothing until SES_DOMAIN is set)
export { emailStacks } from './email-stack.js';

// AWS16 · Access password of the staging web (the web itself deploys with the Amplify CLI)
export { webStacks } from './web-stack.js';
