function getGenericTestEmailTemplates() {
  return [
    {
      id: 'escalation_legal',
      category: 'legal',
      expected_state: ES_CONFIG.FINAL_STATE.ESCALATION,
      sender_email: 'legal-team@clientbrand.com',
      subject: 'Final warning before legal notice',
      body: 'We are sending a legal notice if this is not fixed today. Our attorney is already involved.'
    },
    {
      id: 'escalation_revenue',
      category: 'revenue_outage',
      expected_state: ES_CONFIG.FINAL_STATE.ESCALATION,
      sender_email: 'ops@clientbrand.com',
      subject: 'Urgent: checkout not working and orders blocked',
      body: 'Checkout not working, customers cannot place orders, and we are losing money right now.'
    },
    {
      id: 'escalation_security',
      category: 'security',
      expected_state: ES_CONFIG.FINAL_STATE.ESCALATION,
      sender_email: 'security@clientbrand.com',
      subject: 'Potential data breach on production account',
      body: 'We suspect unauthorized access and possible data breach. Please escalate immediately.'
    },
    {
      id: 'dispute_blame',
      category: 'dispute',
      expected_state: ES_CONFIG.FINAL_STATE.DISPUTE,
      sender_email: 'marketing@clientbrand.com',
      subject: 'This is unacceptable and leadership wants answers',
      body: 'This is unacceptable. Shopify support said your recent changes caused conversion rate drop.'
    },
    {
      id: 'dispute_escalating',
      category: 'dispute',
      expected_state: ES_CONFIG.FINAL_STATE.DISPUTE,
      sender_email: 'owner@clientbrand.com',
      subject: 'Campaign is live and we need a fix in hours',
      body: 'Campaign is live, customers are complaining, and we need this fixed in the next 4 hours.'
    },
    {
      id: 'none_status_update',
      category: 'normal_ops',
      expected_state: ES_CONFIG.FINAL_STATE.NONE,
      sender_email: 'ops@clientbrand.com',
      subject: 'Weekly status update and next sprint plan',
      body: 'Sharing this week status update, planned tasks, and timeline for next sprint.'
    },
    {
      id: 'none_resolved',
      category: 'resolved_followup',
      expected_state: ES_CONFIG.FINAL_STATE.NONE,
      sender_email: 'support@clientbrand.com',
      subject: 'Issue resolved, please ignore previous email',
      body: 'Issue is resolved now. All good. Please ignore previous email thread.'
    },
    {
      id: 'none_low_signal',
      category: 'low_signal',
      expected_state: ES_CONFIG.FINAL_STATE.NONE,
      sender_email: 'ops@clientbrand.com',
      subject: 'Quick note: urgent but informational',
      body: 'Urgent informational note only. No client-impacting issue at this time.'
    }
  ];
}

function createGenericTestEmailDrafts(targetAddress) {
  var scriptCfg = getScriptConfig_();
  var to = normalizeEmail_(targetAddress || scriptCfg.mailboxId || Session.getActiveUser().getEmail());
  if (!to) {
    throw new Error('No target address found. Set MAILBOX_ID or pass targetAddress.');
  }

  var templates = getGenericTestEmailTemplates();
  var created = [];

  for (var i = 0; i < templates.length; i += 1) {
    var t = templates[i];
    var subject = '[ES TEST][' + t.id + '] ' + t.subject;
    var body = [
      'Escalation Sentinel generic test email',
      '',
      'Scenario ID: ' + t.id,
      'Category: ' + t.category,
      'Expected state: ' + t.expected_state,
      '',
      t.body,
      '',
      'Generated at: ' + nowIso_()
    ].join('\n');

    var draft = GmailApp.createDraft(to, subject, body);
    created.push({
      draft_id: draft.getId(),
      to: to,
      subject: subject,
      expected_state: t.expected_state
    });
  }

  var out = {
    ok: true,
    target: to,
    created_count: created.length,
    drafts: created
  };

  console.log(JSON.stringify(out, null, 2));
  return out;
}

function buildGenericSpokeTestEvents(mailboxId) {
  var scriptCfg = getScriptConfig_();
  var mailbox = normalizeEmail_(mailboxId || scriptCfg.mailboxId || 'ops@example.com');
  var templates = getGenericTestEmailTemplates();
  var out = [];

  for (var i = 0; i < templates.length; i += 1) {
    var t = templates[i];
    out.push({
      event_type: 'spoke_email_event',
      event_id: generateId_('evt_generic_' + t.id),
      mailbox_id: mailbox,
      thread_id: 'thread_generic_' + t.id,
      message_id: 'message_generic_' + t.id,
      message_date: nowIso_(),
      sender_email: normalizeEmail_(t.sender_email),
      sender_domain: extractDomain_(t.sender_email),
      to_emails: [mailbox],
      cc_emails: [],
      to_cc_present: true,
      subject: t.subject,
      latest_body: t.body,
      redacted_snippet: redactText_(t.body, ES_CONFIG.DEFAULTS.redaction_max_len),
      expected_state: t.expected_state,
      template_id: t.id
    });
  }

  return out;
}

function runGenericSpokeEventReplay() {
  var cfg = getRuntimeConfig_();
  if (!cfg.dry_run) {
    throw new Error('Set config dry_run=true before runGenericSpokeEventReplay() to avoid sending live Chat alerts.');
  }

  var events = buildGenericSpokeTestEvents();
  var results = [];

  for (var i = 0; i < events.length; i += 1) {
    var result = processSpokeEvent_(events[i]);
    results.push({
      template_id: events[i].template_id,
      expected_state: events[i].expected_state,
      status: result.status,
      actual_state: result.event ? result.event.final_state : '',
      reason_code: result.event ? result.event.reason_code : ''
    });
  }

  var out = {
    ok: true,
    dry_run: true,
    processed: results.length,
    results: results
  };

  console.log(JSON.stringify(out, null, 2));
  return out;
}
