import test from 'node:test';
import assert from 'node:assert/strict';
import {audit, parseMarkdown, query} from './core.mjs';

const docs = [
  {id:'old',topic:'refund',effective_from:'2025-01-01',text:'Refund within 30 days.'},
  {id:'new',topic:'refund',effective_from:'2026-01-01',supersedes:'old',text:'Refund within 14 days.'}
];

test('resolves replacement at the date boundary', () => {
  assert.equal(query(docs,'refund days','2025-12-31').matches[0].id,'old');
  assert.equal(query(docs,'refund days','2026-01-01').matches[0].id,'new');
});

test('parallel versions stay visible and signal ambiguity', () => {
  const result = query([...docs,{id:'parallel',topic:'refund',effective_from:'2026-02-01',text:'Refund within 7 days.'}],'refund days','2026-03-01');
  assert.equal(result.status,'ambiguous');
  assert.deepEqual(result.conflicts[0].ids,['new','parallel']);
});

test('missing metadata blocks retrieval and parser preserves text', () => {
  const document = parseMarkdown('---\ntopic: refund\n---\nRefund within 14 days.','draft.md');
  assert.equal(document.text,'Refund within 14 days.');
  assert.equal(query([document],'refund','2026-03-01').status,'review_required');
  assert.ok(audit([document]).some(i => i.field === 'effective_from'));
});

test('metadata errors include the filename and one-based frontmatter line', () => {
  const cases = [
    ['topic refund', 'invalid metadata in nested/policy.md:2: topic refund'],
    ['unknown: value', 'unknown metadata key in nested/policy.md:2: unknown'],
    ['topic: refund\ntopic: returns', 'duplicate metadata key in nested/policy.md:3: topic'],
  ];
  for (const [frontmatter, expected] of cases) {
    assert.throws(
      () => parseMarkdown(`---\n${frontmatter}\n---\nSynthetic policy.`, 'nested/policy.md'),
      error => error.message === expected,
    );
  }
});

test('invalid date and unknown parent need review', () => {
  assert.ok(audit([{id:'x',topic:'refund',effective_from:'2026-02-30',supersedes:'missing',text:'Refund.'}]).some(i => i.type === 'invalid_date'));
});
