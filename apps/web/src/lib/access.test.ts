import { describe, expect, it } from 'vitest';
import { ACCESS_SWITCHES, applySwitches, canManageAccount, DEFAULT_ACCESS, switchesOn, switchState } from './access';

const get = (key: string) => ACCESS_SWITCHES.find((s) => s.key === key)!;

describe('access switches', () => {
  it('own permissions belong to exactly one switch', () => {
    const own = ACCESS_SWITCHES.flatMap((s) => s.own);
    expect(new Set(own).size).toBe(own.length);
  });

  it('a new account can search and download without any management permission', () => {
    const permissions = applySwitches([], DEFAULT_ACCESS);
    expect(permissions).toEqual(['assets.manage', 'assets.view', 'downloads.execute', 'downloads.request', 'licenses.view', 'providers.freepik.access', 'resources.search']);
    expect(switchesOn(permissions)).toEqual([...DEFAULT_ACCESS]);
  });

  it('switching one service off keeps what the other services still need', () => {
    const both = applySwitches([], ['stock', 'envato', 'aiImages', 'upscale']);
    expect(applySwitches(both, ['envato', 'upscale'])).toEqual(['ai.upscale', 'downloads.request', 'providers.envato_elements.access', 'providers.magnific.access', 'resources.search']);
    expect(applySwitches(both, [])).toEqual([]);
  });

  it('shows partial access and leaves it alone until its switch is changed', () => {
    const auditor = ['audit.view', 'credits.view', 'employees.view', 'reports.view'];
    expect(switchState(get('people'), auditor)).toBe('partial');
    expect(applySwitches(auditor, [...switchesOn(auditor), 'stock'])).toEqual(expect.arrayContaining(auditor));
    expect(applySwitches(auditor, [...switchesOn(auditor), 'stock'])).not.toContain('employees.manage');
    expect(applySwitches(auditor, ['audit'])).toEqual(['audit.view']);
  });

  it('only administrators may change administrators or accounts with wider access', () => {
    const admin = { isAdmin: true, permissions: [] };
    const hr = { isAdmin: false, permissions: ['employees.manage', 'resources.search'] };
    expect(canManageAccount(admin, admin)).toBe(true);
    expect(canManageAccount(hr, admin)).toBe(false);
    expect(canManageAccount(hr, { isAdmin: false, permissions: ['settings.manage'] })).toBe(false);
    expect(canManageAccount(hr, { isAdmin: false, permissions: ['resources.search'] })).toBe(true);
  });
});
