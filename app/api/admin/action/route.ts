import { getCloudflareContext } from '@opennextjs/cloudflare';
import { and, eq, ne } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  adminAudit,
  reports,
  reviews,
  servers,
  stdioVerifications,
  upvoteRecords,
  users,
  viewRecords,
} from '../../../../db/schema';
import { getAuthorizedAdminEmail } from '../../../../lib/adminAuth';
import { generateListingContent } from '../../../../lib/aiContent';
import {
  recordHumanDecision,
  snapshotGateDecision,
} from '../../../../lib/autoDecision';
import { DEFAULT_SUBMIT_CATEGORY } from '../../../../lib/categories';
import { withD1Retry } from '../../../../lib/d1Retry';
import { cleanListingDescription } from '../../../../lib/description';
import { recheckEndpointNow } from '../../../../lib/endpointRecheck';
import { computeFeaturedUntil } from '../../../../lib/featuredGrant';
import { OFFICIAL_SOURCES } from '../../../../lib/featuredStatus';
import { getGithubToken } from '../../../../lib/githubAuth';
import {
  forgetIndexNowUrls,
  listingUrl,
  notifyListingIndexedInBackground,
} from '../../../../lib/indexnow';
import {
  mayReplaceInstall,
  personInstallColumns,
} from '../../../../lib/installSource';
import {
  readInstallSource,
  updateServerAndInstallSource,
} from '../../../../lib/installSourceSql';
import {
  approvePendingListing,
  rejectPendingListing,
} from '../../../../lib/listingApproval';
import { notifyListingApproved } from '../../../../lib/listingApprovalNotify';
import {
  fetchGithubReadme,
  parseGithubUrl,
} from '../../../../lib/listingEnrich';
import { refreshListingPageInBackground } from '../../../../lib/listingPageRefresh';
import { resolveCanonicalMergeTarget } from '../../../../lib/listingRedirect';
import { recordModeration } from '../../../../lib/moderationLog';
import { MODERATION_REASONS } from '../../../../lib/moderationReasons';
import { sendNotificationEmail } from '../../../../lib/notify';
import {
  editChangesWriteupInputs,
  parsePendingRevision,
  pendingRevisionToDbPatch,
} from '../../../../lib/pendingRevision';
import { WITHDRAWN_STATUS } from '../../../../lib/servability';
import {
  PRICING_MODELS,
  PRICING_NOTES_MAX_CHARS,
  pricingEditPatch,
} from '../../../../lib/serverEnums';
import { parseServerTools } from '../../../../lib/servers';
import { setupStepsEditPatch } from '../../../../lib/setupSteps';
import { upsertSignals } from '../../../../lib/signalStore';
import { getAppUrl } from '../../../../lib/stripe';
import { blockSubmitter } from '../../../../lib/submitterBlocks';
import { classifyTags } from '../../../../lib/tagClassifier';
import { isSafeSubmissionUrl, normalizeUrl } from '../../../../lib/urlSafety';
import { toggleWebsiteBacklink } from '../../../../lib/verification';
import { websiteUrlEditPatch } from '../../../../lib/websiteUrlEdit';

const actionSchema = z.object({
  id: z.string().min(1),
  action: z.enum([
    'approve',
    'reject',
    'set_premium',
    'unset_premium',
    'edit',
    'unpublish',
    'republish',
    'withdraw',
    'delete',
    'feature',
    'unfeature',
    'enrich_ai',
    'approve_edit',
    'reject_edit',
    'approve_claim',
    'reject_claim',
    'approve_logo',
    'reject_logo',
    'approve_screenshot',
    'reject_screenshot',
    'resend_approval',
    'set_official',
    'toggle_reciprocal_badge',
    'check_health',
    'approve_review_comment',
    'reject_review_comment',
    'delete_review',
    'mark_report_reviewed',
    'dismiss_report',
    'merge_duplicate',
    'block_submitter',
  ]),
  fields: z
    .object({
      name: z.string().trim().min(1).max(200).optional(),
      description: z.string().trim().min(1).max(2000).optional(),
      category: z.string().trim().min(1).max(100).optional(),
      url: z.string().trim().min(1).optional(),
      websiteUrl: z.string().trim().optional(),
      /** The hosted MCP endpoint; '' clears it. */
      remoteEndpointUrl: z.string().trim().max(2000).optional(),
      /** '' clears the pricing (the page then shows none). */
      pricingModel: z.enum(PRICING_MODELS).or(z.literal('')).optional(),
      pricingNotes: z.string().trim().max(PRICING_NOTES_MAX_CHARS).optional(),
      targetId: z.string().trim().min(1).optional(),
      /** lib/setupSteps.ts text format; '' clears the steps. */
      setupSteps: z.string().max(12_000).optional(),
      setupNote: z.string().trim().max(400).optional(),
      setupSourceUrl: z.string().trim().max(2000).optional(),
      /** The install command (npx, uvx, docker…); '' hands the install back to the automated passes. */
      installCommand: z.string().trim().max(80).optional(),
      installArgs: z
        .array(z.string().trim().min(1).max(500))
        .max(40)
        .optional(),
      /** set_official: why the vendor publishes it, and the page checked. */
      officialSource: z.enum(OFFICIAL_SOURCES).optional(),
      officialEvidenceUrl: z.string().trim().url().max(2000).optional(),
    })
    .optional(),
  /** set_official: grant (true, needs officialSource + officialEvidenceUrl) or revoke. */
  official: z.boolean().optional(),
  days: z.number().int().min(1).max(365).optional(),
  reason: z.string().trim().max(2000).optional(),
  /** Reject/unpublish reason codes, recorded for gate tuning (lib/moderationLog.ts). */
  reasons: z.array(z.enum(MODERATION_REASONS)).max(6).optional(),
  reasonNote: z.string().trim().max(500).optional(),
  /** block_submitter: also block the email's domain (never a webmail provider). */
  blockDomain: z.boolean().optional(),
  /** Which admin screen sent a reject/unpublish. */
  source: z.enum(['modal', 'triage', 'listings']).optional(),
});

/** Actions whose `id` is a reviews/reports row, not a listing. */
const NON_LISTING_ACTIONS = new Set<string>([
  'approve_review_comment',
  'reject_review_comment',
  'delete_review',
  'mark_report_reviewed',
  'dismiss_report',
]);

const MESSAGES: Record<string, string> = {
  approve: 'Listing approved.',
  reject: 'Listing rejected.',
  set_premium: 'Marked premium.',
  unset_premium: 'Premium removed.',
  edit: 'Listing updated.',
  unpublish: 'Listing unpublished.',
  republish: 'Listing republished.',
  withdraw: 'Listing withdrawn: every public URL now 404s.',
  merge_duplicate: 'Listing merged as duplicate and redirected.',
  delete: 'Listing permanently deleted.',
  feature: 'Featured placement granted.',
  unfeature: 'Featured placement removed.',
  enrich_ai: 'AI enrichment generated and applied.',
  approve_edit: 'Edit approved and applied.',
  reject_edit: 'Edit rejected.',
  approve_claim: 'Claim approved.',
  reject_claim: 'Claim rejected.',
  approve_logo: 'Logo approved.',
  reject_logo: 'Logo rejected.',
  approve_screenshot: 'Screenshot approved.',
  reject_screenshot: 'Screenshot rejected.',
  resend_approval: 'Approval email resent.',
  set_official: 'Official status updated.',
  toggle_reciprocal_badge: 'Verified (reciprocal badge) status updated.',
  check_health: 'Health check completed.',
  approve_review_comment: 'Review comment approved.',
  reject_review_comment: 'Review comment rejected.',
  delete_review: 'Review deleted.',
  mark_report_reviewed: 'Report marked as reviewed.',
  dismiss_report: 'Report dismissed.',
  block_submitter: 'Submitter blocked.',
};

/**
 * Regenerates a listing's summary, overview, use cases, features, FAQ and
 * writeup from its current description, README and tools, and stores them.
 * The "Enrich" button and an approved owner edit both run it.
 */
async function rewriteListingContent(
  db: ReturnType<typeof drizzle>,
  server: typeof servers.$inferSelect,
) {
  const parsedUrl = parseGithubUrl(server.url);
  let readme: string | null = null;
  if (parsedUrl) {
    const token = await getGithubToken();
    readme = await fetchGithubReadme(
      parsedUrl.owner,
      parsedUrl.repo,
      token,
      parsedUrl,
    );
  }
  if (!readme && server.description) {
    readme = server.description;
  }

  const tools = parseServerTools(server.tools);
  const outcome = await generateListingContent({
    name: server.name,
    category: server.category || '',
    url: server.url,
    description: cleanListingDescription(server.description || ''),
    readme: readme || '',
    tools,
    remoteEndpointUrl: server.remoteEndpointUrl,
  });

  if (outcome.status !== 'ok')
    return { ok: false as const, reason: outcome.reason };

  const content = outcome.content;
  const now = new Date();

  const updates: Record<string, any> = {
    aiSummary: content.summary,
    aiOverview: content.overview || null,
    aiUseCases: content.useCases.length
      ? JSON.stringify(content.useCases)
      : null,
    aiFeatures: content.features.length
      ? JSON.stringify(content.features)
      : null,
    aiFaq: content.faq.length ? JSON.stringify(content.faq) : null,
    aiEnvVars: content.envVars.length ? JSON.stringify(content.envVars) : null,
    aiFaqAt: now,
    aiEnrichedAt: now,
  };
  // The Documentation block. This action generated a new writeup and
  // dropped it, so the block kept describing the old README while
  // aiEnrichedAt: now held the cron's own rewrite back another 30 days
  // (Winly, Dec 2026). An empty doc means the model's writeup was
  // rejected (lib/aiContent.ts clampDoc): keep the one already live.
  if (content.doc) {
    updates.aiDoc = content.doc;
    updates.aiDocAt = now;
  }
  // Fill only, as in the ai-content cron: regenerating the copy must not
  // replace pricing or auth an owner or admin set.
  if (content.pricingModel && !server.pricingModel)
    updates.pricingModel = content.pricingModel;
  if (content.authType && !server.authType) updates.authType = content.authType;
  if (content.license) updates.license = content.license;
  if (content.compatibleClients && content.compatibleClients.length > 0) {
    updates.compatibleClients = JSON.stringify(content.compatibleClients);
  }
  if (content.category && server.category === DEFAULT_SUBMIT_CATEGORY) {
    updates.category = content.category;
  }

  updates.installExtractedAt = now;
  const install = content.install;
  const owner = {
    setupSource: server.setupSource,
    installSource: await readInstallSource(db, server.id),
  };
  if (!mayReplaceInstall(owner, 'llm')) {
    // The registry's, owner's or admin's install stays (lib/installSource.ts).
  } else if (install) {
    updates.installSource = 'llm';
    updates.installKind = install.kind;
    updates.installCommand =
      install.kind === 'stdio' ? (install.command ?? null) : null;
    updates.installArgs =
      install.kind === 'stdio' && install.args && install.args.length > 0
        ? JSON.stringify(install.args)
        : null;
    updates.installPackage = install.package ?? null;
    updates.installConfidence = install.confidence;
  } else {
    updates.installKind = null;
    updates.installCommand = null;
    updates.installArgs = null;
    updates.installPackage = null;
    updates.installConfidence = null;
    updates.installSource = null;
  }

  // Fixed-vocabulary tags, confirmed by Jev (lib/tagClassifier.ts);
  // null means Jev was unavailable, so existing tags stay.
  const tags = await classifyTags({
    name: server.name,
    description: server.description,
    url: server.url,
    aiSummary: content.summary,
    aiOverview: content.overview,
    tools: server.tools,
    installKind:
      'installKind' in updates ? updates.installKind : server.installKind,
    installCommand:
      'installCommand' in updates
        ? updates.installCommand
        : server.installCommand,
    remoteEndpointUrl: server.remoteEndpointUrl,
  });
  if (tags) updates.tags = JSON.stringify(tags);

  await updateServerAndInstallSource(db, server.id, updates);
  return { ok: true as const, content, tags };
}

/** Rewrites the generated text from the row an approved edit just stored. */
async function rewriteApprovedEdit(db: ReturnType<typeof drizzle>, id: string) {
  try {
    const [server] = await db
      .select()
      .from(servers)
      .where(eq(servers.id, id))
      .limit(1);
    if (!server) return;
    const rewrite = await rewriteListingContent(db, server);
    if (rewrite.ok) refreshListingPageInBackground(id);
  } catch (error) {
    console.error('Rewrite after approved edit failed:', id, error);
  }
}

export async function POST(req: Request) {
  try {
    const adminEmail = await getAuthorizedAdminEmail();
    if (!adminEmail) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }

    const body = await req.json();
    const result = actionSchema.safeParse(body);

    if (!result.success) {
      const message = result.error.issues
        .map(
          (issue) => `${issue.path.join('.') || 'request'}: ${issue.message}`,
        )
        .join('; ');
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const {
      id,
      action,
      fields,
      days,
      reason,
      reasons,
      reasonNote,
      source,
      official,
      blockDomain,
    } = result.data;

    let env: CloudflareEnv | undefined;
    try {
      const ctx = await getCloudflareContext();
      env = ctx.env;
    } catch (_e) {
      throw new Error('Could not get Cloudflare context.');
    }

    if (!env?.DB) {
      throw new Error('Database binding not found');
    }

    const db = drizzle(env.DB as any);

    if (action === 'approve') {
      await snapshotGateDecision(db, id);
      // The status update is guarded on status = 'pending', so a retry after
      // D1 shed the first attempt can't approve twice (Dec 2026: an approve
      // failed outright while D1 was overloaded at a cron tick).
      const approved = await withD1Retry(`approve ${id}`, () =>
        approvePendingListing(db, id),
      );
      if (!approved) {
        return NextResponse.json(
          { error: 'Server not found or not in pending state.' },
          { status: 400 },
        );
      }
      await recordHumanDecision(db, id, 'approve');
    } else if (action === 'resend_approval') {
      // Re-send the approval email for an already-live listing (missed inbox, etc.).
      const rows = await db
        .select()
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      const server = rows[0];
      if (!server) {
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );
      }
      if (server.status !== 'active') {
        return NextResponse.json(
          { error: 'Can only resend approval for active listings.' },
          { status: 400 },
        );
      }

      const result = await notifyListingApproved({
        id: server.id,
        name: server.name,
        submitterEmail: server.submitterEmail,
        // Sequence is one_time — re-tagging is fine; enrollment won't re-fire if already enrolled.
        enrollInSequences: true,
      });

      if (!result.emailed) {
        return NextResponse.json(
          { error: result.reason || 'Could not send approval email.' },
          { status: 400 },
        );
      }

      return NextResponse.json({
        success: true,
        message: `Approval email resent via ${result.channel}.`,
      });
    } else if (action === 'reject') {
      await snapshotGateDecision(db, id);
      // The reason codes pick the email copy when the admin left the text
      // empty, and decide whether the submission is kept for an edit.
      const rejected = await withD1Retry(`reject ${id}`, () =>
        rejectPendingListing(db, id, {
          feedback: reason,
          reasons,
          note: reasonNote,
          source: source === 'triage' ? 'triage' : 'modal',
          decidedBy: adminEmail,
        }),
      );
      if (!rejected) {
        return NextResponse.json(
          { error: 'Server not found or not in pending state.' },
          { status: 400 },
        );
      }
      await recordHumanDecision(db, id, 'reject');
    } else if (action === 'set_premium' || action === 'unset_premium') {
      const updateResult = await db
        .update(servers)
        .set({ isPremium: action === 'set_premium' })
        .where(eq(servers.id, id))
        .returning();

      if (updateResult.length === 0) {
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );
      }
    } else if (action === 'edit') {
      if (!fields || Object.keys(fields).length === 0) {
        return NextResponse.json(
          { error: 'No fields provided.' },
          { status: 400 },
        );
      }

      const updates: Record<string, unknown> = {};
      if (fields.name !== undefined) updates.name = fields.name;
      if (fields.description !== undefined)
        updates.description = fields.description;
      if (fields.category !== undefined) updates.category = fields.category;
      if (fields.url !== undefined) {
        if (!isSafeSubmissionUrl(fields.url)) {
          return NextResponse.json(
            { error: 'Primary URL must be a public http(s) address.' },
            { status: 400 },
          );
        }
        updates.url = fields.url;
      }
      if (fields.websiteUrl !== undefined) {
        if (fields.websiteUrl && !isSafeSubmissionUrl(fields.websiteUrl)) {
          return NextResponse.json(
            { error: 'Website URL must be a public http(s) address.' },
            { status: 400 },
          );
        }
        const storedRows = await db
          .select({
            websiteUrl: servers.websiteUrl,
            readmeBadgeOk: servers.readmeBadgeOk,
          })
          .from(servers)
          .where(eq(servers.id, id))
          .limit(1);
        Object.assign(
          updates,
          websiteUrlEditPatch(
            storedRows[0] ?? { websiteUrl: null, readmeBadgeOk: false },
            fields.websiteUrl,
          ),
        );
      }

      if (fields.remoteEndpointUrl !== undefined) {
        const endpoint = normalizeUrl(fields.remoteEndpointUrl);
        if (endpoint && !isSafeSubmissionUrl(endpoint)) {
          return NextResponse.json(
            { error: 'MCP endpoint must be a public http(s) address.' },
            { status: 400 },
          );
        }
        // A new endpoint starts unproven; the health cron handshakes it (and
        // reads its tools) on its next pass, or "Check health" does it now.
        updates.remoteEndpointUrl = endpoint || null;
        updates.remoteEndpointHealthy = null;
        updates.remoteEndpointCheckedAt = null;
      }

      Object.assign(
        updates,
        pricingEditPatch({
          pricingModel: fields.pricingModel,
          pricingNotes: fields.pricingNotes,
        }),
      );

      if (fields.setupSteps !== undefined) {
        const sourceUrl = fields.setupSourceUrl ?? '';
        if (sourceUrl && !isSafeSubmissionUrl(sourceUrl)) {
          return NextResponse.json(
            { error: 'Setup source URL must be a public http(s) address.' },
            { status: 400 },
          );
        }
        Object.assign(
          updates,
          setupStepsEditPatch(
            {
              text: fields.setupSteps,
              note: fields.setupNote,
              sourceUrl,
            },
            'admin',
            new Date(),
          ),
        );
      }

      // An admin's install outranks every other writer (lib/installSource.ts).
      let installChanged = false;
      if (fields.installCommand !== undefined) {
        if (fields.installCommand === '') {
          Object.assign(updates, {
            installKind: null,
            installCommand: null,
            installArgs: null,
            installPackage: null,
            installConfidence: null,
            installSource: null,
            installExtractedAt: null,
          });
        } else {
          const install = personInstallColumns(
            fields.installCommand,
            fields.installArgs ?? [],
            'admin',
          );
          if (!install) {
            return NextResponse.json(
              { error: 'The install args must name the package to run.' },
              { status: 400 },
            );
          }
          Object.assign(updates, install);
        }
        installChanged = true;
      }

      if (Object.keys(updates).length === 0) {
        return NextResponse.json(
          { error: 'No valid fields to update.' },
          { status: 400 },
        );
      }

      // Who wrote the install lives in listing_signals (servers is at D1's
      // column cap); both land in one batch.
      const { installSource, ...serverUpdates } = updates;
      const [updateResult] = (await db.batch([
        db
          .update(servers)
          .set(serverUpdates)
          .where(eq(servers.id, id))
          .returning({ id: servers.id }),
        ...(installSource === undefined
          ? []
          : [
              upsertSignals(db, id, {
                installSource: installSource as string | null,
              }),
            ]),
      ] as any)) as [{ id: string }[]];

      if (updateResult.length === 0) {
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );
      }
      // The sandbox verdict was on the old command; no row reads as never
      // tested, which the batch picks up first.
      if (installChanged) {
        await db
          .delete(stdioVerifications)
          .where(eq(stdioVerifications.serverId, id));
      }
    } else if (action === 'unpublish' || action === 'republish') {
      const fromStatus = action === 'unpublish' ? 'active' : 'removed';
      const toStatus = action === 'unpublish' ? 'removed' : 'active';

      const updateResult = await db
        .update(servers)
        .set(
          action === 'republish'
            ? { status: toStatus, redirectTo: null }
            : { status: toStatus },
        )
        .where(and(eq(servers.id, id), eq(servers.status, fromStatus)))
        .returning();

      if (updateResult.length === 0) {
        return NextResponse.json(
          { error: `Server not found or not currently ${fromStatus}.` },
          { status: 400 },
        );
      }

      if (action === 'unpublish') {
        await recordModeration(db, {
          row: updateResult[0],
          action: 'unpublish',
          reasons: reasons ?? [],
          note: reasonNote,
          source: source ?? 'listings',
          decidedBy: adminEmail,
        });
      }

      // Republished listing should re-enter search indexes promptly. Coming
      // back from removed is a change even with the same writeup, so drop its
      // IndexNow state first.
      if (action === 'republish' && updateResult[0]) {
        await forgetIndexNowUrls(db, [listingUrl(id)]);
        notifyListingIndexedInBackground(db, updateResult[0]);
      }
    } else if (action === 'withdraw') {
      // An owner's takedown request. One-way on purpose: republish only
      // accepts 'removed' rows, so bringing it back takes a deliberate edit.
      const updateResult = await db
        .update(servers)
        .set({ status: WITHDRAWN_STATUS })
        .where(and(eq(servers.id, id), ne(servers.status, WITHDRAWN_STATUS)))
        .returning({ id: servers.id });

      if (updateResult.length === 0) {
        return NextResponse.json(
          { error: 'Server not found or already withdrawn.' },
          { status: 400 },
        );
      }
    } else if (action === 'block_submitter') {
      const blocked = await blockSubmitter(db, {
        serverId: id,
        blockDomain: blockDomain === true,
        reason: reason ?? '',
        admin: adminEmail,
      });
      if ('error' in blocked) {
        return NextResponse.json({ error: blocked.error }, { status: 400 });
      }
      return NextResponse.json({
        success: true,
        message: `Submitter blocked (${blocked.blocked.join(', ')}). ${blocked.rejected} pending listing(s) rejected.`,
      });
    } else if (action === 'merge_duplicate') {
      const targetId = fields?.targetId?.trim() ?? '';
      const resolved = await resolveCanonicalMergeTarget(
        id,
        targetId,
        async (lookupId) => {
          const rows = await db
            .select({
              id: servers.id,
              status: servers.status,
              redirectTo: servers.redirectTo,
            })
            .from(servers)
            .where(eq(servers.id, lookupId))
            .limit(1);
          return rows[0];
        },
      );
      if ('error' in resolved) {
        const status = resolved.error.includes('not found') ? 404 : 400;
        return NextResponse.json({ error: resolved.error }, { status });
      }

      const updateResult = await db
        .update(servers)
        .set({ status: 'removed', redirectTo: resolved.canonicalId })
        .where(eq(servers.id, id))
        .returning();

      if (updateResult.length === 0) {
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );
      }
    } else if (action === 'delete') {
      const deleteResult = await db
        .delete(servers)
        .where(eq(servers.id, id))
        .returning();

      if (deleteResult.length === 0) {
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );
      }

      // Clean up dependent per-IP gate rows so a reused id doesn't inherit stale
      // upvote/view history (these have no FK/cascade — servers.id is plain text).
      await db.delete(upvoteRecords).where(eq(upvoteRecords.serverId, id));
      await db.delete(viewRecords).where(eq(viewRecords.serverId, id));

      // Best-effort — an id that never had a logo/screenshot just no-ops here.
      if (env.LOGOS) {
        await env.LOGOS.delete(`live/${id}.png`).catch(() => {});
        await env.LOGOS.delete(`pending/${id}.png`).catch(() => {});
        await env.LOGOS.delete(`screenshots/live/${id}.png`).catch(() => {});
        await env.LOGOS.delete(`screenshots/pending/${id}.png`).catch(() => {});
      }
    } else if (action === 'feature') {
      if (!days) {
        return NextResponse.json(
          { error: 'days is required.' },
          { status: 400 },
        );
      }

      const rows = await db
        .select({ featuredUntil: servers.featuredUntil })
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);

      if (rows.length === 0) {
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );
      }

      const newFeaturedUntil = computeFeaturedUntil(
        rows[0].featuredUntil,
        days,
      );

      await db
        .update(servers)
        .set({ featuredUntil: newFeaturedUntil })
        .where(eq(servers.id, id));

      refreshListingPageInBackground(id);
      return NextResponse.json({
        success: true,
        message: MESSAGES.feature,
        featuredUntil: newFeaturedUntil.toISOString(),
      });
    } else if (action === 'unfeature') {
      await db
        .update(servers)
        .set({ featuredUntil: null })
        .where(eq(servers.id, id));
      refreshListingPageInBackground(id);
      return NextResponse.json({
        success: true,
        message: MESSAGES.unfeature,
        featuredUntil: null,
      });
    } else if (action === 'enrich_ai') {
      const rows = await db
        .select()
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      const server = rows[0];
      if (!server)
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );

      const rewrite = await rewriteListingContent(db, server);
      if (!rewrite.ok) {
        return NextResponse.json(
          { error: `AI enrichment failed: ${rewrite.reason}` },
          { status: 500 },
        );
      }
      const { content, tags } = rewrite;

      refreshListingPageInBackground(id);
      return NextResponse.json({
        success: true,
        message: `AI content enriched: "${content.summary.slice(0, 75)}..."`,
        aiSummary: content.summary,
        aiOverview: content.overview,
        tags,
      });
    } else if (action === 'approve_edit' || action === 'reject_edit') {
      const rows = await db
        .select()
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      const server = rows[0];
      if (!server?.pendingRevision) {
        return NextResponse.json(
          { error: 'No pending edit for this listing.' },
          { status: 400 },
        );
      }

      const pending = parsePendingRevision(server.pendingRevision);
      if (!pending) {
        // Corrupt blob — clear it rather than getting permanently stuck.
        await db
          .update(servers)
          .set({ pendingRevision: null })
          .where(eq(servers.id, id));
        return NextResponse.json(
          { error: 'Stored edit was corrupt and has been cleared.' },
          { status: 400 },
        );
      }

      if (action === 'approve_edit') {
        // Arrays must be JSON-stringified for text columns — never spread raw arrays into D1.
        const fieldUpdates: Record<string, unknown> = {
          ...pendingRevisionToDbPatch(pending.proposed, new Date(), {
            ...server,
            installSource: await readInstallSource(db, id),
          }),
          pendingRevision: null,
        };
        if ('websiteUrl' in pending.proposed) {
          // Website changed — reset the website backlink, keep the repo README badge.
          fieldUpdates.websiteBacklinkOk = false;
          fieldUpdates.reciprocalBadgeOk = server.readmeBadgeOk;
        }
        await updateServerAndInstallSource(db, id, fieldUpdates);
        // A new endpoint starts with no backoff; handshake it now rather than
        // on the cron's next pass, after the response is sent.
        if (
          'remoteEndpointUrl' in pending.proposed &&
          (fieldUpdates.remoteEndpointUrl ?? null) !== server.remoteEndpointUrl
        ) {
          const recheck = recheckEndpointNow(db, {
            ...server,
            remoteEndpointUrl:
              (fieldUpdates.remoteEndpointUrl as string | null) ?? null,
          });
          try {
            const { ctx } = getCloudflareContext();
            ctx?.waitUntil?.(recheck);
          } catch {
            await recheck;
          }
        }
        // The overview, use cases, features and FAQ were written from the old
        // name, description and connection details; queue a rewrite the same
        // way a README change does.
        // The queue holds a changed writeup until it is 30 days old, so an
        // owner who corrected their description kept the old claims in the
        // generated text for up to a month (eleMusic, PlanDL, Dec 2026).
        // Rewrite it now, after the response; the queued change stays as the
        // fallback when the model returns nothing usable.
        if (editChangesWriteupInputs(pending.proposed, server)) {
          await upsertSignals(db, id, { contentChangedAt: new Date() });
          const rewrite = rewriteApprovedEdit(db, id);
          try {
            const { ctx } = getCloudflareContext();
            ctx?.waitUntil?.(rewrite);
          } catch {
            await rewrite;
          }
        }
        // The sandbox only retests on its own 7/30-day windows, so a verdict
        // on the old command ("couldn't confirm it starts") outlived the fix.
        // No row reads as never tested, which the batch picks up first.
        if (
          'suggestedInstallCommand' in pending.proposed ||
          'suggestedInstallArgs' in pending.proposed
        ) {
          await db
            .delete(stdioVerifications)
            .where(eq(stdioVerifications.serverId, id));
        }
      } else {
        await db
          .update(servers)
          .set({ pendingRevision: null })
          .where(eq(servers.id, id));
      }

      if (server.ownerUserId) {
        const ownerRows = await db
          .select()
          .from(users)
          .where(eq(users.id, server.ownerUserId))
          .limit(1);
        const ownerEmail = ownerRows[0]?.email;
        if (ownerEmail) {
          await sendNotificationEmail({
            to: ownerEmail,
            heading:
              action === 'approve_edit'
                ? 'Your edit was approved'
                : 'Your edit needs changes',
            message:
              action === 'approve_edit'
                ? `Your changes to ${server.name} are now live.`
                : reason ||
                  `Your proposed changes to ${server.name} were not approved. You can submit a new edit from your dashboard.`,
            actionText: 'View listing',
            actionUrl: `${getAppUrl()}/mcp/${id}`,
          });
        }
      }
    } else if (action === 'approve_claim' || action === 'reject_claim') {
      const rows = await db
        .select()
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      const server = rows[0];
      if (!server?.pendingClaimUserId) {
        return NextResponse.json(
          { error: 'No pending claim for this listing.' },
          { status: 400 },
        );
      }

      if (action === 'approve_claim') {
        // pendingClaimWebsiteUrl is null for a GitHub-proven claim (no website
        // was part of that proof) — only overwrite websiteUrl when the claim
        // actually proposed one, so approving a GitHub claim can't null out an
        // existing website. The reciprocal badge is a separate, cron-managed
        // signal and is intentionally left untouched here. A claim makes the
        // listing "Verified owner", never Official (set_official, below).
        const claimUpdates: Record<string, unknown> = {
          ownerVerified: true,
          claimedAt: server.claimedAt || new Date(),
          ownerUserId: server.pendingClaimUserId,
          pendingClaimUserId: null,
          pendingClaimWebsiteUrl: null,
        };
        if (server.pendingClaimWebsiteUrl) {
          claimUpdates.websiteUrl = server.pendingClaimWebsiteUrl;
        }
        await db.update(servers).set(claimUpdates).where(eq(servers.id, id));
      } else {
        await db
          .update(servers)
          .set({ pendingClaimUserId: null, pendingClaimWebsiteUrl: null })
          .where(eq(servers.id, id));
      }

      const claimantRows = await db
        .select()
        .from(users)
        .where(eq(users.id, server.pendingClaimUserId))
        .limit(1);
      const claimantEmail = claimantRows[0]?.email;
      if (claimantEmail) {
        await sendNotificationEmail({
          to: claimantEmail,
          heading:
            action === 'approve_claim'
              ? 'Your claim was approved'
              : 'Your claim needs review',
          message:
            action === 'approve_claim'
              ? `Your claim on ${server.name} is now approved — the listing is yours.`
              : reason ||
                `Your claim on ${server.name} wasn't approved. Contact us if you believe this is a mistake.`,
          actionText: 'View listing',
          actionUrl: `${getAppUrl()}/mcp/${id}`,
        });
      }
    } else if (action === 'approve_logo' || action === 'reject_logo') {
      const rows = await db
        .select()
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      const server = rows[0];
      if (!server?.pendingLogoKey) {
        return NextResponse.json(
          { error: 'No pending logo for this listing.' },
          { status: 400 },
        );
      }

      if (action === 'approve_logo') {
        const pendingObject = await env.LOGOS.get(server.pendingLogoKey);
        if (!pendingObject) {
          await db
            .update(servers)
            .set({ pendingLogoKey: null })
            .where(eq(servers.id, id));
          return NextResponse.json(
            { error: 'Pending logo was missing in storage; cleared.' },
            { status: 400 },
          );
        }
        const liveKey = `live/${id}.png`;
        await env.LOGOS.put(liveKey, await pendingObject.arrayBuffer(), {
          httpMetadata: { contentType: 'image/png' },
        });
        await env.LOGOS.delete(server.pendingLogoKey);
        await db
          .update(servers)
          .set({
            logoUrl: `/logos/${id}`,
            logoSource: 'manual',
            pendingLogoKey: null,
          })
          .where(eq(servers.id, id));

        // Purge Cloudflare Edge Cache for the logo URL so new image shows instantly
        try {
          const cache = (globalThis as any).caches?.default;
          if (cache) {
            await cache.delete(new Request(`${getAppUrl()}/logos/${id}`));
          }
        } catch {
          /* ignore non-worker context */
        }
      } else {
        await env.LOGOS.delete(server.pendingLogoKey);
        await db
          .update(servers)
          .set({ pendingLogoKey: null })
          .where(eq(servers.id, id));
      }

      if (server.ownerUserId) {
        const ownerRows = await db
          .select()
          .from(users)
          .where(eq(users.id, server.ownerUserId))
          .limit(1);
        const ownerEmail = ownerRows[0]?.email;
        if (ownerEmail) {
          await sendNotificationEmail({
            to: ownerEmail,
            heading:
              action === 'approve_logo'
                ? 'Your logo was approved'
                : 'Your logo needs changes',
            message:
              action === 'approve_logo'
                ? `Your new logo for ${server.name} is now live.`
                : reason ||
                  `Your uploaded logo for ${server.name} was not approved. You can upload a different one from your dashboard.`,
            actionText: 'View listing',
            actionUrl: `${getAppUrl()}/mcp/${id}`,
          });
        }
      }
    } else if (
      action === 'approve_screenshot' ||
      action === 'reject_screenshot'
    ) {
      const rows = await db
        .select()
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      const server = rows[0];
      if (!server?.pendingScreenshotKey) {
        return NextResponse.json(
          { error: 'No pending screenshot for this listing.' },
          { status: 400 },
        );
      }

      if (action === 'approve_screenshot') {
        const pendingObject = await env.LOGOS.get(server.pendingScreenshotKey);
        if (!pendingObject) {
          await db
            .update(servers)
            .set({ pendingScreenshotKey: null })
            .where(eq(servers.id, id));
          return NextResponse.json(
            { error: 'Pending screenshot was missing in storage; cleared.' },
            { status: 400 },
          );
        }
        const liveKey = `screenshots/live/${id}.png`;
        await env.LOGOS.put(liveKey, await pendingObject.arrayBuffer(), {
          httpMetadata: { contentType: 'image/png' },
        });
        await env.LOGOS.delete(server.pendingScreenshotKey);
        await db
          .update(servers)
          .set({
            screenshotUrl: `/screenshots/${id}`,
            pendingScreenshotKey: null,
          })
          .where(eq(servers.id, id));

        // Purge Cloudflare Edge Cache for the screenshot URL so new image shows instantly
        try {
          const cache = (globalThis as any).caches?.default;
          if (cache) {
            await cache.delete(new Request(`${getAppUrl()}/screenshots/${id}`));
          }
        } catch {
          /* ignore non-worker context */
        }
      } else {
        await env.LOGOS.delete(server.pendingScreenshotKey);
        await db
          .update(servers)
          .set({ pendingScreenshotKey: null })
          .where(eq(servers.id, id));
      }

      if (server.ownerUserId) {
        const ownerRows = await db
          .select()
          .from(users)
          .where(eq(users.id, server.ownerUserId))
          .limit(1);
        const ownerEmail = ownerRows[0]?.email;
        if (ownerEmail) {
          await sendNotificationEmail({
            to: ownerEmail,
            heading:
              action === 'approve_screenshot'
                ? 'Your screenshot was approved'
                : 'Your screenshot needs changes',
            message:
              action === 'approve_screenshot'
                ? `Your screenshot for ${server.name} is now live.`
                : reason ||
                  `Your uploaded screenshot for ${server.name} was not approved. You can upload a different one from your dashboard.`,
            actionText: 'View listing',
            actionUrl: `${getAppUrl()}/mcp/${id}`,
          });
        }
      }
    } else if (action === 'set_official') {
      // Official = published by the company behind the product. Granting it
      // needs the evidence an admin checked; every change is audited.
      if (official === undefined) {
        return NextResponse.json(
          { error: 'official: true or false is required.' },
          { status: 400 },
        );
      }
      const officialSource = fields?.officialSource;
      const officialEvidenceUrl = fields?.officialEvidenceUrl;
      if (official && (!officialSource || !officialEvidenceUrl)) {
        return NextResponse.json(
          {
            error:
              'Granting Official needs fields.officialSource and fields.officialEvidenceUrl.',
          },
          { status: 400 },
        );
      }
      const rows = await db
        .select({
          isOfficial: servers.isOfficial,
          officialSource: servers.officialSource,
          officialEvidenceUrl: servers.officialEvidenceUrl,
        })
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      if (rows.length === 0)
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );
      const after = official
        ? {
            isOfficial: true,
            officialSource: officialSource ?? null,
            officialEvidenceUrl: officialEvidenceUrl ?? null,
            officialReviewedAt: new Date(),
          }
        : {
            isOfficial: false,
            officialSource: null,
            officialEvidenceUrl: null,
            officialReviewedAt: new Date(),
          };
      await db.update(servers).set(after).where(eq(servers.id, id));
      await db.insert(adminAudit).values({
        id: crypto.randomUUID(),
        connectorId: 'admin-ui',
        actorId: adminEmail,
        requestId: crypto.randomUUID(),
        action: 'set_official',
        targetType: 'server',
        targetId: id,
        before: JSON.stringify(rows[0]),
        after: JSON.stringify({
          ...after,
          officialReviewedAt: after.officialReviewedAt.toISOString(),
        }),
      });
      refreshListingPageInBackground(id);
      return NextResponse.json({
        success: true,
        message: `Official badge ${official ? `granted (${officialSource})` : 'removed'}.`,
        isOfficial: official,
        officialSource: after.officialSource,
      });
    } else if (action === 'toggle_reciprocal_badge') {
      const rows = await db
        .select({
          websiteBacklinkOk: servers.websiteBacklinkOk,
          readmeBadgeOk: servers.readmeBadgeOk,
        })
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      if (rows.length === 0)
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );
      const next = toggleWebsiteBacklink(rows[0]);
      await db.update(servers).set(next).where(eq(servers.id, id));
      refreshListingPageInBackground(id);
      return NextResponse.json({
        success: true,
        message: `Website backlink ${next.websiteBacklinkOk ? 'marked verified: the website link is dofollow' : 'marked unverified: the website link is nofollow'}.`,
        reciprocalBadgeOk: next.reciprocalBadgeOk,
      });
    } else if (action === 'check_health') {
      const rows = await db
        .select()
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      const server = rows[0];
      if (!server)
        return NextResponse.json(
          { error: 'Server not found.' },
          { status: 404 },
        );

      let healthy = true;
      let repoStatus = 200;
      let websiteStatus: number | null = null;

      try {
        const repoRes = await fetch(server.url, {
          method: 'HEAD',
          signal: AbortSignal.timeout(6000),
        }).catch(() => null);
        repoStatus = repoRes?.status || 0;
        if (!repoRes || repoRes.status >= 400) healthy = false;
      } catch {
        healthy = false;
      }

      if (server.websiteUrl) {
        try {
          const webRes = await fetch(server.websiteUrl, {
            method: 'HEAD',
            signal: AbortSignal.timeout(6000),
          }).catch(() => null);
          websiteStatus = webRes?.status || 0;
          if (!webRes || webRes.status >= 400) healthy = false;
        } catch {
          websiteStatus = 0;
        }
      }

      const nextHealth = healthy ? 'healthy' : 'offline';
      await db
        .update(servers)
        .set({ healthStatus: nextHealth, lastCheckedAt: new Date() })
        .where(eq(servers.id, id));
      // A manual check also lifts any endpoint backoff or block pause and
      // handshakes the hosted endpoint now (lib/endpointRecheck.ts).
      const endpoint = await recheckEndpointNow(db, server);

      refreshListingPageInBackground(id);
      return NextResponse.json({
        success: true,
        message: `Health check done. Status: ${nextHealth} (Repo HTTP ${repoStatus}${websiteStatus !== null ? `, Site HTTP ${websiteStatus}` : ''})${endpoint.endpoint ? `. Endpoint: ${endpoint.note}` : ''}`,
        healthStatus: nextHealth,
      });
    } else if (
      action === 'approve_review_comment' ||
      action === 'reject_review_comment' ||
      action === 'delete_review'
    ) {
      // `id` here addresses a reviews row, not a servers row — reviews.id is a
      // plain autoincrement integer (see db/schema.ts), unlike every other
      // action's server id, so it needs its own numeric parse.
      const reviewId = Number(id);
      if (!Number.isFinite(reviewId)) {
        return NextResponse.json(
          { error: 'Invalid review id.' },
          { status: 400 },
        );
      }

      const rows = await db
        .select()
        .from(reviews)
        .where(eq(reviews.id, reviewId))
        .limit(1);
      const review = rows[0];
      if (!review) {
        return NextResponse.json(
          { error: 'Review not found.' },
          { status: 404 },
        );
      }

      if (action === 'delete_review') {
        // Hard delete — the only lever for a rating-only abuse case (e.g. a
        // 1-star rating-bomb with no comment text bypasses comment moderation
        // entirely, since there's no comment to gate).
        await db.delete(reviews).where(eq(reviews.id, reviewId));
      } else {
        await db
          .update(reviews)
          .set({
            commentStatus:
              action === 'approve_review_comment' ? 'approved' : 'rejected',
            updatedAt: new Date(),
          })
          .where(eq(reviews.id, reviewId));

        const [serverRow] = await db
          .select({ name: servers.name })
          .from(servers)
          .where(eq(servers.id, review.serverId))
          .limit(1);
        const [userRow] = await db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, review.userId))
          .limit(1);
        if (userRow?.email && serverRow?.name) {
          await sendNotificationEmail({
            to: userRow.email,
            heading:
              action === 'approve_review_comment'
                ? 'Your review is live'
                : 'Your review comment needs changes',
            message:
              action === 'approve_review_comment'
                ? `Your comment on ${serverRow.name} is now visible to other visitors. Your rating was already counted.`
                : reason ||
                  `Your written comment on ${serverRow.name} wasn't approved for public display. Your star rating still counts as-is — only the comment text was affected.`,
            actionText: 'View listing',
            actionUrl: `${getAppUrl()}/mcp/${review.serverId}`,
          });
        }
      }
    } else if (
      action === 'mark_report_reviewed' ||
      action === 'dismiss_report'
    ) {
      const reportId = Number(id);
      if (!Number.isFinite(reportId)) {
        return NextResponse.json(
          { error: 'Invalid report id.' },
          { status: 400 },
        );
      }

      const updateResult = await db
        .update(reports)
        .set({
          status: action === 'mark_report_reviewed' ? 'reviewed' : 'dismissed',
          reviewedAt: new Date(),
        })
        .where(eq(reports.id, reportId))
        .returning();

      if (updateResult.length === 0) {
        return NextResponse.json(
          { error: 'Report not found.' },
          { status: 404 },
        );
      }
      // A resolved report may lift a 'reported-malicious' flag; re-assess on
      // the next sweep tick rather than in up to a week.
      await upsertSignals(db, updateResult[0].serverId, {
        staleCheckedAt: null,
      });
      // Reports are anonymous — nothing to notify.
    }

    // Nearly every action changes what /mcp/[id] renders (status, premium and
    // official link rels, content). Regenerate its cached page now instead of
    // waiting for a visitor to trigger ISR. Review/report actions address other
    // tables' ids, not a listing.
    if (!NON_LISTING_ACTIONS.has(action)) refreshListingPageInBackground(id);

    return NextResponse.json({ success: true, message: MESSAGES[action] });
  } catch (error: any) {
    console.error(
      'Admin action error:',
      error?.message || error,
      error?.stack,
      error?.cause,
    );
    return NextResponse.json(
      { error: error?.message || 'Internal Server Error' },
      { status: 500 },
    );
  }
}
