import assert from 'node:assert/strict';
import {openPortal,portalFailure} from '../../src/readers/portal_navigation.mjs';

const page=(status,title='')=>({goto:async()=>({status:()=>status}),title:async()=>title});
const url='https://journal.example.test';
for(const status of [403,429]){
  await assert.rejects(openPortal(page(status),url,{}),/verification_required/);
  assert.equal((await openPortal(page(status),url,{interactive:true})).status(),status);
}
for(const status of [200,503])
  await assert.rejects(openPortal(page(status,'Just a moment...'),url,{}),/verification_required/);
await assert.rejects(openPortal(page(502),url,{}),/site_unavailable/);
const timeout=message=>Object.assign(new Error(message),{name:'TimeoutError'});
for(const error of [timeout('page.goto: Timeout 20000ms exceeded'),new Error('page.goto: net::ERR_NETWORK_CHANGED'),new Error('Page crashed')])
  assert.equal(portalFailure(error,{}),'site_unavailable');
for(const error of [timeout('locator.waitFor: Timeout'), new Error('credentials_rejected'),new Error('net::ERR_CERT_INVALID')])
  assert.equal(portalFailure(error,{}),null);
const closed=new Error('Target page, context or browser has been closed');
assert.equal(portalFailure(closed,{}),'site_unavailable');
assert.equal(portalFailure(closed,{interactive:true}),'window_closed');
console.log('Network errors, verification, user cancellation and login failures are distinguished.');
