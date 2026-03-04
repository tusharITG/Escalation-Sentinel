function getDefaultRuleRows_() {
  return [
    ['hard_legal_notice', true, 'legal', 1.0, 'phrase', 'legal notice', 'hard', 'Immediate escalation trigger'],
    ['hard_lawyer', true, 'legal', 1.0, 'phrase', 'lawyer', 'hard', 'Immediate escalation trigger'],
    ['hard_attorney', true, 'legal', 1.0, 'phrase', 'attorney', 'hard', 'Immediate escalation trigger'],
    ['hard_lawsuit', true, 'legal', 1.0, 'phrase', 'lawsuit', 'hard', 'Immediate escalation trigger'],
    ['hard_gdpr', true, 'compliance', 1.0, 'phrase', 'gdpr', 'hard', 'Immediate escalation trigger'],
    ['hard_ccpa', true, 'compliance', 1.0, 'phrase', 'ccpa', 'hard', 'Immediate escalation trigger'],
    ['hard_ada', true, 'compliance', 1.0, 'phrase', 'ada complaint', 'hard', 'Immediate escalation trigger'],
    ['hard_takedown', true, 'legal', 1.0, 'phrase', 'takedown notice', 'hard', 'Immediate escalation trigger'],

    ['hard_account_compromised', true, 'security', 1.0, 'phrase', 'account compromised', 'hard', 'Immediate escalation trigger'],
    ['hard_unauthorized_access', true, 'security', 1.0, 'phrase', 'unauthorized access', 'hard', 'Immediate escalation trigger'],
    ['hard_data_breach', true, 'security', 1.0, 'phrase', 'data breach', 'hard', 'Immediate escalation trigger'],
    ['hard_credentials_leak', true, 'security', 1.0, 'phrase', 'credentials leaked', 'hard', 'Immediate escalation trigger'],

    ['hard_hold_payment', true, 'commercial', 1.0, 'regex', '\\bhold(ing)? payment\\b', 'hard', 'Immediate escalation trigger'],
    ['hard_withhold_payment', true, 'commercial', 1.0, 'phrase', 'withhold payment', 'hard', 'Immediate escalation trigger'],
    ['hard_chargeback', true, 'commercial', 1.0, 'phrase', 'chargeback', 'hard', 'Immediate escalation trigger'],
    ['hard_breach', true, 'commercial', 1.0, 'phrase', 'breach of contract', 'hard', 'Immediate escalation trigger'],
    ['hard_terminate', true, 'relationship', 1.0, 'regex', '\\bterminat(e|ing|ion)\\b', 'hard', 'Immediate escalation trigger'],
    ['hard_final_warning', true, 'relationship', 1.0, 'phrase', 'final warning', 'hard', 'Immediate escalation trigger'],

    ['hard_checkout_not_working', true, 'revenue_outage', 1.0, 'phrase', 'checkout not working', 'hard', 'Immediate escalation trigger'],
    ['hard_site_down', true, 'revenue_outage', 1.0, 'phrase', 'site down', 'hard', 'Immediate escalation trigger'],
    ['hard_cannot_place_orders', true, 'revenue_outage', 1.0, 'phrase', 'cannot place orders', 'hard', 'Immediate escalation trigger'],
    ['hard_charged_no_order', true, 'revenue_outage', 1.0, 'phrase', 'charged but no order', 'hard', 'Immediate escalation trigger'],

    ['high_losing_money', true, 'revenue_risk', 0.45, 'phrase', 'losing money', 'high', 'High-weight signal'],
    ['high_customers_complaining', true, 'revenue_risk', 0.35, 'phrase', 'customers are complaining', 'high', 'High-weight signal'],
    ['high_refunds', true, 'revenue_risk', 0.35, 'phrase', 'refunds', 'high', 'High-weight signal'],
    ['high_campaign_live', true, 'time_sensitive', 0.25, 'phrase', 'campaign is live', 'high', 'High-weight signal'],
    ['high_launch_today', true, 'time_sensitive', 0.35, 'phrase', 'launching today', 'high', 'High-weight signal'],
    ['high_ceo_involved', true, 'stakeholder', 0.35, 'regex', '\\b(ceo|founder|cfo|board)\\b', 'high', 'High-weight signal'],
    ['high_unacceptable', true, 'relationship', 0.2, 'phrase', 'unacceptable', 'high', 'High-weight signal'],
    ['high_switch_agency', true, 'relationship', 0.4, 'phrase', 'switch agencies', 'high', 'High-weight signal'],
    ['high_fix_in_hours', true, 'time_sensitive', 0.35, 'regex', 'fix in the next [0-9]+ hour', 'high', 'High-weight signal'],
    ['high_shopify_said', true, 'blame', 0.2, 'phrase', 'shopify support said', 'high', 'High-weight signal'],
    ['high_fraud_increasing', true, 'security', 0.35, 'phrase', 'fraud are increasing', 'high', 'High-weight signal'],

    ['med_conversion_drop', true, 'performance', 0.2, 'phrase', 'conversion rate drop', 'medium', 'Medium signal'],
    ['med_mobile_broken', true, 'availability', 0.25, 'phrase', 'mobile site broken', 'medium', 'Medium signal'],
    ['med_site_slow', true, 'performance', 0.22, 'regex', '(8|9|1[0-5])\\+? seconds', 'medium', 'Medium signal'],
    ['med_search_not_working', true, 'availability', 0.2, 'phrase', 'search not working', 'medium', 'Medium signal'],
    ['med_tracking_broken', true, 'analytics', 0.2, 'phrase', 'tracking broken', 'medium', 'Medium signal'],
    ['med_login_broken', true, 'availability', 0.22, 'phrase', 'cannot log in', 'medium', 'Medium signal'],
    ['med_erp_sync_fail', true, 'operations', 0.22, 'regex', '(erp|3pl|shipstation|shipbob|netsuite).*(not syncing|sync failure)', 'medium', 'Medium signal'],

    ['low_urgent', true, 'urgency', 0.08, 'regex', '\\b(asap|urgent)\\b', 'low', 'Low signal alone should not trigger'],
    ['low_concerned', true, 'sentiment', 0.08, 'phrase', 'concerned', 'low', 'Low signal'],

    ['dampen_resolved', true, 'dampener', -0.35, 'regex', '\\b(resolved|fixed now|all good|thanks sorted)\\b', 'dampen', 'Reduce false positives'],
    ['dampen_ignore_previous', true, 'dampener', -0.2, 'phrase', 'ignore previous email', 'dampen', 'Reduce false positives']
  ];
}

function loadRules_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.RULES);
  if (!sheet || sheet.getLastRow() <= 1) {
    return [];
  }

  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues();
  var rules = [];

  for (var i = 0; i < rows.length; i += 1) {
    var row = rows[i];
    var enabled = String(row[1]).toLowerCase() !== 'false';
    if (!enabled) {
      continue;
    }

    rules.push({
      rule_id: row[0],
      enabled: enabled,
      category: row[2],
      weight: Number(row[3] || 0),
      type: (row[4] || 'phrase').toString().toLowerCase(),
      pattern: (row[5] || '').toString(),
      severity: (row[6] || '').toString().toLowerCase(),
      notes: (row[7] || '').toString()
    });
  }

  return rules;
}

function evaluateRules_(subject, body, rules) {
  var text = ((subject || '') + ' ' + (body || '')).toLowerCase();
  var matched = [];
  var score = 0;
  var hardlistMatch = '';

  for (var i = 0; i < rules.length; i += 1) {
    var rule = rules[i];
    if (!rule.pattern) {
      continue;
    }

    if (matchesRule_(text, rule)) {
      matched.push(rule.rule_id);
      score += rule.weight;
      if (rule.severity === 'hard' && !hardlistMatch) {
        hardlistMatch = rule.rule_id;
      }
    }
  }

  if (score < 0) {
    score = 0;
  }
  if (score > 1) {
    score = 1;
  }

  return {
    score: Number(score.toFixed(3)),
    matched_rules: matched,
    hardlist_match: hardlistMatch
  };
}

function matchesRule_(text, rule) {
  if (rule.type === 'regex') {
    try {
      return new RegExp(rule.pattern, 'i').test(text);
    } catch (err) {
      return false;
    }
  }

  return text.indexOf(rule.pattern.toLowerCase()) >= 0;
}
