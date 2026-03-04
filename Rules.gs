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

    // ── New HARD rules: commercial departure + legal threats ──
    ['hard_demand_refund', true, 'commercial', 1.0, 'phrase', 'demand a refund', 'hard', 'Direct refund demand — immediate escalation'],
    ['hard_end_contract', true, 'commercial', 1.0, 'regex', '\\b(end|cancel|terminat)\\w* (the |my |our )?(contract|collaboration|partnership|agreement|engagement|relationship)\\b', 'hard', 'Client departure intent — immediate escalation'],
    ['hard_moving_to_another', true, 'commercial', 1.0, 'regex', '\\b(moving to|switching to|hiring) (a )?(another|different|new) (agency|vendor|partner|company)\\b', 'hard', 'Client leaving for competitor — immediate escalation'],
    ['hard_legal_action', true, 'legal', 1.0, 'phrase', 'legal action', 'hard', 'Explicit legal threat — immediate escalation'],
    ['hard_pursue_legal', true, 'legal', 1.0, 'phrase', 'pursue legal', 'hard', 'Legal threat variant — immediate escalation'],
    ['hard_demand_compensation', true, 'commercial', 1.0, 'regex', '\\b(demand|seek|require) compensation\\b', 'hard', 'Financial demand — immediate escalation'],

    ['high_losing_money', true, 'revenue_risk', 0.45, 'phrase', 'losing money', 'high', 'High-weight signal'],
    ['high_customers_complaining', true, 'revenue_risk', 0.35, 'phrase', 'customers are complaining', 'high', 'High-weight signal'],
    ['high_refunds', true, 'revenue_risk', 0.35, 'regex', '\\brefund(s|ed)?\\b', 'high', 'High-weight signal — fixed from phrase to regex for singular/plural'],
    ['high_campaign_live', true, 'time_sensitive', 0.25, 'phrase', 'campaign is live', 'high', 'High-weight signal'],
    ['high_launch_today', true, 'time_sensitive', 0.35, 'phrase', 'launching today', 'high', 'High-weight signal'],
    ['high_ceo_involved', true, 'stakeholder', 0.35, 'regex', '\\b(ceo|founder|cfo|board)\\b', 'high', 'High-weight signal'],
    ['high_unacceptable', true, 'relationship', 0.2, 'phrase', 'unacceptable', 'high', 'High-weight signal'],
    ['high_switch_agency', true, 'relationship', 0.4, 'phrase', 'switch agencies', 'high', 'High-weight signal'],
    ['high_fix_in_hours', true, 'time_sensitive', 0.35, 'regex', 'fix in the next [0-9]+ hour', 'high', 'High-weight signal'],
    ['high_shopify_said', true, 'blame', 0.2, 'phrase', 'shopify support said', 'high', 'High-weight signal'],
    ['high_fraud_increasing', true, 'security', 0.35, 'phrase', 'fraud are increasing', 'high', 'High-weight signal'],

    // ── New HIGH rules: dissatisfaction, refund demands, departure signals ──
    ['high_dissatisfied', true, 'sentiment', 0.35, 'regex', '\\b(dissatisf(ied|action)|very unhappy|extremely unhappy|deeply unhappy|immense(ly)? (dissatisf|unhappy|frustrat))\\b', 'high', 'Dissatisfaction signal'],
    ['high_refund_required', true, 'commercial', 0.40, 'regex', '\\brefund (required|immediately|demanded|expected|requested)\\b', 'high', 'Refund demand signal'],
    ['high_end_collaboration', true, 'commercial', 0.40, 'regex', '\\b(end|stop|cease) (my |our |the )?collaboration\\b', 'high', 'Collaboration termination signal'],
    ['high_no_longer_continue', true, 'sentiment', 0.35, 'regex', '\\bno longer (wish to |want to |interested in )(continu|work)', 'high', 'Disengagement signal'],
    ['high_disappointed', true, 'sentiment', 0.25, 'regex', '\\b(very|extremely|deeply|highly) (disappointed|frustrated)\\b', 'high', 'Intense disappointment signal'],
    ['high_worst_experience', true, 'sentiment', 0.35, 'phrase', 'worst experience', 'high', 'Severe negative experience'],
    ['high_not_renewing', true, 'commercial', 0.40, 'regex', '\\b(not renewing|will not renew|won\'t renew|cancelling|will cancel)\\b', 'high', 'Contract non-renewal signal'],

    ['med_conversion_drop', true, 'performance', 0.2, 'phrase', 'conversion rate drop', 'medium', 'Medium signal'],
    ['med_mobile_broken', true, 'availability', 0.25, 'phrase', 'mobile site broken', 'medium', 'Medium signal'],
    ['med_site_slow', true, 'performance', 0.22, 'regex', '(8|9|1[0-5])\\+? seconds', 'medium', 'Medium signal'],
    ['med_search_not_working', true, 'availability', 0.2, 'phrase', 'search not working', 'medium', 'Medium signal'],
    ['med_tracking_broken', true, 'analytics', 0.2, 'phrase', 'tracking broken', 'medium', 'Medium signal'],
    ['med_login_broken', true, 'availability', 0.22, 'phrase', 'cannot log in', 'medium', 'Medium signal'],
    ['med_erp_sync_fail', true, 'operations', 0.22, 'regex', '(erp|3pl|shipstation|shipbob|netsuite).*(not syncing|sync failure)', 'medium', 'Medium signal'],

    // ── New MEDIUM rules: emotional signals, financial signals ──
    ['med_unhappy', true, 'sentiment', 0.20, 'regex', '\\bunhappy\\b', 'medium', 'General unhappiness signal'],
    ['med_frustrated', true, 'sentiment', 0.20, 'regex', '\\bfrustrat(ed|ing|ion)\\b', 'medium', 'Frustration signal'],
    ['med_disappointed', true, 'sentiment', 0.15, 'regex', '\\bdisappoint(ed|ing|ment)\\b', 'medium', 'Disappointment signal'],
    ['med_unacceptable_service', true, 'sentiment', 0.20, 'phrase', 'unacceptable service', 'medium', 'Service quality signal'],
    ['med_money_back', true, 'commercial', 0.25, 'phrase', 'money back', 'medium', 'Financial demand signal'],
    ['med_reconsider', true, 'commercial', 0.20, 'regex', '\\breconsider(ing)? (our |the |this )(partnership|relationship|contract)\\b', 'medium', 'Relationship reconsideration signal'],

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
    console.warn('[Rules] Raw score ' + score.toFixed(3) + ' exceeds 1.0 (capped). Matched: ' + matched.join(', '));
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


// ── FP Weight Decay ──────────────────────────────────────────────

/**
 * Scans rule_fp_stats for rules whose fp_rate exceeds the configured threshold
 * (with minimum sample size). For each eligible rule (non-hard severity),
 * applies a decay factor to the rule weight in the rules sheet.
 * Clears rules cache after any changes.
 */
function applyFpWeightDecay_(cfg) {
  var ss = getSpreadsheet_();
  var statsSheet = ss.getSheetByName(ES_CONFIG.SHEETS.RULE_FP_STATS);
  if (!statsSheet || statsSheet.getLastRow() <= 1) return;

  var rulesSheet = ss.getSheetByName(ES_CONFIG.SHEETS.RULES);
  if (!rulesSheet || rulesSheet.getLastRow() <= 1) return;

  var threshold = cfg.fp_rate_threshold || 0.30;
  var decayFactor = cfg.fp_weight_decay_factor || 0.7;
  var minMatches = cfg.fp_min_matches_for_decay || 5;

  // Build map of rule rows in rules sheet (rule_id → {rowIndex, severity, weight})
  var rulesData = rulesSheet.getRange(2, 1, rulesSheet.getLastRow() - 1, 8).getValues();
  var rulesMap = {};
  for (var r = 0; r < rulesData.length; r++) {
    var rId = String(rulesData[r][0] || '').trim();
    if (!rId) continue;
    rulesMap[rId] = {
      rowIndex: r + 2,
      severity: (rulesData[r][6] || '').toString().toLowerCase(),
      weight: Number(rulesData[r][3] || 0)
    };
  }

  // Scan fp stats
  var statsData = statsSheet.getRange(2, 1, statsSheet.getLastRow() - 1, 8).getValues();
  var decayed = 0;

  for (var s = 0; s < statsData.length; s++) {
    var ruleId = String(statsData[s][0] || '').trim();
    var totalMatches = Number(statsData[s][1] || 0);
    var fpRate = Number(statsData[s][3] || 0);
    var currentWeight = Number(statsData[s][5] || 0);
    var decayCount = Number(statsData[s][7] || 0);

    if (totalMatches < minMatches) continue;
    if (fpRate < threshold) continue;

    var ruleInfo = rulesMap[ruleId];
    if (!ruleInfo) continue;
    if (ruleInfo.severity === 'hard') continue; // Never decay hard rules

    var newWeight = Number((ruleInfo.weight * decayFactor).toFixed(4));
    if (newWeight < 0.01) newWeight = 0.01; // Floor to prevent zeroing

    // Update rules sheet weight (column 4 = index 3, 1-based column 4)
    rulesSheet.getRange(ruleInfo.rowIndex, 4).setValue(newWeight);

    // Update stats sheet: current_weight, last_decay_at, decay_count
    var statsRowNum = s + 2;
    statsSheet.getRange(statsRowNum, 6, 1, 3).setValues([[newWeight, nowIso_(), decayCount + 1]]);

    console.log('[Rules] FP weight decay: ' + ruleId + ' weight ' + ruleInfo.weight.toFixed(4) + ' → ' + newWeight + ' (fp_rate=' + fpRate.toFixed(4) + ', matches=' + totalMatches + ')');
    decayed++;
  }

  // Clear rules cache if any decay applied
  if (decayed > 0) {
    try {
      CacheService.getScriptCache().remove('rules_cache_v1');
    } catch (e) { /* non-fatal */ }
    console.log('[Rules] FP decay applied to ' + decayed + ' rule(s). Cache cleared.');
  }
}

// ── Migration: Seed Missing Default Rules ─────────────────────────

/**
 * Reads the existing `rules` sheet, compares against getDefaultRuleRows_(),
 * and appends any rules whose rule_id doesn't already exist in the sheet.
 * Safe to run multiple times (idempotent).
 */
function seedMissingRules_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.RULES);
  if (!sheet) {
    console.error('[seedMissingRules] No "rules" sheet found. Create it first with headers: rule_id, enabled, category, weight, type, pattern, severity, notes');
    return { added: 0, skipped: 0, error: 'no_rules_sheet' };
  }

  // Build set of existing rule_ids
  var existingIds = {};
  if (sheet.getLastRow() > 1) {
    var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    for (var i = 0; i < data.length; i++) {
      var id = String(data[i][0] || '').trim().toLowerCase();
      if (id) existingIds[id] = true;
    }
  }

  var defaults = getDefaultRuleRows_();
  var added = 0;
  var skipped = 0;

  for (var d = 0; d < defaults.length; d++) {
    var row = defaults[d];
    var ruleId = String(row[0] || '').trim().toLowerCase();
    if (existingIds[ruleId]) {
      skipped++;
      continue;
    }
    sheet.appendRow(row);
    added++;
    console.log('[seedMissingRules] Added: ' + ruleId);
  }

  // Clear rules cache so next run picks up new rules
  try {
    CacheService.getScriptCache().remove('rules_cache_v1');
  } catch (e) { /* non-fatal */ }

  console.log('[seedMissingRules] Done. Added: ' + added + ', Already existed: ' + skipped);
  return { added: added, skipped: skipped };
}
