import { describe, expect, it } from 'vitest';
import { parseDomainConnectLink } from './domain-connect';

const origin = 'https://dns.example';
const path = '/v2/domainTemplates/providers/site.example/services/web/apply';

describe('parseDomainConnectLink', () => {
  it('accepts a DNS provider prefix and preserves the exact signed link', () => {
    const href = `${origin}/connect${path}?domain=example.com&state=unused%2f+ok&sig=abc%2B%2F%3D&key=_key`;
    expect(parseDomainConnectLink(href)).toEqual({
      href,
      origin,
      domain: 'example.com',
    });
  });

  it('shows the ASCII form of an internationalized zone without modifying the link', () => {
    const href = `${origin}${path}?domain=b%C3%BCcher.example`;
    expect(parseDomainConnectLink(href)).toEqual({
      href,
      origin,
      domain: 'xn--bcher-kva.example',
    });
  });

  it.each([
    'javascript:alert(1)',
    `http://dns.example${path}?domain=example.com`,
    `https://dns.example@other.example${path}?domain=example.com`,
    `${origin}/apply?domain=example.com`,
    `${origin}${path}/later?domain=example.com`,
    `${origin}${path}?domain=example.com#fragment`,
    `${origin}${path}`,
    `${origin}${path}?domain=`,
    `${origin}${path}?domain=example.com&domain=other.example`,
    `${origin}${path}?domain=127.1`,
    `${origin}${path}?domain=example.com%2Fpath`,
    `${origin}${path}?domain=bad..example`,
  ])('rejects %s', (href) => {
    expect(parseDomainConnectLink(href)).toBeUndefined();
  });
});
