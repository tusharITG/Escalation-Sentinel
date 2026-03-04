function nowIso_() {
  return new Date().toISOString();
}

function cloneObject_(obj) {
  return JSON.parse(JSON.stringify(obj || {}));
}

function safeJsonParse_(raw, fallback) {
  if (!raw) {
    return fallback;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    return fallback;
  }
}

function toJson_(obj) {
  return JSON.stringify(obj || {});
}

function generateId_(prefix) {
  return (prefix || 'id') + '_' + Utilities.getUuid().replace(/-/g, '');
}

function hashText_(value) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, value || '');
  var out = '';
  for (var i = 0; i < bytes.length; i += 1) {
    var v = (bytes[i] + 256) % 256;
    out += (v < 16 ? '0' : '') + v.toString(16);
  }
  return out;
}

function normalizeEmail_(raw) {
  return (raw || '').toString().trim().toLowerCase();
}

function extractEmail_(rawFrom) {
  if (!rawFrom) {
    return '';
  }
  var text = rawFrom.toString().trim();
  var bracketMatch = text.match(/<([^>]+)>/);
  if (bracketMatch && bracketMatch[1]) {
    return normalizeEmail_(bracketMatch[1]);
  }

  var plainMatch = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return plainMatch ? normalizeEmail_(plainMatch[0]) : normalizeEmail_(text);
}

function extractEmailsFromHeader_(rawHeader) {
  if (!rawHeader) {
    return [];
  }

  var parts = rawHeader.toString().split(/[;,]/);
  var out = [];
  for (var i = 0; i < parts.length; i += 1) {
    var email = extractEmail_(parts[i]);
    if (email) {
      out.push(email);
    }
  }
  return uniqueArray_(out);
}

function uniqueArray_(arr) {
  var seen = {};
  var out = [];
  for (var i = 0; i < (arr || []).length; i += 1) {
    var value = (arr[i] || '').toString();
    if (!value || seen[value]) {
      continue;
    }
    seen[value] = true;
    out.push(value);
  }
  return out;
}

function extractDomain_(email) {
  var normalized = normalizeEmail_(email);
  if (!normalized || normalized.indexOf('@') < 0) {
    return '';
  }
  return normalized.split('@')[1];
}

function isIgnoredSender_(senderEmail, cfg) {
  var email = normalizeEmail_(senderEmail);
  var domain = extractDomain_(email);

  if (!email) {
    return {ignored: false, type: 'none', value: ''};
  }

  if (cfg.ignoreEmailsSet[email]) {
    return {ignored: true, type: 'email', value: email};
  }

  var domains = Object.keys(cfg.ignoreDomainsSet || {});
  for (var i = 0; i < domains.length; i += 1) {
    var ignoreDomain = domains[i];
    if (isDomainMatch_(domain, ignoreDomain)) {
      return {ignored: true, type: 'domain', value: ignoreDomain};
    }
  }

  return {ignored: false, type: 'none', value: ''};
}

function isDomainMatch_(senderDomain, ignoredDomain) {
  if (!senderDomain || !ignoredDomain) {
    return false;
  }

  var s = senderDomain.toLowerCase();
  var d = ignoredDomain.toLowerCase();
  return s === d || s.slice(-(d.length + 1)) === '.' + d;
}

function isDomainInSet_(domain, setObj) {
  if (!domain) {
    return false;
  }
  var normalized = domain.toLowerCase();
  var domains = Object.keys(setObj || {});
  for (var i = 0; i < domains.length; i += 1) {
    if (isDomainMatch_(normalized, domains[i])) {
      return true;
    }
  }
  return false;
}

function anyEmailInSet_(emails, setObj) {
  for (var i = 0; i < (emails || []).length; i += 1) {
    var email = normalizeEmail_(emails[i]);
    if (setObj[email]) {
      return true;
    }
  }
  return false;
}

function redactText_(input, maxLen) {
  var text = (input || '').toString();
  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig, '[email]');
  text = text.replace(/\b\d{6,}\b/g, '[number]');
  text = text.replace(/\s+/g, ' ').trim();

  var limit = Number(maxLen || ES_CONFIG.DEFAULTS.redaction_max_len);
  if (text.length <= limit) {
    return text;
  }
  return text.slice(0, limit - 3) + '...';
}

function normalizeBodyText_(body) {
  var text = (body || '').toString();

  var lines = text.split(/\r?\n/);
  var cleaned = [];
  for (var i = 0; i < lines.length; i += 1) {
    var line = lines[i];
    if (/^>/.test(line.trim())) {
      continue;
    }
    if (/^on\s.+wrote:$/i.test(line.trim())) {
      break;
    }
    cleaned.push(line);
  }

  return cleaned.join(' ').replace(/\s+/g, ' ').trim();
}

function stateRank_(state) {
  if (state === ES_CONFIG.FINAL_STATE.ESCALATION) {
    return 2;
  }
  if (state === ES_CONFIG.FINAL_STATE.DISPUTE) {
    return 1;
  }
  return 0;
}

function stateForRuleScore_(score, cfg) {
  if (score >= cfg.rule_escalation_threshold) {
    return ES_CONFIG.FINAL_STATE.ESCALATION;
  }
  if (score >= cfg.rule_dispute_threshold) {
    return ES_CONFIG.FINAL_STATE.DISPUTE;
  }
  return ES_CONFIG.FINAL_STATE.NONE;
}

function stateForApiResponse_(apiResponse, cfg) {
  if (!apiResponse || !apiResponse.success) {
    return ES_CONFIG.FINAL_STATE.NONE;
  }

  var label = (apiResponse.label || '').toLowerCase();
  var confidence = Number(apiResponse.confidence || 0);

  if (label === ES_CONFIG.FINAL_STATE.ESCALATION) {
    if (confidence >= cfg.api_escalation_threshold) {
      return ES_CONFIG.FINAL_STATE.ESCALATION;
    }
    // Downgrade: API said escalation but confidence is below escalation threshold.
    // If confidence still meets dispute threshold, treat as dispute instead of discarding.
    if (confidence >= cfg.api_dispute_threshold) {
      return ES_CONFIG.FINAL_STATE.DISPUTE;
    }
    return ES_CONFIG.FINAL_STATE.NONE;
  }

  if (label === ES_CONFIG.FINAL_STATE.DISPUTE && confidence >= cfg.api_dispute_threshold) {
    return ES_CONFIG.FINAL_STATE.DISPUTE;
  }

  return ES_CONFIG.FINAL_STATE.NONE;
}

function maxState_(a, b) {
  return stateRank_(a) >= stateRank_(b) ? a : b;
}

/**
 * Subject-only urgency override.
 * Checks for unmistakable high-severity signals in the subject line
 * that should bypass the safe_band_max gate and force an API call.
 * This is a lightweight check (no API cost) — the API still decides
 * the final classification.
 */
function hasSubjectUrgencyOverride_(subject) {
  var s = (subject || '').toLowerCase();
  var urgencyPatterns = [
    /\brefund\b/,
    /\bdissatisf/,
    /\blegal action\b/,
    /\blawsuit\b/,
    /\bchargeback\b/,
    /\bbreach of contract\b/,
    /\btermina(te|tion|ting)\b/,
    /\bcancel(ling|lation)?\b/,
    /\bdemand(ing)? (compensation|refund|payment)\b/,
    /\bunhappy\b/,
    /\bend (my |our |the )?(contract|collaboration|partnership|agreement)\b/
  ];
  for (var i = 0; i < urgencyPatterns.length; i++) {
    if (urgencyPatterns[i].test(s)) {
      return true;
    }
  }
  return false;
}

function buildDedupKey_(mailboxId, threadId, state) {
  return [mailboxId || '', threadId || '', state || ''].join('|');
}

function asUtcMs_(isoString) {
  var dt = isoString ? new Date(isoString) : new Date();
  return dt.getTime();
}

function minutesAgoDate_(min) {
  var dt = new Date();
  dt.setMinutes(dt.getMinutes() - Number(min || 0));
  return dt;
}

function getIsoWeekKey_(dateObj) {
  var d = new Date(Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate()));
  var dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  var yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  var week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return d.getUTCFullYear() + '-W' + (week < 10 ? '0' : '') + week;
}

function getMondayOfWeek_(dateObj) {
  var d = new Date(dateObj.getTime());
  d.setHours(0, 0, 0, 0);
  var day = d.getDay();
  var diff = day === 0 ? -6 : (1 - day);
  d.setDate(d.getDate() + diff);
  return d;
}

function getRecentWeekKeys_(count) {
  var keys = [];
  var currentMonday = getMondayOfWeek_(new Date());
  for (var i = 0; i < count; i += 1) {
    var dt = new Date(currentMonday.getTime());
    dt.setDate(dt.getDate() - (i * 7));
    keys.push(getIsoWeekKey_(dt));
  }
  return keys.reverse();
}

function toCsvCell_(values) {
  return (values || []).join(', ');
}

function nonEmpty_(value, fallback) {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }
  return value;
}

function withScriptLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function actionResponse_(text) {
  return jsonResponse_({
    actionResponse: {
      type: 'NEW_MESSAGE',
      newMessage: {
        text: text
      }
    }
  });
}

function maybeExtractMessageIdFromEvent_(chatEvent) {
  try {
    return chatEvent.message && chatEvent.message.name ? chatEvent.message.name : '';
  } catch (err) {
    return '';
  }
}

function parseEventActionParameters_(chatEvent) {
  var out = {};
  var params = (chatEvent && chatEvent.common && chatEvent.common.parameters) || [];
  for (var i = 0; i < params.length; i += 1) {
    out[params[i].key] = params[i].value;
  }
  return out;
}
