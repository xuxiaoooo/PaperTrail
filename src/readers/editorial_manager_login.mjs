const passwordPrompt = /Alternatively,?\s+use your username and password/i;
const cookieButtons = scope => [
  scope.locator('#onetrust-accept-btn-handler'),
  scope.getByText(/^(?:Accept\s*Cookies|接受\s*Cookies)$/i).first()
];

export async function installCookieHandlers(page) {
  for (const button of cookieButtons(page)) {
    await page.addLocatorHandler(button, () => button.click());
  }
}

export async function dismissFrameCookies(page) {
  for (const frame of page.frames()) {
    // A manual click in the main frame triggers its own handler and then waits
    // for the already dismissed button to become visible again.
    if (frame === page.mainFrame()) continue;
    for (const button of cookieButtons(frame)) {
      try {
        if (await button.isVisible()) await button.click({timeout: 2000});
      } catch (error) {
        // Login can replace the content frame while checking its banner.
        if (frame.isDetached()) break;
        if (error.name !== 'TimeoutError' || await button.isVisible()) throw error;
      }
    }
  }
}

// Recognize the login form and author pages across EM's top page and content frame.
export async function ensureEditorialManagerLogin(page, input, {
  onStage = () => {}, timeout = input.interactive ? 120000 : 20000
} = {}) {
  let deadline = Date.now() + timeout, submitted = false, openedLogin = false, credentialsRejected = false;
  try {
    while (Date.now() < deadline) {
      if (page.isClosed()) throw new Error('login_incomplete');
      await dismissFrameCookies(page);
      const frames = page.frames();
      for (const frame of frames) {
        if (await frame.getByText('The Username or Password you entered does not match any records in our database.',
          {exact: true}).first().isVisible().catch(() => false)) {
          credentialsRejected = true;
          if (!input.interactive) throw new Error('invalid_credentials');
        }
        if (await frame.locator('#logoutLink').isVisible().catch(() => false) ||
            await frame.getByRole('link', {name: /^Log\s*out$/i}).first().isVisible().catch(() => false) ||
            await frame.getByRole('button', {name: /^Log\s*out$/i}).first().isVisible().catch(() => false) ||
            await frame.getByText(/^Log\s*out$/i).first().isVisible().catch(() => false) ||
            await frame.getByRole('heading', {name: 'Author Main Menu', exact: true}).first().isVisible().catch(() => false) ||
            await frame.locator('#datatable').isVisible().catch(() => false)) return;
      }
      if (!submitted) {
        let formFound = false;
        for (const frame of frames) {
          const password = frame.locator('input[type="password"]:visible').first();
          // Some journals render this as a disclosure or text link.
          const passwordLogin = frame.getByRole('button', {name: passwordPrompt})
            .or(frame.getByText(passwordPrompt)).filter({visible: true}).first();
          if (!await password.isVisible().catch(() => false) &&
              await passwordLogin.isVisible().catch(() => false) &&
              await passwordLogin.getAttribute('aria-expanded') !== 'true') {
            await passwordLogin.click();
          }
          const username = frame.locator('input[name="username" i]:visible, input[id="username" i]:visible').first();
          const authorLogin = frame.getByRole('button', {name: /^Author Login$/i}).first();
          if (!await password.isVisible().catch(() => false) || !await username.isVisible().catch(() => false) ||
              !await authorLogin.isVisible().catch(() => false)) continue;
          formFound = true;
          // With an interactive window, the user can finish login themselves.
          if (!input.username || !input.password) break;
          onStage('credentials');
          await username.fill(input.username);
          await password.fill(input.password);
          input.password = '';
          await authorLogin.click();
          submitted = true;
          onStage('signed-in');
          deadline = Date.now() + (input.interactive ? 120000 : 60000);
          break;
        }
        if (!formFound && !openedLogin) {
          for (const frame of frames) {
            const login = frame.getByRole('link', {name: /^Login$/i}).first();
            if (await login.isVisible().catch(() => false)) {
              await login.click();
              openedLogin = true;
              break;
            }
          }
        }
      }
      await page.waitForTimeout(250);
    }
    throw new Error(credentialsRejected ? 'invalid_credentials' : 'login_incomplete');
  } finally {
    input.password = '';
  }
}
