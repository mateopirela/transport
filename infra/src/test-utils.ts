import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';

/**
 * An app that synthesizes into its own temporary folder (tests only).
 * `context` adds CDK context, as `-c key=value` does (AWS19: sesDomain).
 */
export function testApp(context: Record<string, string | boolean> = {}): App {
  return new App({
    outdir: mkdtempSync(join(tmpdir(), 'transport-infra-')),
    // Flags of cdk.json that change what a stack can synthesize. S3 access
    // logs through a bucket policy (AWS6): without it CDK falls back to ACLs,
    // which the buckets disable.
    context: { '@aws-cdk/aws-s3:serverAccessLogsUseBucketPolicy': true, ...context },
  });
}

interface ValidationReport {
  readonly pluginReports: readonly {
    readonly pluginName: string;
    readonly violations: readonly { readonly ruleName: string; readonly severity: string }[];
  }[];
}

/** Rule names reported by the validation plugins (cdk-nag and others). */
export function validationViolations(app: App): string[] {
  const report = JSON.parse(
    readFileSync(join(app.outdir, 'validation-report.json'), 'utf8'),
  ) as ValidationReport;
  return report.pluginReports.flatMap((plugin) =>
    plugin.violations.map((v) => `${plugin.pluginName}:${v.ruleName}:${v.severity}`),
  );
}
