import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { describe, expect, it } from 'vitest';
import { EDGE_FUNCTIONS } from '../../functions/edge/catalog.ts';
import {
  ACCOUNT_CONCURRENCY,
  canReserve,
  RESERVED_CONCURRENCY,
  reserveConcurrency,
  totalReserved,
  UNRESERVED_MINIMUM,
} from './concurrency.js';

function fn(): lambda.Function {
  const stack = new Stack(new App(), 'Test');
  return new lambda.Function(stack, 'Fn', {
    runtime: lambda.Runtime.NODEJS_26_X,
    handler: 'index.handler',
    code: lambda.Code.fromInline('exports.handler = async () => ({})'),
  });
}

describe('reserved concurrency', () => {
  it('has a reservation for every Edge Function on Lambda', () => {
    for (const spec of EDGE_FUNCTIONS) expect(RESERVED_CONCURRENCY[spec.name]).toBeGreaterThan(0);
  });

  it('fits in an account with the usual 1,000 limit, leaving the 100 Lambda keeps', () => {
    expect(totalReserved()).toBeLessThanOrEqual(1000 - UNRESERVED_MINIMUM);
    expect(canReserve('staging', 1000)).toBe(true);
    expect(canReserve('production', 1000)).toBe(true);
  });

  it('reserves nothing while the accounts keep their starting limit of 10', () => {
    expect(ACCOUNT_CONCURRENCY).toEqual({ staging: 10, production: 10 });
    const f = fn();
    expect(reserveConcurrency(f, 'recommendations', 'staging')).toBeUndefined();
    Template.fromStack(Stack.of(f)).hasResourceProperties('AWS::Lambda::Function', {
      ReservedConcurrentExecutions: Match.absent(),
    });
  });

  it('sets the value on the function once the limit allows it', () => {
    const f = fn();
    expect(reserveConcurrency(f, 'trip-route-path', 'production', 1000)).toBe(20);
    Template.fromStack(Stack.of(f)).hasResourceProperties('AWS::Lambda::Function', {
      ReservedConcurrentExecutions: 20,
    });
  });

  it('fails for a function without a reservation', () => {
    expect(() => reserveConcurrency(fn(), 'unknown', 'staging', 1000)).toThrow('unknown');
  });
});
