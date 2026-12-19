/** Lightweight liveness probe for container orchestration. Does not touch the API or any dependency. */
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ status: 'ok', service: 'ich-web' }, { headers: { 'Cache-Control': 'no-store' } });
}
