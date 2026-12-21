import { getProviderById, calculateTierForVolume } from '@/data/provider-pricing';
import { calculateWaterfallAnalysis } from './waterfall-calculator';
import type {
  CalculatorInput,
  CalculatorOutput,
  CostBreakdown,
  EnrichmentConfig,
  WaterfallAnalysis,
} from './types';

export function calculateCampaignCosts(input: CalculatorInput): CalculatorOutput {
  const {
    meetings_needed,
    conversion_rates,
    selected_providers,
    enrichments,
    infrastructure,
    headcount,
  } = input;

  // Default infrastructure params (2026 industry benchmarks)
  // Conservative: 30 emails/day × 22 business days = 660/month per inbox
  // Aggressive: 50 emails/day × 22 business days = 1,100/month per inbox
  const emails_per_inbox = infrastructure?.emails_per_inbox_per_month ?? 660;
  const inboxes_per_domain = infrastructure?.inboxes_per_domain ?? 3;
  const emails_per_domain = infrastructure?.emails_per_domain ?? (emails_per_inbox * inboxes_per_domain); // 1,980/month
  const domain_cost_yearly = infrastructure?.domain_cost_yearly ?? 13;
  const inbox_cost_monthly = infrastructure?.inbox_cost_monthly ?? 6;

  // Reverse calculate funnel
  const qualified_replies = meetings_needed / conversion_rates.meeting_set_rate;
  const total_replies = qualified_replies / conversion_rates.qualified_reply_rate;
  const emails_delivered = total_replies / conversion_rates.reply_rate;
  const valid_emails_needed = emails_delivered / conversion_rates.deliverability_rate;
  const contacts_with_emails = valid_emails_needed / conversion_rates.email_find_rate;
  const leads_to_source = contacts_with_emails / conversion_rates.post_enrichment_valid_rate;

  const breakdown: CostBreakdown[] = [];

  // 1. Contact Sourcing Cost
  if (selected_providers.contact_sourcing) {
    const provider = getProviderById(selected_providers.contact_sourcing);
    if (provider) {
      const cost_per_contact = provider.cost_per_unit.contact_search || 0;
      const quantity = Math.ceil(leads_to_source);

      // Check if free tier covers it
      const lowestTier = provider.tiers.find((t) => t.is_lowest_tier);
      const isFree = lowestTier && lowestTier.monthly_cost === 0;
      const freeCreditsAvailable = lowestTier?.credits || 0;
      const creditsNeeded = quantity * (provider.integration_credits?.[0]?.credits || 1);

      if (isFree && creditsNeeded <= freeCreditsAvailable) {
        breakdown.push({
          category: 'Contact Sourcing',
          provider: provider.name,
          operation: 'Search/Export',
          unit_cost: 0,
          quantity,
          total: 0,
          citation_url: provider.pricing_url,
          notes: `Free tier covers ${freeCreditsAvailable.toLocaleString()} credits/month`,
        });
      } else {
        breakdown.push({
          category: 'Contact Sourcing',
          provider: provider.name,
          operation: 'Search/Export',
          unit_cost: cost_per_contact,
          quantity,
          total: cost_per_contact * quantity,
          citation_url: provider.pricing_url,
        });
      }
    }
  }

  // 2. Email Finding Cost
  const emailProvider = getProviderById(selected_providers.email_finding);
  if (emailProvider?.cost_per_unit.email_find) {
    const quantity = Math.ceil(contacts_with_emails);
    breakdown.push({
      category: 'Email Finding',
      provider: emailProvider.name,
      unit_cost: emailProvider.cost_per_unit.email_find,
      quantity,
      total: emailProvider.cost_per_unit.email_find * quantity,
      citation_url: emailProvider.pricing_url,
    });
  }

  // 3. Email Verification Cost
  if (selected_providers.email_verification) {
    const verifyProvider = getProviderById(selected_providers.email_verification);
    if (verifyProvider?.cost_per_unit.email_verify) {
      const quantity = Math.ceil(contacts_with_emails);
      breakdown.push({
        category: 'Email Verification',
        provider: verifyProvider.name,
        unit_cost: verifyProvider.cost_per_unit.email_verify,
        quantity,
        total: verifyProvider.cost_per_unit.email_verify * quantity,
        citation_url: verifyProvider.pricing_url,
      });
    }
  }

  // 4. Email Sending Platform
  const sendingProvider = getProviderById(selected_providers.email_sending);
  if (sendingProvider) {
    const requiredTier = calculateTierForVolume(
      sendingProvider,
      Math.ceil(emails_delivered),
      'emails',
    );

    const tierToUse = requiredTier || sendingProvider.tiers[sendingProvider.tiers.length - 1];

    breakdown.push({
      category: 'Email Sending Platform',
      provider: sendingProvider.name,
      operation: tierToUse?.name || 'Subscription',
      unit_cost: tierToUse?.monthly_cost || 0,
      quantity: 1,
      total: tierToUse?.monthly_cost || 0,
      citation_url: sendingProvider.pricing_url,
      notes: tierToUse
        ? `${tierToUse.name} tier (up to ${tierToUse.emails?.toLocaleString()} emails/mo)`
        : undefined,
    });
  }

  // 5. Domain Costs
  const domains_needed = Math.ceil(emails_delivered / emails_per_domain);
  const domain_cost_monthly = (domain_cost_yearly / 12) * domains_needed;

  breakdown.push({
    category: 'Infrastructure',
    provider: 'Domain Registration',
    operation: 'Domains',
    unit_cost: domain_cost_yearly / 12,
    quantity: domains_needed,
    total: domain_cost_monthly,
    citation_url: 'https://www.namecheap.com',
    notes: `${domains_needed} domains @ $${(domain_cost_yearly / 12).toFixed(2)}/mo each`,
  });

  // 6. Inbox Costs - using 3 inboxes per domain
  const inboxes_needed = domains_needed * inboxes_per_domain;
  const inbox_total = inboxes_needed * inbox_cost_monthly;

  breakdown.push({
    category: 'Infrastructure',
    provider: 'Email Inboxes',
    operation: 'Monthly Inboxes',
    unit_cost: inbox_cost_monthly,
    quantity: inboxes_needed,
    total: inbox_total,
    citation_url: 'https://workspace.google.com/pricing',
    notes: `${inboxes_needed} inboxes (${domains_needed} domains × ${inboxes_per_domain} inboxes/domain) @ $${inbox_cost_monthly}/mo each`,
  });

  // 7. Additional Enrichments
  if (enrichments && enrichments.length > 0) {
    enrichments
      .filter((e) => e.enabled)
      .forEach((enrichment) => {
        const provider = getProviderById(enrichment.provider_id);
        if (!provider) return;

        let quantity = 0;
        switch (enrichment.unit_type) {
          case 'contact':
            quantity = Math.ceil(leads_to_source * (enrichment.apply_to_percentage / 100));
            break;
          case 'email':
            quantity = Math.ceil(contacts_with_emails * (enrichment.apply_to_percentage / 100));
            break;
          case 'phone':
            quantity = Math.ceil(contacts_with_emails * (enrichment.apply_to_percentage / 100));
            break;
          case 'company':
            quantity = Math.ceil(leads_to_source * (enrichment.apply_to_percentage / 100));
            break;
        }

        breakdown.push({
          category: 'Additional Enrichment',
          provider: provider.name,
          operation: enrichment.name,
          unit_cost: enrichment.cost_per_unit,
          quantity,
          total: enrichment.cost_per_unit * quantity,
          citation_url: provider.pricing_url,
          notes:
            enrichment.apply_to_percentage < 100
              ? `Applied to ${enrichment.apply_to_percentage}% of ${enrichment.unit_type}s`
              : undefined,
        });
      });
  }

  // 8. Waterfall Enrichment Analysis
  let waterfall_analysis: WaterfallAnalysis[] | undefined;
  if (input.waterfalls && input.waterfalls.length > 0) {
    waterfall_analysis = input.waterfalls
      .filter((w) => w.enabled)
      .map((waterfall_config) => {
        // Determine contact count based on waterfall category
        let contact_count = 0;
        switch (waterfall_config.category) {
          case 'email_finding':
            contact_count = Math.ceil(contacts_with_emails);
            break;
          case 'phone_finding':
            contact_count = Math.ceil(contacts_with_emails);
            break;
          case 'email_verification':
            contact_count = Math.ceil(contacts_with_emails);
            break;
        }

        const analysis = calculateWaterfallAnalysis(waterfall_config, contact_count);

        // Add waterfall costs to breakdown
        analysis.breakdown_by_step.forEach((step) => {
          breakdown.push({
            category: 'Waterfall Enrichment',
            provider: step.provider_name,
            operation: `${waterfall_config.name} - Step ${step.step_number}`,
            unit_cost: step.cost / step.contacts_processed,
            quantity: step.contacts_processed,
            total: step.cost,
            citation_url: '',
            notes: `Found ${step.successful_finds} (${((step.successful_finds / step.contacts_processed) * 100).toFixed(1)}% coverage)`,
          });
        });

        return analysis;
      });
  }

  // Keep the tools-only subtotal separate from the optional staffing line.
  const total_cost = breakdown.reduce((sum, item) => sum + item.total, 0);
  const headcount_cost =
    headcount?.sdr_count && headcount?.sdr_monthly_cost
      ? headcount.sdr_count * headcount.sdr_monthly_cost
      : 0;

  // Add headcount to breakdown if included in total
  if (headcount_cost > 0 && headcount?.include_headcount_in_total && headcount.sdr_count && headcount.sdr_monthly_cost) {
    breakdown.push({
      category: 'SDR Headcount',
      provider: 'In-house Team',
      operation: `${headcount.sdr_count} SDR${headcount.sdr_count > 1 ? 's' : ''}`,
      unit_cost: headcount.sdr_monthly_cost,
      quantity: headcount.sdr_count,
      total: headcount_cost,
      citation_url: '',
      notes: `$${headcount.sdr_monthly_cost.toLocaleString()}/month per SDR`,
    });
  }

  const monthly_recurring = breakdown
    .filter(
      (b) =>
        b.category === 'Email Sending Platform' ||
        (b.category === 'Infrastructure' && b.operation === 'Monthly Inboxes') ||
        (b.category === 'Infrastructure' && b.operation === 'Domains'),
    )
    .reduce((sum, item) => sum + item.total, 0);

  const total_cost_with_headcount =
    headcount?.include_headcount_in_total ? total_cost + headcount_cost : total_cost;

  const cost_per_meeting_with_headcount =
    headcount?.include_headcount_in_total && headcount_cost > 0
      ? total_cost_with_headcount / meetings_needed
      : total_cost / meetings_needed;

  // Calculate infrastructure metrics
  const emails_per_domain_per_day = Math.ceil(emails_per_domain / 22); // 22 business days

  // Calculate rotation days (optional - if sending more than recommended)
  // If sending >140/day per domain, calculate when rotation is needed
  const rotation_days = emails_per_domain_per_day > 140
    ? Math.ceil((140 * 22) / (emails_delivered / domains_needed))
    : undefined;

  return {
    leads_to_source: Math.ceil(leads_to_source),
    valid_emails_needed: Math.ceil(valid_emails_needed),
    emails_to_send: Math.ceil(emails_delivered),
    expected_replies: Math.ceil(total_replies),
    expected_qualified_replies: Math.ceil(qualified_replies),
    expected_meetings: meetings_needed,
    breakdown,
    waterfall_analysis,
    total_cost,
    monthly_recurring,
    setup_costs: total_cost - monthly_recurring,
    cost_per_meeting: total_cost / meetings_needed,
    headcount_cost: headcount_cost > 0 ? headcount_cost : undefined,
    total_cost_with_headcount:
      headcount_cost > 0 ? total_cost_with_headcount : undefined,
    cost_per_meeting_with_headcount:
      headcount_cost > 0 ? cost_per_meeting_with_headcount : undefined,
    // Infrastructure metrics
    domains_needed,
    inboxes_needed,
    emails_per_domain_per_day,
    rotation_days,
  };
}
