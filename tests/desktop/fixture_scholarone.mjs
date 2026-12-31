// Run the production reader in a real browser with no external portal requests.
import assert from 'node:assert/strict';
import {chromium as chrome} from 'playwright-core';

export const chromium={
  async launchPersistentContext(profile, options){
    assert.equal(options.headless,true);
    const context=await chrome.launchPersistentContext(profile,options);
    await context.route('**/*',route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==='/challenge')return route.fulfill({status:403,contentType:'text/html',body:'<title>Just a moment...</title>'});
      if(path!=='/sample')return route.abort();
      return route.fulfill({contentType:'text/html',body:
        '<h2>Submitted Manuscripts</h2><div id="authorDashboardQueue_wrapper">'+
        '<table id="authorDashboardQueue"><tbody><tr id="queue_1">'+
        '<td data-label="id">TEST-123</td><td data-label="title">Sample title</td>'+
        '<td data-label="status"><span class="pagecontents">Under Review</span></td>'+
        '</tr></tbody></table></div>'});
    });
    return context;
  }
};
