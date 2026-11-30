import { describe, expect, it } from 'vitest';
import { isAutomatedClient } from './analyticsLoader';

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

describe('isAutomatedClient', () => {
  it('counts ordinary browsers', () => {
    for (const userAgent of [
      CHROME,
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:132.0) Gecko/20100101 Firefox/132.0',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
      // A phone brand, not a crawler.
      'Mozilla/5.0 (Linux; Android 13; CUBOT X70) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    ]) {
      expect(isAutomatedClient({ webdriver: false, userAgent })).toBe(false);
    }
  });

  it('skips a browser driven by WebDriver, whatever its user agent', () => {
    expect(isAutomatedClient({ webdriver: true, userAgent: CHROME })).toBe(
      true,
    );
  });

  it('skips headless browsers, crawlers and HTTP libraries', () => {
    for (const userAgent of [
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/130.0.0.0 Safari/537.36',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
      'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
      'python-requests/2.32.3',
      'curl/8.9.1',
      '',
    ]) {
      expect(isAutomatedClient({ userAgent })).toBe(true);
    }
  });

  it('keeps counting Lighthouse so lab runs match what visitors load', () => {
    expect(
      isAutomatedClient({
        userAgent: `${CHROME.replace('Windows NT 10.0; Win64; x64', 'Linux; Android 11; moto g power (2022)')} Chrome-Lighthouse`,
      }),
    ).toBe(false);
  });
});
