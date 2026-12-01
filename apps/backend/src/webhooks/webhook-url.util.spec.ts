import { BadRequestException } from '@nestjs/common';
import {
  assertSafeWebhookUrl,
  assertSafeWebhookUrlSyntax,
  isPrivateOrReservedIp,
} from './webhook-url.util';

describe('webhook-url.util (SSRF guard)', () => {
  describe('isPrivateOrReservedIp', () => {
    it.each([
      '127.0.0.1',
      '127.255.255.254',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:10.0.0.5',
      '64:ff9b::169.254.169.254',
    ])('blocks private/reserved IP %s', (ip) => {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    });

    it.each([
      '8.8.8.8',
      '1.1.1.1',
      '93.184.216.34',
      '2606:2800:220:1:248:1893:25c8:1946',
    ])('allows public IP %s', (ip) => {
      expect(isPrivateOrReservedIp(ip)).toBe(false);
    });
  });

  describe('assertSafeWebhookUrlSyntax', () => {
    it.each([
      'http://example.com/hook',
      'https://localhost/hook',
      'https://sub.localhost/hook',
      'https://service.internal/hook',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://127.0.0.1/hook',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.1/hook',
      'https://192.168.0.1/hook',
      'https://[::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
      'https://user:pass@example.com/hook',
      'https://0x7f000001/hook',
    ])('rejects disallowed URL %s', (url) => {
      expect(() => assertSafeWebhookUrlSyntax(url)).toThrow(
        BadRequestException,
      );
    });

    it('accepts a public HTTPS URL', () => {
      const parsed = assertSafeWebhookUrlSyntax(
        'https://hooks.example.com/ordo',
      );
      expect(parsed.hostname).toBe('hooks.example.com');
    });
  });

  describe('assertSafeWebhookUrl (DNS)', () => {
    it('rejects hostnames that resolve to private IPs', async () => {
      const lookup = jest
        .fn()
        .mockResolvedValue([{ address: '169.254.169.254' }]);
      await expect(
        assertSafeWebhookUrl('https://evil.example.com/hook', {
          requireDnsResolution: true,
          dnsLookup: lookup,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects if ANY resolved IP is private (dual-stack / round-robin)', async () => {
      const lookup = jest
        .fn()
        .mockResolvedValue([
          { address: '93.184.216.34' },
          { address: '10.0.0.2' },
        ]);
      await expect(
        assertSafeWebhookUrl('https://dual.example.com/hook', {
          requireDnsResolution: true,
          dnsLookup: lookup,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('fails closed on DNS error when requireDnsResolution is true', async () => {
      const lookup = jest.fn().mockRejectedValue(new Error('ENOTFOUND'));
      await expect(
        assertSafeWebhookUrl('https://nonexistent.example/hook', {
          requireDnsResolution: true,
          dnsLookup: lookup,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows public DNS resolution', async () => {
      const lookup = jest
        .fn()
        .mockResolvedValue([{ address: '93.184.216.34' }]);
      const parsed = await assertSafeWebhookUrl(
        'https://hooks.example.com/ordo',
        {
          requireDnsResolution: true,
          dnsLookup: lookup,
        },
      );
      expect(parsed.hostname).toBe('hooks.example.com');
    });
  });
});
