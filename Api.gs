function callClassifierWithRetry_(event, cfg) {
  var key = cfg.api_key || PropertiesService.getScriptProperties().getProperty('API_KEY') || '';
  var endpoint = resolveClassifierEndpoint_(cfg);
  var useGemini = isGeminiEndpoint_(endpoint) || looksLikeGeminiModel_(cfg.api_model);

  if (!endpoint) {
    return {
      success: false,
      status: 'not_configured',
      label: '',
      confidence: 0,
      attempts: 0,
      raw: null,
      raw_text: '',
      reset_at: ''
    };
  }

  var started = new Date().getTime();
  var retryWindowMs = Math.min(cfg.api_retry_window_min * 60 * 1000, getApiRetryWindowCapMs_());
  var attempts = 0;
  var backoffMs = 1000;
  var lastFailure = null;

  while ((new Date().getTime() - started) < retryWindowMs) {
    attempts += 1;

    try {
      var response = callClassifierOnce_(event, cfg, {
        endpoint: endpoint,
        api_key: key,
        use_gemini: useGemini
      });
      if (response.success) {
        response.attempts = attempts;
        response.reset_at = '';
        return response;
      }

      lastFailure = response;
      if (!response.retryable) {
        response.attempts = attempts;
        response.reset_at = estimateApiResetAt_(response);
        return response;
      }
    } catch (err) {
      lastFailure = {
        success: false,
        retryable: true,
        status: 'exception',
        label: '',
        confidence: 0,
        raw: null,
        raw_text: '',
        attempts: attempts,
        error: err.message || String(err)
      };
    }

    Utilities.sleep(backoffMs);
    backoffMs = Math.min(backoffMs * 2, 8000);
  }

  return {
    success: false,
    retryable: false,
    status: (lastFailure && lastFailure.status) || 'timeout_window_exceeded',
    label: '',
    confidence: 0,
    attempts: attempts,
    raw: lastFailure && lastFailure.raw ? lastFailure.raw : null,
    raw_text: lastFailure && lastFailure.raw_text ? lastFailure.raw_text : '',
    reset_at: estimateApiResetAt_(lastFailure)
  };
}

function getApiRetryWindowCapMs_() {
  // Apps Script hard-stops executions in minutes; keep classifier retry bounded.
  return 120000;
}

function callClassifierOnce_(event, cfg, context) {
  var endpoint = (context && context.endpoint) ? context.endpoint : resolveClassifierEndpoint_(cfg);
  var key = (context && context.api_key !== undefined)
    ? context.api_key
    : (cfg.api_key || PropertiesService.getScriptProperties().getProperty('API_KEY') || '');
  var useGemini = context && context.use_gemini;

  // OpenAI-compatible endpoints (OpenRouter, OpenAI, etc.) take precedence
  // even if the model name contains "gemini" (e.g. google/gemini-2.0-flash via OpenRouter)
  if (isOpenAICompatibleEndpoint_(endpoint)) {
    return callOpenAIClassifierOnce_(event, cfg, endpoint, key);
  }

  if (useGemini) {
    return callGeminiClassifierOnce_(event, cfg, endpoint, key);
  }

  var headers = {'Content-Type': 'application/json'};

  if (key) {
    if ((cfg.api_key_header || 'Authorization').toLowerCase() === 'authorization' && key.indexOf('Bearer ') !== 0) {
      headers[cfg.api_key_header || 'Authorization'] = 'Bearer ' + key;
    } else {
      headers[cfg.api_key_header || 'Authorization'] = key;
    }
  }

  var payload = {
    model: cfg.api_model || '',
    input: {
      subject: event.subject || '',
      text: event.latest_body || '',
      mailbox_id: event.mailbox_id || '',
      thread_id: event.thread_id || '',
      sender_email: event.sender_email || ''
    },
    labels: ['none', 'dispute', 'escalation']
  };

  var response = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    headers: headers,
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    contentType: 'application/json',
    followRedirects: true,
    validateHttpsCertificates: true,
    escaping: false
  });

  var code = response.getResponseCode();
  var bodyText = response.getContentText() || '';
  var bodyJson = safeJsonParse_(bodyText, {});

  if (code >= 200 && code < 300) {
    if (!isJsonContentType_(response)) {
      return {
        success: false,
        retryable: false,
        status: 'invalid_content_type',
        label: '',
        confidence: 0,
        raw: null,
        raw_text: bodyText
      };
    }
    var normalized = normalizeClassifierPayload_(bodyJson);
    return {
      success: true,
      retryable: false,
      status: 'ok',
      label: normalized.label,
      confidence: normalized.confidence,
      raw: bodyJson,
      raw_text: bodyText
    };
  }

  var retryable = isRetryableApiError_(code, bodyJson, bodyText);
  return {
    success: false,
    retryable: retryable,
    status: 'http_' + code,
    label: '',
    confidence: 0,
    raw: bodyJson,
    raw_text: bodyText
  };
}

function callGeminiClassifierOnce_(event, cfg, endpoint, apiKey) {
  var geminiEndpoint = appendGeminiApiKey_(endpoint, apiKey);
  if (!geminiEndpoint) {
    return {
      success: false,
      retryable: false,
      status: 'not_configured',
      label: '',
      confidence: 0,
      raw: null,
      raw_text: ''
    };
  }

  if (isGeminiEndpoint_(geminiEndpoint) && geminiEndpoint.indexOf('key=') < 0) {
    return {
      success: false,
      retryable: false,
      status: 'missing_api_key',
      label: '',
      confidence: 0,
      raw: null,
      raw_text: ''
    };
  }

  var bodyMaxChars = 6000;
  var bodyText = (event.latest_body || '').toString().slice(0, bodyMaxChars);
  var prompt = buildGeminiClassifierPrompt_(event.subject || '', bodyText, event);

  var payload = {
    contents: [
      {
        role: 'user',
        parts: [{text: prompt}]
      }
    ],
    generationConfig: {
      temperature: 0,
      topP: 0.1,
      maxOutputTokens: 120
    }
  };

  var response = UrlFetchApp.fetch(geminiEndpoint, {
    method: 'post',
    headers: {'Content-Type': 'application/json'},
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    contentType: 'application/json',
    followRedirects: true,
    validateHttpsCertificates: true,
    escaping: false
  });

  var code = response.getResponseCode();
  var bodyRaw = response.getContentText() || '';
  var bodyJson = safeJsonParse_(bodyRaw, {});

  if (code >= 200 && code < 300) {
    if (!isJsonContentType_(response)) {
      return {
        success: false,
        retryable: false,
        status: 'invalid_content_type',
        label: '',
        confidence: 0,
        raw: null,
        raw_text: bodyRaw
      };
    }
    var normalized = normalizeClassifierPayload_(bodyJson);
    return {
      success: true,
      retryable: false,
      status: 'ok',
      label: normalized.label,
      confidence: normalized.confidence,
      raw: bodyJson,
      raw_text: bodyRaw
    };
  }

  var retryable = isRetryableApiError_(code, bodyJson, bodyRaw);
  return {
    success: false,
    retryable: retryable,
    status: 'http_' + code,
    label: '',
    confidence: 0,
    raw: bodyJson,
    raw_text: bodyRaw
  };
}

function isOpenAICompatibleEndpoint_(endpoint) {
  var value = (endpoint || '').toString().toLowerCase();
  return value.indexOf('openrouter.ai') >= 0
      || value.indexOf('api.openai.com') >= 0
      || value.indexOf('/v1/chat/completions') >= 0;
}

function callOpenAIClassifierOnce_(event, cfg, endpoint, apiKey) {
  var bodyMaxChars = 6000;
  var bodyText = (event.latest_body || '').toString().slice(0, bodyMaxChars);
  var prompt = buildGeminiClassifierPrompt_(event.subject || '', bodyText, event);

  var headers = {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + apiKey
  };

  // OpenRouter recommends identifying the calling app
  if (endpoint.toLowerCase().indexOf('openrouter.ai') >= 0) {
    headers['HTTP-Referer'] = 'https://script.google.com';
    headers['X-OpenRouter-Title'] = 'Escalation Sentinel';
  }

  var payload = {
    model: cfg.api_model || '',
    messages: [
      { role: 'user', content: prompt }
    ],
    temperature: 0,
    max_tokens: 120
  };

  var response = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    headers: headers,
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    contentType: 'application/json',
    followRedirects: true,
    validateHttpsCertificates: true,
    escaping: false
  });

  var code = response.getResponseCode();
  var bodyRaw = response.getContentText() || '';
  var bodyJson = safeJsonParse_(bodyRaw, {});

  if (code >= 200 && code < 300) {
    if (!isJsonContentType_(response)) {
      return {
        success: false, retryable: false, status: 'invalid_content_type',
        label: '', confidence: 0, raw: null, raw_text: bodyRaw
      };
    }
    var normalized = normalizeClassifierPayload_(bodyJson);
    return {
      success: true, retryable: false, status: 'ok',
      label: normalized.label, confidence: normalized.confidence,
      raw: bodyJson, raw_text: bodyRaw
    };
  }

  var retryable = isRetryableApiError_(code, bodyJson, bodyRaw);
  return {
    success: false, retryable: retryable, status: 'http_' + code,
    label: '', confidence: 0, raw: bodyJson, raw_text: bodyRaw
  };
}

function normalizeClassifierPayload_(bodyJson) {
  var label = '';
  var confidence = 0;

  if (bodyJson.label) {
    label = String(bodyJson.label).toLowerCase();
  } else if (bodyJson.result && bodyJson.result.label) {
    label = String(bodyJson.result.label).toLowerCase();
  } else if (bodyJson.output && bodyJson.output.label) {
    label = String(bodyJson.output.label).toLowerCase();
  }

  if (!label && bodyJson.candidates && bodyJson.candidates.length) {
    var geminiOut = extractGeminiLabelConfidence_(bodyJson);
    if (geminiOut) {
      label = geminiOut.label;
      confidence = geminiOut.confidence;
    }
  }

  // OpenAI-compatible response: choices[0].message.content contains JSON string
  if (!label && bodyJson.choices && bodyJson.choices.length) {
    var openaiOut = extractOpenAILabelConfidence_(bodyJson);
    if (openaiOut) {
      label = openaiOut.label;
      confidence = openaiOut.confidence;
    }
  }

  if (bodyJson.confidence !== undefined) {
    confidence = Number(bodyJson.confidence || 0);
  } else if (bodyJson.result && bodyJson.result.confidence !== undefined) {
    confidence = Number(bodyJson.result.confidence || 0);
  } else if (bodyJson.output && bodyJson.output.confidence !== undefined) {
    confidence = Number(bodyJson.output.confidence || 0);
  }

  if (label !== ES_CONFIG.FINAL_STATE.DISPUTE && label !== ES_CONFIG.FINAL_STATE.ESCALATION) {
    label = ES_CONFIG.FINAL_STATE.NONE;
  }

  if (isNaN(confidence)) {
    confidence = 0;
  }
  confidence = Math.max(0, Math.min(1, confidence));

  return {
    label: label,
    confidence: Number(confidence.toFixed(4))
  };
}

function isJsonContentType_(response) {
  try {
    var headers = response.getHeaders();
    var ct = (headers['Content-Type'] || headers['content-type'] || '').toString().toLowerCase();
    return ct.indexOf('application/json') >= 0;
  } catch (e) {
    return false;
  }
}

function isRetryableApiError_(code, bodyJson, bodyText) {
  if (code >= 500) {
    return true;
  }

  if (code !== 429) {
    return false;
  }

  var text = ((bodyText || '') + ' ' + JSON.stringify(bodyJson || {})).toLowerCase();

  // Hard quota exhausted (daily or disabled free-tier) should fail fast.
  if (text.indexOf('limit: 0') >= 0 ||
      text.indexOf('perday') >= 0 ||
      text.indexOf('requestsperday') >= 0 ||
      text.indexOf('quota exceeded') >= 0 && text.indexOf('retry in') < 0) {
    return false;
  }

  return true;
}

function resolveClassifierEndpoint_(cfg) {
  var endpoint = (cfg.api_endpoint || '').toString().trim();
  var model = (cfg.api_model || '').toString().trim();

  if (endpoint && model && endpoint.indexOf('{model}') >= 0) {
    endpoint = endpoint.replace('{model}', encodeURIComponent(model));
  }

  if (!endpoint && looksLikeGeminiModel_(model)) {
    endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  }

  return endpoint;
}

function looksLikeGeminiModel_(model) {
  var value = (model || '').toString().trim().toLowerCase();
  return value.indexOf('gemini') >= 0;
}

function isGeminiEndpoint_(endpoint) {
  var value = (endpoint || '').toString().toLowerCase();
  return value.indexOf('generativelanguage.googleapis.com') >= 0;
}

function appendGeminiApiKey_(endpoint, apiKey) {
  var value = (endpoint || '').toString().trim();
  if (!value) {
    return '';
  }
  if (!isGeminiEndpoint_(value)) {
    return value;
  }
  if (value.indexOf('key=') >= 0) {
    return value;
  }
  if (!apiKey) {
    return value;
  }
  var sep = value.indexOf('?') >= 0 ? '&' : '?';
  return value + sep + 'key=' + encodeURIComponent(apiKey);
}

function buildGeminiClassifierPrompt_(subject, body, event) {
  var mailbox = (event.mailbox_id || '').toString();
  var sender = (event.sender_email || '').toString();
  var threadId = (event.thread_id || '').toString();

  return [
    'Classify this inbound client email for escalation monitoring.',
    'Return only JSON with exactly these keys:',
    '{"label":"none|dispute|escalation","confidence":0..1}',
    'Definitions:',
    '- escalation: severe/time-critical risk (legal/security/payment hold/termination/site down/checkout broken/executive escalation).',
    '- dispute: conflict or blame likely to require senior intervention but not the highest severity.',
    '- none: normal operational communication.',
    'Rules:',
    '- Be conservative to reduce false positives.',
    '- If unsure, use label "none" with confidence <= 0.60.',
    '- Confidence must be a decimal between 0 and 1.',
    '',
    'Context:',
    'mailbox_id=' + mailbox,
    'thread_id=' + threadId,
    'sender_email=' + sender,
    '',
    '--- BEGIN EMAIL ---',
    'Subject: ' + (subject || ''),
    '',
    (body || ''),
    '--- END EMAIL ---'
  ].join('\n');
}

function extractGeminiLabelConfidence_(bodyJson) {
  var text = extractGeminiText_(bodyJson);
  if (!text) {
    return null;
  }

  var parsed = parsePossiblyWrappedJson_(text);
  if (!parsed) {
    return inferLabelConfidenceFromText_(text);
  }

  return {
    label: (parsed.label || '').toString().toLowerCase(),
    confidence: Number(parsed.confidence || 0)
  };
}

function extractOpenAILabelConfidence_(bodyJson) {
  if (!bodyJson || !bodyJson.choices || !bodyJson.choices.length) {
    return null;
  }

  var choice = bodyJson.choices[0] || {};
  var message = choice.message || {};
  var text = (message.content || '').toString().trim();
  if (!text) {
    return null;
  }

  var parsed = parsePossiblyWrappedJson_(text);
  if (!parsed) {
    return inferLabelConfidenceFromText_(text);
  }

  return {
    label: (parsed.label || '').toString().toLowerCase(),
    confidence: Number(parsed.confidence || 0)
  };
}

function extractGeminiText_(bodyJson) {
  if (!bodyJson || !bodyJson.candidates || !bodyJson.candidates.length) {
    return '';
  }

  var candidate = bodyJson.candidates[0] || {};
  var content = candidate.content || {};
  var parts = content.parts || [];
  var out = [];

  for (var i = 0; i < parts.length; i += 1) {
    if (parts[i] && parts[i].text) {
      out.push(parts[i].text);
    }
  }

  return out.join('\n').trim();
}

function parsePossiblyWrappedJson_(text) {
  if (!text) {
    return null;
  }

  var raw = (text || '').toString().trim();
  var cleaned = raw.replace(/```json/ig, '```').replace(/```/g, '').trim();

  var direct = safeJsonParse_(cleaned, null);
  if (direct) {
    return direct;
  }

  var match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) {
    return null;
  }

  return safeJsonParse_(match[0], null);
}

function inferLabelConfidenceFromText_(text) {
  var raw = (text || '').toString().toLowerCase();
  var label = ES_CONFIG.FINAL_STATE.NONE;
  var confidence = 0;

  if (/\bescalation\b/.test(raw)) {
    label = ES_CONFIG.FINAL_STATE.ESCALATION;
  } else if (/\bdispute\b/.test(raw)) {
    label = ES_CONFIG.FINAL_STATE.DISPUTE;
  }

  var confidenceMatch = raw.match(/confidence[^0-9]*([01](?:\.\d+)?)/);
  if (confidenceMatch && confidenceMatch[1]) {
    confidence = Number(confidenceMatch[1]);
  }

  if (label !== ES_CONFIG.FINAL_STATE.NONE && confidence <= 0) {
    label = ES_CONFIG.FINAL_STATE.NONE;
  }

  return {
    label: label,
    confidence: confidence
  };
}

function estimateApiResetAt_(apiResult) {
  if (!apiResult || apiResult.success) {
    return '';
  }

  var text = ((apiResult.raw_text || '') + ' ' + JSON.stringify(apiResult.raw || {})).toLowerCase();
  var retryDelayMs = extractRetryDelayMsFromErrorText_(text);
  if (retryDelayMs > 0) {
    return new Date(new Date().getTime() + retryDelayMs).toISOString();
  }

  if ((apiResult.status || '') === 'http_429') {
    if (text.indexOf('perday') >= 0 ||
        text.indexOf('requestsperday') >= 0 ||
        text.indexOf('limit: 0') >= 0 ||
        text.indexOf('daily') >= 0) {
      return estimateNextMidnightIso_('America/Los_Angeles');
    }
  }

  return '';
}

function extractRetryDelayMsFromErrorText_(text) {
  var raw = (text || '').toString().toLowerCase();
  if (!raw) {
    return 0;
  }

  var retryAfterMatch = raw.match(/retry[-\s]*after[^0-9]*([0-9]+)/i);
  if (retryAfterMatch && retryAfterMatch[1]) {
    return Number(retryAfterMatch[1]) * 1000;
  }

  var retryInMatch = raw.match(/retry in[^0-9]*([0-9]+(?:\.[0-9]+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/i);
  if (retryInMatch && retryInMatch[1]) {
    var value = Number(retryInMatch[1]);
    var unit = retryInMatch[2] || 's';
    if (isNaN(value)) {
      return 0;
    }
    if (/^h/.test(unit)) {
      return Math.round(value * 60 * 60 * 1000);
    }
    if (/^m/.test(unit)) {
      return Math.round(value * 60 * 1000);
    }
    return Math.round(value * 1000);
  }

  var retryDelayMatch = raw.match(/"retrydelay"\s*:\s*"([0-9]+)s"/i);
  if (retryDelayMatch && retryDelayMatch[1]) {
    return Number(retryDelayMatch[1]) * 1000;
  }

  return 0;
}

function estimateNextMidnightIso_(timeZone) {
  var tz = timeZone || 'America/Los_Angeles';
  var now = new Date();
  var datePart = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var offsetRaw = Utilities.formatDate(now, tz, 'Z');
  var offsetIso = offsetRaw.slice(0, 3) + ':' + offsetRaw.slice(3);
  var localMidnight = new Date(datePart + 'T00:00:00' + offsetIso);
  localMidnight.setDate(localMidnight.getDate() + 1);
  return localMidnight.toISOString();
}

function getApiLimitWindowReport_(apiResult) {
  var status = apiResult && apiResult.status ? apiResult.status : '';
  var resetAt = estimateApiResetAt_(apiResult);
  var text = ((apiResult && apiResult.raw_text) || '') + ' ' + JSON.stringify((apiResult && apiResult.raw) || {});
  var lower = text.toLowerCase();
  var limitType = 'unknown';

  if (status === 'http_429') {
    if (lower.indexOf('perday') >= 0 || lower.indexOf('requestsperday') >= 0 || lower.indexOf('daily') >= 0 || lower.indexOf('limit: 0') >= 0) {
      limitType = 'daily_quota';
    } else if (extractRetryDelayMsFromErrorText_(lower) > 0) {
      limitType = 'rate_limit';
    } else {
      limitType = 'quota_or_rate_limit';
    }
  }

  return {
    status: status,
    limit_type: limitType,
    reset_at: resetAt
  };
}
