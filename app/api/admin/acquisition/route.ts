import { getCloudflareContext } from '@opennextjs/cloudflare';
import { drizzle } from 'drizzle-orm/d1';
import { NextResponse } from 'next/server';
import { getAuthorizedAdminEmail } from '@/lib/adminAuth';
import { buildAcquisitionReport, loadConversions } from '@/lib/conversions';
import { withD1Retry } from '@/lib/d1Retry';

const ALLOWED_DAYS = new Set([7, 30, 90, 365]);

/** Submissions, purchases and revenue by acquisition source (admin Acquisition tab). */
export async function GET(req: Request) {
  try {
    if (!(await getAuthorizedAdminEmail())) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }

    const requested = Number(new URL(req.url).searchParams.get('days'));
    const days = ALLOWED_DAYS.has(requested) ? requested : 30;

    const { env } = await getCloudflareContext();
    if (!env?.DB) throw new Error('Database binding not found');
    const db = drizzle(env.DB as any);

    // D1 sheds reads at the cron ticks ("D1 DB is overloaded"), which left the
    // Acquisition tab stuck on "could not be loaded" (Dec 2026).
    const rows = await withD1Retry('admin acquisition', () =>
      loadConversions(db, days),
    );
    return NextResponse.json(buildAcquisitionReport(rows, days));
  } catch (error) {
    console.error('Admin acquisition error:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 },
    );
  }
}
