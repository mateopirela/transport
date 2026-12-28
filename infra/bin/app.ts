import { App } from 'aws-cdk-lib';
import { buildApp } from '../src/app.js';
import { resolveStageConfig } from '../src/config.js';

// Entry point of `cdk synth` and `cdk deploy` (cdk.json). The stage comes from
// `-c stage=staging|production` and, while the platform is switched off,
// `-c idle=true` (AWS30); deploy-aws.yml sets both.
const app = new App();
buildApp(app, resolveStageConfig(app.node.tryGetContext('stage'), app.node.tryGetContext('idle')));
app.synth();
