import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BASE_DOCUMENT_TITLE,
  INSTANCE_EXPIRED_CODE,
  buildRootUrl,
  createTabInstanceId,
  formatDocumentTitle,
  isInstanceExpiredResponse,
  readUrlRootParam,
} from '../tab-instance.mjs';

test('createTabInstanceId produces valid non-empty unique identifiers', () => {
  const id1 = createTabInstanceId();
  const id2 = createTabInstanceId();
  assert.match(id1, /^[a-zA-Z0-9._-]{1,128}$/);
  assert.match(id2, /^[a-zA-Z0-9._-]{1,128}$/);
  assert.notEqual(id1, id2);

  const fallback = createTabInstanceId({});
  assert.match(fallback, /^tab-[a-z0-9]+-[a-z0-9]+$/);
});

test('readUrlRootParam distinguishes absent root from empty or populated root', () => {
  assert.deepEqual(readUrlRootParam(''), { present: false, value: '' });
  assert.deepEqual(readUrlRootParam('?foo=bar'), { present: false, value: '' });
  assert.deepEqual(readUrlRootParam('?root='), { present: true, value: '' });
  assert.deepEqual(
    readUrlRootParam(`?root=${encodeURIComponent('D:\\git\\ai\\MattSkills')}`),
    { present: true, value: 'D:\\git\\ai\\MattSkills' },
  );
});

test('buildRootUrl encodes root query and clears query when empty', () => {
  const encoded = buildRootUrl('http://127.0.0.1:4321/', 'D:\\git\\ai\\MattSkills');
  assert.equal(encoded, `/?root=${encodeURIComponent('D:\\git\\ai\\MattSkills')}`);
  assert.equal(buildRootUrl('http://127.0.0.1:4321/?root=old', ''), '/');
  assert.equal(buildRootUrl('http://127.0.0.1:4321/?root=old', null), '/');
});

test('formatDocumentTitle formats selected workspace name and unselected fallback', () => {
  assert.equal(formatDocumentTitle(null), BASE_DOCUMENT_TITLE);
  assert.equal(formatDocumentTitle(''), BASE_DOCUMENT_TITLE);
  assert.equal(formatDocumentTitle('D:\\git\\ai\\MattSkills'), `MattSkills - ${BASE_DOCUMENT_TITLE}`);
  assert.equal(formatDocumentTitle('/home/user/demo-app/'), `demo-app - ${BASE_DOCUMENT_TITLE}`);
});

test('isInstanceExpiredResponse matches only 409 INSTANCE_EXPIRED', () => {
  assert.equal(isInstanceExpiredResponse(409, { code: INSTANCE_EXPIRED_CODE }), true);
  assert.equal(isInstanceExpiredResponse(409, { error: 'other' }), false);
  assert.equal(isInstanceExpiredResponse(404, { code: INSTANCE_EXPIRED_CODE }), false);
  assert.equal(isInstanceExpiredResponse(200, { code: INSTANCE_EXPIRED_CODE }), false);
});
