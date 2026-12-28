import { describe, expect, it } from 'vitest';

import { MAX_LIST_PAGE, pageCount, pageFromOffset, pageOffset, parsePageParam } from './paging';

describe('parsePageParam', () => {
  it('takes a positive whole number', () => {
    expect(parsePageParam('3')).toBe(3);
    expect(parsePageParam('12abc')).toBe(12);
  });

  it('falls back to the first page', () => {
    expect(parsePageParam(undefined)).toBe(1);
    expect(parsePageParam('')).toBe(1);
    expect(parsePageParam('x')).toBe(1);
    expect(parsePageParam('0')).toBe(1);
    expect(parsePageParam('-7')).toBe(1);
  });

  it('takes the first of a repeated parameter and cuts at the maximum', () => {
    expect(parsePageParam(['2', '9'])).toBe(2);
    expect(parsePageParam('99999999')).toBe(MAX_LIST_PAGE);
    expect(parsePageParam('50', 10)).toBe(10);
  });

  it('reaches pages past 1000, so every row of a long list can be opened', () => {
    expect(parsePageParam('1001')).toBe(1001);
    expect(parsePageParam('60000')).toBe(60_000);
    expect(pageOffset(parsePageParam('1001'), 25)).toBe(25_000);
  });
});

describe('pageOffset', () => {
  it('skips the rows of the pages before', () => {
    expect(pageOffset(1, 25)).toBe(0);
    expect(pageOffset(2, 25)).toBe(25);
    expect(pageOffset(9, 50)).toBe(400);
  });

  it('treats a page below 1 as the first', () => {
    expect(pageOffset(0, 25)).toBe(0);
    expect(pageOffset(-3, 25)).toBe(0);
  });

  it('stays within the integer the RPCs take for the largest page of the URL', () => {
    expect(pageOffset(MAX_LIST_PAGE, 100)).toBeLessThan(2 ** 31 - 1);
  });
});

describe('pageCount', () => {
  it('rounds up and is never below 1', () => {
    expect(pageCount(0, 25)).toBe(1);
    expect(pageCount(25, 25)).toBe(1);
    expect(pageCount(26, 25)).toBe(2);
    expect(pageCount(230, 25)).toBe(10);
    expect(pageCount(-4, 25)).toBe(1);
  });
});

describe('pageFromOffset', () => {
  it('is the inverse of pageOffset and rounds down inside a page', () => {
    expect(pageFromOffset(0, 25)).toBe(1);
    expect(pageFromOffset(300, 25)).toBe(13);
    expect(pageFromOffset(324, 25)).toBe(13);
    expect(pageFromOffset(pageOffset(7, 100), 100)).toBe(7);
  });

  it('never goes below the first page', () => {
    expect(pageFromOffset(-5, 25)).toBe(1);
    expect(pageFromOffset(10, 0)).toBe(11);
  });
});
