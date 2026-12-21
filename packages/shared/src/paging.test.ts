import { describe, expect, it } from 'vitest';

import { MAX_LIST_PAGE, pageCount, pageOffset, parsePageParam } from './paging';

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
    expect(parsePageParam('999999')).toBe(MAX_LIST_PAGE);
    expect(parsePageParam('50', 10)).toBe(10);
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

  it('stays within what the RPCs accept for the largest page of the URL', () => {
    expect(pageOffset(MAX_LIST_PAGE, 100)).toBe(99_900);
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
