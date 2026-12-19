import { mkdirSync } from 'node:fs';
import { request, type FullConfig } from '@playwright/test';
import { SCREENSHOT_DIR, apiLogin, authHeaders } from './helpers';

interface Grant { companyId: string | null; departmentId: string | null; userId: string | null; allowed: boolean; allowedModels: string[] }

const COMPANY = process.env.E2E_COMPANY_NAME ?? 'IST Markets';
const PROVIDERS = ['freepik', 'magnific', 'envato_elements'];

/**
 * Idempotent preparation: the demo seed does not grant any provider access, so employees cannot use a provider
 * until an administrator grants it. This grants the demo company access to the demo providers (if missing).
 */
export default async function globalSetup(config: FullConfig) {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const baseURL = config.projects[0]?.use.baseURL ?? 'http://localhost:3000';
  const api = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL } });
  try {
    const token = await apiLogin(api, 'admin');
    const headers = authHeaders(token);
    const companies = (await (await api.get('/api/v1/companies?pageSize=100', { headers })).json()) as { data: { id: string; name: string }[] };
    const company = companies.data.find((c) => c.name === COMPANY);
    if (!company) throw new Error(`Demo company "${COMPANY}" not found. Seed the API database first.`);
    for (const key of PROVIDERS) {
      const res = await api.get(`/api/v1/providers/${key}/access`, { headers });
      if (!res.ok()) continue;
      const grants = (await res.json()) as Grant[];
      if (grants.some((g) => g.companyId === company.id && !g.departmentId && !g.userId && g.allowed)) continue;
      const keep = grants.filter((g) => !(g.companyId === company.id && !g.departmentId && !g.userId)).map((g) => ({
        ...(g.userId ? { userId: g.userId } : g.departmentId ? { departmentId: g.departmentId } : { companyId: g.companyId }),
        allowed: g.allowed,
        ...(g.allowedModels.length ? { allowedModels: g.allowedModels } : {}),
      }));
      const put = await api.put(`/api/v1/providers/${key}/access`, { headers, data: { grants: [...keep, { companyId: company.id, allowed: true }] } });
      if (!put.ok()) throw new Error(`Could not grant ${key} access: ${put.status()} ${await put.text()}`);
    }
    await api.post('/api/v1/auth/logout', { headers }).catch(() => undefined);
  } finally {
    await api.dispose();
  }
}
