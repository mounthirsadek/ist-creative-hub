import { PrismaClient } from '@prisma/client';
import { EnvatoElementsAdapter } from '../providers/adapters/envato-elements.adapter';
import { FreepikStockAdapter } from '../providers/adapters/freepik-stock.adapter';
import { MagnificAiAdapter } from '../providers/adapters/magnific-ai.adapter';

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const PROVIDER_SEED = [
  {
    key: 'envato_elements', name: 'Envato Elements', integrationType: 'MANUAL' as const, websiteUrl: 'https://elements.envato.com', docsUrl: 'https://elements.envato.com/license-terms',
    description: 'Subscription library of creative assets. Envato Elements has no public download API (the Envato Market API is a different product), so the hub runs a compliant manual workflow: employees request items, download them with their own assigned seat on the official site and record the licence here.',
    policy: { title: 'Envato Elements — acceptable use', content: 'I will only download Envato Elements items using the seat that was personally assigned to me, signed in on the official Envato website. I will not share my Envato login, cookies or session with anyone or with any tool. Every item I download will be confirmed in IST Creative Hub, and I will register a licence on the Envato website for each end use as required by the Envato Elements licence terms. I will not redistribute source files, and I will not use items for work the subscription does not cover.' },
  },
  {
    key: 'freepik', name: 'Magnific Stock (Freepik)', integrationType: 'API' as const, websiteUrl: 'https://www.freepik.com', docsUrl: 'https://docs.magnific.com',
    description: 'Stock photos, vectors, PSDs, icons and videos through the official API (served from the Magnific API platform). API usage is billed separately from website subscription benefits.',
    policy: { title: 'Freepik — acceptable use', content: 'I will access Freepik content only through IST Creative Hub or my own authorised account. Downloads are for legitimate company work and must follow the Freepik licence (including attribution where required for free content). I will not redistribute or resell source files, build a competing library, or use content for work the licence does not cover. I understand that every download is recorded and may consume credits.' },
  },
  {
    key: 'magnific', name: 'Magnific AI', integrationType: 'API' as const, websiteUrl: 'https://www.magnific.com', docsUrl: 'https://docs.magnific.com',
    description: 'AI image generation, upscaling and enhancement through the official Magnific API. Each API generation is charged by the provider; website plan credits and API billing are separate.',
    policy: { title: 'Magnific AI — acceptable use', content: 'I will use AI generation only for legitimate company work. I will not submit confidential, personal or third-party material that I do not have the right to process, nor prompts that are unlawful, deceptive or infringe the rights of others. I understand that each generation consumes credits, that outputs are recorded with their prompt and settings, and that I must review outputs for accuracy, brand fit and rights before publishing.' },
  },
];

function capabilitiesFor(key: string) {
  // Adapters are the single source of truth for what a provider can do; the catalogue row mirrors them for display.
  if (key === 'envato_elements') return new EnvatoElementsAdapter().capabilities();
  const noClient = null as never;
  return key === 'freepik' ? new FreepikStockAdapter(noClient).capabilities() : new MagnificAiAdapter(noClient).capabilities();
}

/** Idempotent reference data: the provider catalogue and the organization. */
export async function bootstrapOrganization(prisma: PrismaClient, opts: { name: string }) {
  for (const p of PROVIDER_SEED) {
    const data = { name: p.name, description: p.description, websiteUrl: p.websiteUrl, docsUrl: p.docsUrl, integrationType: p.integrationType, capabilities: capabilitiesFor(p.key) as object };
    const provider = await prisma.provider.upsert({ where: { key: p.key }, update: data, create: { key: p.key, ...data } });
    await prisma.providerPolicy.upsert({ where: { providerId_version: { providerId: provider.id, version: 1 } }, update: {}, create: { providerId: provider.id, version: 1, ...p.policy } });
  }

  const organization = await prisma.organization.upsert({ where: { slug: slugify(opts.name) }, update: {}, create: { name: opts.name, slug: slugify(opts.name) } });
  // Business rows are filed under one internal record per organization.
  const company =
    (await prisma.company.findFirst({ where: { organizationId: organization.id, deletedAt: null }, orderBy: { createdAt: 'asc' } })) ??
    (await prisma.company.create({ data: { organizationId: organization.id, name: opts.name, slug: slugify(opts.name) } }));
  return { organization, company };
}
