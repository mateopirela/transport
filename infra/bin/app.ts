import { App } from 'aws-cdk-lib';
import { buildApp } from '../src/app.js';
import { resolveStageConfig } from '../src/config.js';

// Entry point of `cdk synth` and `cdk deploy` (cdk.json). The stage comes from
// `-c stage=staging|production`; deploy-aws.yml sets it.
const app = new App();
buildApp(app, resolveStageConfig(app.node.tryGetContext('stage')));
app.synth();
