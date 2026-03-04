function postIncidentToChat_(event, cfg) {
  var cardMessage = buildIncidentChatMessage_(event);

  if (cfg.chat_space_name) {
    var threadKey = 'incident-' + event.mailbox_id + '-' + event.thread_id;

    // Prefer service account auth (supports cardsV2 + interactive buttons)
    var saKeyJson = PropertiesService.getScriptProperties().getProperty('SERVICE_ACCOUNT_KEY') || '';
    if (saKeyJson) {
      return postChatMessageByServiceAccount_(cfg.chat_space_name, cardMessage, threadKey, saKeyJson);
    }

    // Fallback: user token auth (text-only — cards are rejected by the API)
    console.warn('[Chat] SERVICE_ACCOUNT_KEY not set. Falling back to user-token auth (text-only, no cards/buttons). Set SERVICE_ACCOUNT_KEY script property for rich card delivery.');
    return postChatMessageByUserToken_(cfg.chat_space_name, cardMessage, threadKey);
  }

  if (cfg.chat_webhook_url) {
    UrlFetchApp.fetch(cfg.chat_webhook_url, {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify(cardMessage)
    });
    return '';
  }

  throw new Error('No chat delivery configuration found. Set chat_space_name or chat_webhook_url.');
}

function postChatMessageByUserToken_(spaceName, message, threadKey) {
  var normalizedSpace = normalizeChatSpaceName_(spaceName);
  var baseUrl = 'https://chat.googleapis.com/v1/' + normalizedSpace + '/messages';
  var url = baseUrl + '?threadKey=' + encodeURIComponent(threadKey || '');

  var first = sendChatMessageHttp_(url, message);
  var code = first.code;
  var text = first.text;
  var json = first.json;

  if (code >= 200 && code < 300) {
    return json && json.name ? json.name : '';
  }

  // Chat API does not allow card payloads with user credentials. Fallback to text-only.
  if (code === 400 && /Message cannot have cards/i.test(text || '')) {
    console.warn('[Chat] Card payload rejected (user token auth). Cards require app/service-account auth. Set SERVICE_ACCOUNT_KEY for rich cards with interactive buttons.');
    var fallback = sendChatMessageHttp_(url, toTextOnlyMessage_(message));
    if (fallback.code >= 200 && fallback.code < 300) {
      return fallback.json && fallback.json.name ? fallback.json.name : '';
    }
    throw new Error('Chat post failed with code ' + fallback.code + ': ' + fallback.text);
  }

  throw new Error('Chat post failed with code ' + code + ': ' + text);
}

function sendChatMessageHttp_(url, payload) {
  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken()
    },
    muteHttpExceptions: true,
    payload: JSON.stringify(payload)
  });

  var code = resp.getResponseCode();
  var text = resp.getContentText() || '';
  var json = safeJsonParse_(text, {});

  return {
    code: code,
    text: text,
    json: json
  };
}

// ── Service Account Auth (supports cardsV2 + interactive buttons) ────

function postChatMessageByServiceAccount_(spaceName, message, threadKey, saKeyJson) {
  var token = getServiceAccountToken_(saKeyJson);
  var normalizedSpace = normalizeChatSpaceName_(spaceName);
  var url = 'https://chat.googleapis.com/v1/' + normalizedSpace + '/messages'
    + '?threadKey=' + encodeURIComponent(threadKey || '')
    + '&messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD';

  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + token
    },
    muteHttpExceptions: true,
    payload: JSON.stringify(message)
  });

  var code = resp.getResponseCode();
  var text = resp.getContentText() || '';

  if (code >= 200 && code < 300) {
    var json = safeJsonParse_(text, {});
    console.log('[Chat] Service account card message delivered. name=' + (json.name || ''));
    return json.name || '';
  }

  throw new Error('[Chat] Service account post failed with code ' + code + ': ' + text);
}

function getServiceAccountToken_(saKeyJson) {
  // Check cache first (token valid for 59 minutes)
  var cache = CacheService.getScriptCache();
  var cached = cache.get('sa_chat_token_v1');
  if (cached) {
    return cached;
  }

  var keyData = safeJsonParse_(saKeyJson, null);
  if (!keyData || !keyData.client_email || !keyData.private_key) {
    throw new Error('[Chat] SERVICE_ACCOUNT_KEY is invalid — missing client_email or private_key. Check Script Properties.');
  }

  var nowSec = Math.floor(new Date().getTime() / 1000);
  var header = { alg: 'RS256', typ: 'JWT' };
  var claimSet = {
    iss: keyData.client_email,
    scope: 'https://www.googleapis.com/auth/chat.bot',
    aud: 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3600
  };

  // base64url encode without padding (JWT requires no trailing '=')
  var headerB64 = Utilities.base64EncodeWebSafe(JSON.stringify(header)).replace(/=+$/, '');
  var claimB64 = Utilities.base64EncodeWebSafe(JSON.stringify(claimSet)).replace(/=+$/, '');
  var signingInput = headerB64 + '.' + claimB64;

  // Sign with the PEM private key (GAS expects the PEM string with headers)
  var signature = Utilities.computeRsaSha256Signature(
    Utilities.newBlob(signingInput).getBytes(),
    keyData.private_key
  );
  var signatureB64 = Utilities.base64EncodeWebSafe(signature).replace(/=+$/, '');
  var jwt = signingInput + '.' + signatureB64;

  // Exchange JWT for access token
  var tokenResp = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    muteHttpExceptions: true,
    payload: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')
      + '&assertion=' + encodeURIComponent(jwt)
  });

  var tokenCode = tokenResp.getResponseCode();
  var tokenText = tokenResp.getContentText() || '';

  if (tokenCode < 200 || tokenCode >= 300) {
    throw new Error('[Chat] Service account token exchange failed (HTTP ' + tokenCode + '): ' + tokenText);
  }

  var tokenData = safeJsonParse_(tokenText, {});
  var accessToken = tokenData.access_token || '';
  if (!accessToken) {
    throw new Error('[Chat] Service account token exchange returned no access_token: ' + tokenText);
  }

  // Cache for 59 minutes (token is valid for 60)
  cache.put('sa_chat_token_v1', accessToken, 3540);
  console.log('[Chat] Service account token acquired and cached (59 min). SA email=' + keyData.client_email);
  return accessToken;
}

// ── Text-Only Fallback ──────────────────────────────────────────────

function toTextOnlyMessage_(message) {
  return {
    text: (message && message.text) ? message.text : 'Escalation Sentinel alert.'
  };
}

function normalizeChatSpaceName_(raw) {
  var value = (raw || '').toString().trim();
  if (!value) {
    throw new Error('chat_space_name is empty.');
  }
  if (value.indexOf('spaces/') === 0) {
    return value;
  }
  return 'spaces/' + value;
}

function buildIncidentChatMessage_(event) {
  var severity = event.final_state === ES_CONFIG.FINAL_STATE.ESCALATION ? 'ESCALATION' : 'DISPUTE';
  var headline = '[' + severity + '] ' + (event.subject || 'No subject');
  var degradedText = event.degraded ? 'Yes' : 'No';

  return {
    text: headline,
    cardsV2: [
      {
        cardId: 'incident_' + event.incident_id,
        card: {
          header: {
            title: headline,
            subtitle: 'Mailbox: ' + event.mailbox_id,
            imageType: 'SQUARE'
          },
          sections: [
            {
              widgets: [
                {
                  decoratedText: {
                    topLabel: 'Sender',
                    text: event.sender_email || 'Unknown'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Signal',
                    text: 'Rule score: ' + Number(event.rule_score || 0).toFixed(3) + ' | API: ' + (event.api_label || 'none') + ' (' + Number(event.api_confidence || 0).toFixed(2) + ')'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Matched Rules',
                    text: event.matched_rules && event.matched_rules.length ? event.matched_rules.join(', ') : 'None'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Manager',
                    text: (event.manager_name || 'Unassigned') + ' (' + (event.manager_email || 'unassigned@local') + ')'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Recipient Confidence',
                    text: event.recipient_confidence || 'none'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Degraded',
                    text: degradedText
                  }
                },
                {
                  textParagraph: {
                    text: event.redacted_snippet || ''
                  }
                }
              ]
            },
            {
              widgets: [
                {
                  buttonList: {
                    buttons: [
                      buildActionButton_(ES_CONFIG.ACTION_IDS.ACKNOWLEDGE, 'Acknowledge', event),
                      buildActionButton_(ES_CONFIG.ACTION_IDS.MARK_FP, 'Mark FP', event),
                      buildActionButton_(ES_CONFIG.ACTION_IDS.UNDO, 'Undo', event)
                    ]
                  }
                }
              ]
            }
          ]
        }
      }
    ]
  };
}

function buildActionButton_(actionId, text, event) {
  return {
    text: text,
    onClick: {
      action: {
        function: actionId,
        parameters: [
          {key: 'incident_id', value: event.incident_id || ''},
          {key: 'mailbox_id', value: event.mailbox_id || ''},
          {key: 'thread_id', value: event.thread_id || ''},
          {key: 'message_name', value: event.chat_message_name || ''}
        ]
      }
    }
  };
}

function handleChatEvent_(chatEvent) {
  var eventType = (chatEvent && chatEvent.type) || '';
  if (eventType === 'ADDED_TO_SPACE') {
    return jsonResponse_({text: 'Escalation Sentinel connected.'});
  }

  if (eventType === 'CARD_CLICKED') {
    return handleChatAction_(chatEvent);
  }

  return jsonResponse_({text: 'Unsupported event type: ' + eventType});
}

function handleChatAction_(chatEvent) {
  var cfg = getRuntimeConfig_();
  var actorEmail = getChatActorEmail_(chatEvent);

  if (Object.keys(cfg.leadershipEmailsSet).length && !isLeadershipUser_(actorEmail, cfg)) {
    logActionAudit_({
      incident_id: '',
      mailbox_id: '',
      thread_id: '',
      action_id: inferActionId_(chatEvent),
      actor_email: actorEmail,
      previous_state: '',
      new_state: '',
      accepted: false,
      reason_code: 'unauthorized',
      message_name: maybeExtractMessageIdFromEvent_(chatEvent),
      undo_expiry: '',
      notes: 'User is not in leadership allowlist.'
    });
    return actionResponse_('Unauthorized: you are not allowed to perform this action.');
  }

  var actionId = inferActionId_(chatEvent);
  var params = extractActionParams_(chatEvent);
  var incidentId = params.incident_id || '';

  var stateRow = getThreadStateByIncidentId_(incidentId);
  if (!stateRow) {
    logActionAudit_({
      incident_id: incidentId,
      mailbox_id: '',
      thread_id: '',
      action_id: actionId,
      actor_email: actorEmail,
      previous_state: '',
      new_state: '',
      accepted: false,
      reason_code: 'incident_not_found',
      message_name: maybeExtractMessageIdFromEvent_(chatEvent),
      undo_expiry: '',
      notes: 'No thread state found for incident.'
    });
    return actionResponse_('Incident not found. It may have been archived.');
  }

  var result;
  if (actionId === ES_CONFIG.ACTION_IDS.ACKNOWLEDGE) {
    result = applyAcknowledgeAction_(stateRow, actorEmail, cfg, maybeExtractMessageIdFromEvent_(chatEvent));
  } else if (actionId === ES_CONFIG.ACTION_IDS.MARK_FP) {
    result = applyMarkFpAction_(stateRow, actorEmail, cfg, maybeExtractMessageIdFromEvent_(chatEvent));
  } else if (actionId === ES_CONFIG.ACTION_IDS.UNDO) {
    result = applyUndoAction_(stateRow, actorEmail, cfg, maybeExtractMessageIdFromEvent_(chatEvent));
  } else {
    result = {accepted: false, reason_code: 'unknown_action', message: 'Unknown action requested.'};
  }

  return actionResponse_(result.message);
}

function inferActionId_(chatEvent) {
  if (chatEvent.common && chatEvent.common.invokedFunction) {
    return chatEvent.common.invokedFunction;
  }

  if (chatEvent.commonEventObject && chatEvent.commonEventObject.invokedFunction) {
    return chatEvent.commonEventObject.invokedFunction;
  }

  if (chatEvent.action && chatEvent.action.actionMethodName) {
    return chatEvent.action.actionMethodName;
  }

  return '';
}

function extractActionParams_(chatEvent) {
  var out = {};
  var params = [];

  if (chatEvent.common && chatEvent.common.parameters) {
    params = chatEvent.common.parameters;
  } else if (chatEvent.commonEventObject && chatEvent.commonEventObject.parameters) {
    params = chatEvent.commonEventObject.parameters;
  } else if (chatEvent.action && chatEvent.action.parameters) {
    params = chatEvent.action.parameters;
  }

  for (var i = 0; i < params.length; i += 1) {
    var key = params[i].key || params[i].name || '';
    if (key) {
      out[key] = params[i].value;
    }
  }

  return out;
}

function applyAcknowledgeAction_(stateRow, actorEmail, cfg, messageName) {
  var previousStatus = stateRow.incident_status || ES_CONFIG.INCIDENT_STATUS.OPEN;
  var newStatus = ES_CONFIG.INCIDENT_STATUS.ACK_OPEN;
  var undoExpiry = computeUndoExpiry_(cfg.undo_ttl_min);

  upsertThreadState_({
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    subject: stateRow.subject,
    last_sender: stateRow.last_sender,
    last_state: stateRow.last_state,
    incident_status: newStatus,
    last_alerted_at: stateRow.last_alerted_at,
    last_event_id: stateRow.last_event_id,
    last_dedup_key: stateRow.last_dedup_key,
    suppressed_fp: false,
    undo_expires_at: undoExpiry,
    chat_message_name: stateRow.chat_message_name,
    last_action: ES_CONFIG.ACTION_IDS.ACKNOWLEDGE,
    last_action_by: actorEmail,
    last_action_at: nowIso_(),
    incident_id: stateRow.incident_id,
    manager_email: stateRow.manager_email || 'unassigned@local',
    manager_name: stateRow.manager_name || 'Unassigned',
    recipient_confidence: stateRow.recipient_confidence || 'none'
  });

  logActionAudit_({
    incident_id: stateRow.incident_id,
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    action_id: ES_CONFIG.ACTION_IDS.ACKNOWLEDGE,
    actor_email: actorEmail,
    previous_state: previousStatus,
    new_state: newStatus,
    accepted: true,
    reason_code: 'ok',
    message_name: messageName,
    undo_expiry: undoExpiry,
    notes: 'Concern acknowledged as valid and kept open.'
  });

  return {
    accepted: true,
    reason_code: 'ok',
    message: 'Acknowledged. Incident remains open for visibility. Undo available for ' + cfg.undo_ttl_min + ' minutes.'
  };
}

function applyMarkFpAction_(stateRow, actorEmail, cfg, messageName) {
  var previousStatus = stateRow.incident_status || ES_CONFIG.INCIDENT_STATUS.OPEN;
  var newStatus = ES_CONFIG.INCIDENT_STATUS.FP_MARKED;
  var undoExpiry = computeUndoExpiry_(cfg.undo_ttl_min);

  upsertThreadState_({
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    subject: stateRow.subject,
    last_sender: stateRow.last_sender,
    last_state: stateRow.last_state,
    incident_status: newStatus,
    last_alerted_at: stateRow.last_alerted_at,
    last_event_id: stateRow.last_event_id,
    last_dedup_key: stateRow.last_dedup_key,
    suppressed_fp: true,
    undo_expires_at: undoExpiry,
    chat_message_name: stateRow.chat_message_name,
    last_action: ES_CONFIG.ACTION_IDS.MARK_FP,
    last_action_by: actorEmail,
    last_action_at: nowIso_(),
    incident_id: stateRow.incident_id,
    manager_email: stateRow.manager_email || 'unassigned@local',
    manager_name: stateRow.manager_name || 'Unassigned',
    recipient_confidence: stateRow.recipient_confidence || 'none'
  });

  logActionAudit_({
    incident_id: stateRow.incident_id,
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    action_id: ES_CONFIG.ACTION_IDS.MARK_FP,
    actor_email: actorEmail,
    previous_state: previousStatus,
    new_state: newStatus,
    accepted: true,
    reason_code: 'ok',
    message_name: messageName,
    undo_expiry: undoExpiry,
    notes: 'Marked as false positive and suppression enabled for same thread+state.'
  });

  return {
    accepted: true,
    reason_code: 'ok',
    message: 'Marked as false positive. Same thread/state alerts are now suppressed. Undo available for ' + cfg.undo_ttl_min + ' minutes.'
  };
}

function applyUndoAction_(stateRow, actorEmail, cfg, messageName) {
  var latest = getLatestActionAuditForIncident_(stateRow.incident_id);
  var currentStatus = stateRow.incident_status || ES_CONFIG.INCIDENT_STATUS.OPEN;

  if (!latest || !latest.accepted || latest.action_id === ES_CONFIG.ACTION_IDS.UNDO) {
    logActionAudit_({
      incident_id: stateRow.incident_id,
      mailbox_id: stateRow.mailbox_id,
      thread_id: stateRow.thread_id,
      action_id: ES_CONFIG.ACTION_IDS.UNDO,
      actor_email: actorEmail,
      previous_state: currentStatus,
      new_state: currentStatus,
      accepted: false,
      reason_code: 'nothing_to_undo',
      message_name: messageName,
      undo_expiry: '',
      notes: 'No previous action available for undo.'
    });
    return {accepted: false, reason_code: 'nothing_to_undo', message: 'No recent action is available to undo.'};
  }

  if (!latest.undo_expiry || new Date(latest.undo_expiry).getTime() < new Date().getTime()) {
    logActionAudit_({
      incident_id: stateRow.incident_id,
      mailbox_id: stateRow.mailbox_id,
      thread_id: stateRow.thread_id,
      action_id: ES_CONFIG.ACTION_IDS.UNDO,
      actor_email: actorEmail,
      previous_state: currentStatus,
      new_state: currentStatus,
      accepted: false,
      reason_code: 'undo_expired',
      message_name: messageName,
      undo_expiry: latest.undo_expiry || '',
      notes: 'Undo window expired.'
    });
    return {accepted: false, reason_code: 'undo_expired', message: 'Undo window expired.'};
  }

  var restoredStatus = latest.previous_state || ES_CONFIG.INCIDENT_STATUS.OPEN;
  var restoreSuppression = restoredStatus === ES_CONFIG.INCIDENT_STATUS.FP_MARKED;

  upsertThreadState_({
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    subject: stateRow.subject,
    last_sender: stateRow.last_sender,
    last_state: stateRow.last_state,
    incident_status: restoredStatus,
    last_alerted_at: stateRow.last_alerted_at,
    last_event_id: stateRow.last_event_id,
    last_dedup_key: stateRow.last_dedup_key,
    suppressed_fp: restoreSuppression,
    undo_expires_at: '',
    chat_message_name: stateRow.chat_message_name,
    last_action: ES_CONFIG.ACTION_IDS.UNDO,
    last_action_by: actorEmail,
    last_action_at: nowIso_(),
    incident_id: stateRow.incident_id,
    manager_email: stateRow.manager_email || 'unassigned@local',
    manager_name: stateRow.manager_name || 'Unassigned',
    recipient_confidence: stateRow.recipient_confidence || 'none'
  });

  logActionAudit_({
    incident_id: stateRow.incident_id,
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    action_id: ES_CONFIG.ACTION_IDS.UNDO,
    actor_email: actorEmail,
    previous_state: currentStatus,
    new_state: restoredStatus,
    accepted: true,
    reason_code: 'ok',
    message_name: messageName,
    undo_expiry: '',
    notes: 'Reverted previous action: ' + latest.action_id
  });

  return {
    accepted: true,
    reason_code: 'ok',
    message: 'Undo applied. Incident state restored to ' + restoredStatus + '.'
  };
}

function computeUndoExpiry_(minutes) {
  var dt = new Date();
  dt.setMinutes(dt.getMinutes() + Number(minutes || 10));
  return dt.toISOString();
}

function getChatActorEmail_(chatEvent) {
  var email = '';
  if (chatEvent && chatEvent.user && chatEvent.user.email) {
    email = chatEvent.user.email;
  } else if (chatEvent && chatEvent.userEmail) {
    email = chatEvent.userEmail;
  }
  return normalizeEmail_(email || '');
}

function normalizeAppsScriptChatEvent_(chatEvent, forcedType, forcedActionId) {
  var evt = cloneObject_(chatEvent || {});

  if (forcedType && !evt.type) {
    evt.type = forcedType;
  }

  evt.common = evt.common || {};

  if (!evt.common.invokedFunction && evt.commonEventObject && evt.commonEventObject.invokedFunction) {
    evt.common.invokedFunction = evt.commonEventObject.invokedFunction;
  }

  if (forcedActionId) {
    evt.common.invokedFunction = forcedActionId;
  }

  if ((!evt.common.parameters || !evt.common.parameters.length) && evt.commonEventObject && evt.commonEventObject.parameters) {
    evt.common.parameters = evt.commonEventObject.parameters;
  }

  return evt;
}

function onAddedToSpace(e) {
  return handleChatEvent_(normalizeAppsScriptChatEvent_(e, 'ADDED_TO_SPACE'));
}

function onMessage(e) {
  return handleChatEvent_(normalizeAppsScriptChatEvent_(e, 'MESSAGE'));
}

function onRemovedFromSpace(e) {
  return jsonResponse_({text: 'Escalation Sentinel disconnected.'});
}

function onAppCommand(e) {
  return handleChatEvent_(normalizeAppsScriptChatEvent_(e, 'MESSAGE'));
}

function onCardClick(e) {
  return handleChatEvent_(normalizeAppsScriptChatEvent_(e, 'CARD_CLICKED'));
}

function ack(e) {
  return handleChatAction_(normalizeAppsScriptChatEvent_(e, 'CARD_CLICKED', ES_CONFIG.ACTION_IDS.ACKNOWLEDGE));
}

function mark_fp(e) {
  return handleChatAction_(normalizeAppsScriptChatEvent_(e, 'CARD_CLICKED', ES_CONFIG.ACTION_IDS.MARK_FP));
}

function undo(e) {
  return handleChatAction_(normalizeAppsScriptChatEvent_(e, 'CARD_CLICKED', ES_CONFIG.ACTION_IDS.UNDO));
}
