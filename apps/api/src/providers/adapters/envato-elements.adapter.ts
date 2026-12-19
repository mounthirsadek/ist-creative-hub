import { AdapterContext, CapabilityMap, LicenseInfo, ModelInfo, NO_CAPABILITIES, ProviderAdapter, ProviderError, VerifyResult } from '../provider.types';

/**
 * Envato Elements — MANUAL workflow adapter.
 *
 * Envato Elements publishes no API for searching, downloading or licensing items (the Envato *Market* API is a
 * different product and does not cover Elements). This adapter therefore automates nothing against Envato:
 * it validates official item URLs and drives an internal request → approval → "download on the official site
 * with your own licensed seat" → employee-reported completion → license-record workflow.
 *
 * It deliberately contains no HTTP client. If Envato grants the organization an authorised API or enterprise
 * integration, implement `search` / `getDownload` here and flip the capability flags — nothing else changes.
 */
export class EnvatoElementsAdapter implements ProviderAdapter {
  readonly key = 'envato_elements';
  readonly isMock = false;

  capabilities(): CapabilityMap {
    return { ...NO_CAPABILITIES, verifyConnection: 'manual', authentication: 'manual', resourceDetails: 'manual', download: 'manual', usageTracking: 'manual', licenseInfo: 'manual' };
  }

  async verifyConnection(_ctx: AdapterContext): Promise<VerifyResult> {
    return {
      status: 'MANUAL_WORKFLOW',
      message: 'Envato Elements has no public API. Seats are managed in the Envato team account; downloads are performed by each licensed employee on elements.envato.com and recorded here.',
      capabilities: this.capabilities(),
    };
  }

  models(): ModelInfo[] {
    return [];
  }

  estimateDownloadCredits(ctx: AdapterContext, resourceType?: string) {
    return ctx.creditRules.download?.[resourceType ?? 'default'] ?? ctx.creditRules.download?.default ?? 0;
  }

  estimateGenerationCredits(): number {
    throw new ProviderError('UNSUPPORTED', 'Envato Elements does not offer AI generation through this integration');
  }

  licenseInfo(): LicenseInfo {
    return {
      type: 'Envato Elements subscription licence',
      summary: 'Each use must be registered to a specific end product / project while the subscription is active. Licences are per registered use; items may not be redistributed or stockpiled.',
      url: 'https://elements.envato.com/license-terms',
      attributionRequired: false,
    };
  }

  restrictions(): string[] {
    return [
      'Download only with your own assigned Envato seat — never share logins or sessions.',
      'Register a licence for the specific project in Envato when downloading, then record it here.',
      'Do not upload Envato source files to the shared Asset Library or redistribute them.',
      'No automated or bulk downloading.',
    ];
  }

  parseResourceUrl(url: string) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new ProviderError('BAD_REQUEST', 'Enter a valid Envato Elements item URL');
    }
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'elements.envato.com') throw new ProviderError('BAD_REQUEST', 'The URL must be an https://elements.envato.com item page');
    const last = parsed.pathname.split('/').filter(Boolean).pop() ?? '';
    const match = /^(.+)-([A-Z0-9]{6,12})$/.exec(last);
    if (!match) throw new ProviderError('BAD_REQUEST', 'This does not look like an Envato Elements item page (expected …/item-name-ITEMID)');
    const title = match[1].replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    return { resourceId: match[2], title, canonicalUrl: `https://elements.envato.com/${last}` };
  }
}
