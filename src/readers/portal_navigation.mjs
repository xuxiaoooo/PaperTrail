// Only classify failures here. The backend owns the shared retry deadline.
export async function openPortal(page,url,input,waitUntil='domcontentloaded') {
  const response=await page.goto(url,{waitUntil});
  const status=response?.status();
  const title=await page.title().catch(()=>'');
  if ([403,429].includes(status) || /just a moment|请稍候|verify you are human|security check|attention required.*cloudflare/i.test(title)) {
    if (!input.interactive) throw new Error('verification_required');
  } else if ([408,500,502,503,504].includes(status)) {
    throw new Error('site_unavailable');
  }
  return response;
}

export function portalFailure(error,input) {
  const message=String(error.message).split('\n')[0];
  if (message==='verification_required'||message==='site_unavailable') return message;
  if (/page crashed|browser has disconnected|target crashed/i.test(message)) return 'site_unavailable';
  if (message==='window_closed' || /target (?:page, context or browser )?(?:has been )?closed|browser has been closed/i.test(message))
    return input.interactive ? 'window_closed' : 'site_unavailable';
  if (/net::ERR_(?:CONNECTION_(?:RESET|CLOSED|REFUSED|TIMED_OUT|ABORTED)|TIMED_OUT|NETWORK_CHANGED|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|EMPTY_RESPONSE|ADDRESS_UNREACHABLE)\b/.test(message) ||
      (error.name==='TimeoutError' && /^page\.(goto|reload):/.test(message))) return 'site_unavailable';
  return null;
}
