function runSpokePolling() {
  var cfg = getRuntimeConfig_();
  var scriptCfg = getScriptConfig_();
  var mode = cfg.spoke_delivery_mode === 'hub' ? 'hub' : 'direct';

  if (mode === 'hub' && !scriptCfg.hubEndpoint) {
    throw new Error('Set Script Property HUB_ENDPOINT_URL when spoke_delivery_mode=hub.');
  }

  var startMs = new Date().getTime();
  var deadlineMs = startMs + Math.max(30000, Number(cfg.spoke_max_run_ms || 240000));
  var maxThreads = Math.max(1, Math.min(200, Number(cfg.max_threads_per_run || 25)));
  var maxEvents = Math.max(1, Math.min(100, Number(cfg.max_events_per_run || 10)));
  var lookback = Math.max(15, Number(cfg.lookback_min || 30));
  var query = 'in:inbox newer_than:' + lookback + 'm';
  var threads = GmailApp.search(query, 0, maxThreads);
  console.log('[Spoke] Query: "' + query + '" → ' + threads.length + ' threads');
  var deliveredCount = 0;
  var skippedCount = 0;
  var skippedNoInbound = 0;
  var attemptedCount = 0;
  var errorCount = 0;
  var earlyStop = '';

  for (var i = 0; i < threads.length; i += 1) {
    if (new Date().getTime() >= deadlineMs) {
      earlyStop = 'run_deadline_reached';
      break;
    }

    if (deliveredCount >= maxEvents) {
      earlyStop = 'max_events_reached';
      break;
    }

    var thread = threads[i];
    var msg = getLatestInboundMessage_(thread, cfg);
    if (!msg) {
      skippedNoInbound += 1;
      var skippedThreadId = (thread && typeof thread.getId === 'function') ? thread.getId() : 'unknown-thread';
      var skippedSubject = (thread && typeof thread.getFirstMessageSubject === 'function') ? (thread.getFirstMessageSubject() || '') : '';
      console.log('[Spoke] Skipped thread ' + skippedThreadId + ' (subject: "' + skippedSubject + '") - no inbound external message found');
      continue;
    }

    if (alreadySeenMessage_(msg.getId())) {
      skippedCount += 1;
      console.log('[Spoke] Skipped seen message ' + msg.getId() + ' (subject: "' + msg.getSubject() + '")');
      continue;
    }

    var event = buildSpokeEvent_(thread, msg, scriptCfg.mailboxId, cfg);
    attemptedCount += 1;
    try {
      deliverSpokeEvent_(mode, scriptCfg.hubEndpoint, event);
      markMessageSeen_(msg.getId());
      deliveredCount += 1;
    } catch (err) {
      errorCount += 1;
      logError_('runSpokePolling.sendSpokeEvent', err, {
        mailbox_id: scriptCfg.mailboxId,
        thread_id: event.thread_id,
        event_id: event.event_id,
        mode: mode
      });
    }
  }

  var durationMs = new Date().getTime() - startMs;
  logMetric_('spoke_run_processed_threads', threads.length, {mailbox_id: scriptCfg.mailboxId});
  logMetric_('spoke_run_mode', mode, {mailbox_id: scriptCfg.mailboxId});
  logMetric_('spoke_run_delivered_events', deliveredCount, {mailbox_id: scriptCfg.mailboxId});
  logMetric_('spoke_run_attempted_events', attemptedCount, {mailbox_id: scriptCfg.mailboxId});
  logMetric_('spoke_run_skipped_seen', skippedCount, {mailbox_id: scriptCfg.mailboxId});
  logMetric_('spoke_run_skipped_no_inbound', skippedNoInbound, {mailbox_id: scriptCfg.mailboxId});
  logMetric_('spoke_run_errors', errorCount, {mailbox_id: scriptCfg.mailboxId});
  logMetric_('spoke_run_duration_ms', durationMs, {mailbox_id: scriptCfg.mailboxId});
  if (earlyStop) {
    logMetric_('spoke_run_early_stop', earlyStop, {mailbox_id: scriptCfg.mailboxId});
  }

  var runResult = {
    mode: mode,
    queried_threads: threads.length,
    delivered_events: deliveredCount,
    attempted_events: attemptedCount,
    skipped_seen: skippedCount,
    skipped_no_inbound: skippedNoInbound,
    errors: errorCount,
    early_stop: earlyStop || '',
    duration_ms: durationMs
  };

  // Write heartbeat (non-fatal)
  try {
    writeHeartbeat_(scriptCfg.mailboxId, runResult);
  } catch (hbErr) {
    console.error('[Spoke] Heartbeat write failed: ' + (hbErr.message || String(hbErr)));
  }

  return runResult;
}

function deliverSpokeEvent_(mode, hubEndpoint, event) {
  if (mode === 'direct') {
    return processSpokeEvent_(event);
  }
  return sendSpokeEventToHub_(hubEndpoint, event);
}

function getLatestInboundMessage_(thread, cfg) {
  var messages = thread.getMessages();
  var threadId = (thread && typeof thread.getId === 'function') ? thread.getId() : 'unknown-thread';

  for (var i = messages.length - 1; i >= 0; i -= 1) {
    var fromEmail = extractEmail_(messages[i].getFrom());
    if (!fromEmail) {
      console.log('[Spoke] Thread ' + threadId + ' msg[' + i + ']: from=(empty) - skipped (no sender)');
      continue;
    }

    var fromDomain = extractDomain_(fromEmail);
    var internalByDomain = isDomainInSet_(fromDomain, cfg.internalDomainsSet);
    var internalByMonitored = !!cfg.monitoredAddressesSet[fromEmail];
    var isInternal = internalByDomain || internalByMonitored;

    console.log('[Spoke] Thread ' + threadId + ' msg[' + i + ']: from=' + fromEmail
      + ', domain=' + fromDomain
      + ', internalByDomain=' + internalByDomain
      + ', internalByMonitored=' + internalByMonitored
      + ', verdict=' + (isInternal ? 'INTERNAL' : 'EXTERNAL'));

    if (!isInternal) {
      return messages[i];
    }
  }

  return null;
}

function buildSpokeEvent_(thread, msg, mailboxId, cfg) {
  var plainBody = normalizeBodyText_(msg.getPlainBody() || msg.getBody() || '');
  plainBody = plainBody.slice(0, 12000);

  var senderEmail = extractEmail_(msg.getFrom());
  var senderDomain = extractDomain_(senderEmail);
  var toEmails = extractEmailsFromHeader_(msg.getTo());
  var ccEmails = extractEmailsFromHeader_(msg.getCc());
  var toCcPresent = (toEmails.length + ccEmails.length) > 0;
  var snippet = redactText_(plainBody || msg.getSnippet(), cfg.redaction_max_len);

  return {
    event_type: 'spoke_email_event',
    event_id: generateId_('evt'),
    mailbox_id: mailboxId,
    thread_id: thread.getId(),
    message_id: msg.getId(),
    message_date: msg.getDate().toISOString(),
    sender_email: senderEmail,
    sender_domain: senderDomain,
    to_emails: toEmails,
    cc_emails: ccEmails,
    to_cc_present: toCcPresent,
    subject: msg.getSubject() || thread.getFirstMessageSubject() || '',
    latest_body: plainBody,
    redacted_snippet: snippet,
    thread_url: 'https://mail.google.com/mail/u/0/#inbox/' + thread.getId(),
    source: {
      spoke_script_version: ES_CONFIG.VERSION,
      emitted_at: nowIso_()
    }
  };
}

function sendSpokeEventToHub_(endpointUrl, event) {
  var payloadJson = JSON.stringify(event);
  var requestUrl = endpointUrl;
  var headers = {
    'Content-Type': 'application/json'
  };

  var sharedSecret = PropertiesService.getScriptProperties().getProperty('HUB_SHARED_SECRET') || '';
  if (sharedSecret) {
    var signature = hashText_(payloadJson + sharedSecret);
    headers['X-ES-Signature'] = signature;
    requestUrl = upsertQueryParam_(endpointUrl, 'sig', signature);
  }

  var resp = UrlFetchApp.fetch(requestUrl, {
    method: 'post',
    headers: headers,
    payload: payloadJson,
    muteHttpExceptions: true,
    contentType: 'application/json'
  });

  var code = resp.getResponseCode();
  var text = resp.getContentText() || '';
  var parsed = safeJsonParse_(text, {});

  if (code < 200 || code >= 300) {
    throw new Error('Hub endpoint failed with code ' + code + ': ' + text);
  }

  if (parsed && parsed.ok === false) {
    throw new Error('Hub rejected event: ' + (parsed.error || parsed.reason || 'unknown_error') + ' raw=' + text);
  }
}

function upsertQueryParam_(url, key, value) {
  var base = (url || '').toString();
  var k = encodeURIComponent(key || '');
  var v = encodeURIComponent(value || '');
  if (!k) {
    return base;
  }

  var hashSplit = base.split('#');
  var withoutHash = hashSplit[0];
  var hashPart = hashSplit.length > 1 ? '#' + hashSplit.slice(1).join('#') : '';
  var parts = withoutHash.split('?');
  var path = parts[0];
  var query = parts.length > 1 ? parts.slice(1).join('?') : '';
  var pairs = query ? query.split('&').filter(function(item) { return !!item; }) : [];
  var out = [];
  var replaced = false;

  for (var i = 0; i < pairs.length; i += 1) {
    var eqIdx = pairs[i].indexOf('=');
    var existingKey = eqIdx >= 0 ? pairs[i].slice(0, eqIdx) : pairs[i];
    if (existingKey === k) {
      out.push(k + '=' + v);
      replaced = true;
    } else {
      out.push(pairs[i]);
    }
  }

  if (!replaced) {
    out.push(k + '=' + v);
  }

  return path + '?' + out.join('&') + hashPart;
}

function alreadySeenMessage_(messageId) {
  var cache = CacheService.getScriptCache();
  return cache.get('seen:' + messageId) === '1';
}

function markMessageSeen_(messageId) {
  var cache = CacheService.getScriptCache();
  cache.put('seen:' + messageId, '1', 21600);
}

function installSpokeTrigger() {
  var cfg = getRuntimeConfig_();
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i += 1) {
    if (existing[i].getHandlerFunction() === 'runSpokePolling') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger('runSpokePolling')
    .timeBased()
    .everyMinutes(cfg.poll_interval_min)
    .create();

  return 'Spoke trigger installed for every ' + cfg.poll_interval_min + ' minutes.';
}
