function doPost(e) {
  var rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
  var payload = safeJsonParse_(rawBody, {});

  try {
    if (!isChatEventPayload_(payload) && !verifyHubRequestSignature_(e, rawBody)) {
      return jsonResponse_({ok: false, error: 'invalid_signature'});
    }

    if (isChatEventPayload_(payload)) {
      return handleChatEvent_(payload);
    }

    if (payload.event_type === 'spoke_email_event') {
      var result = processSpokeEvent_(payload);
      return jsonResponse_({ok: true, status: result.status, event_id: result.event.event_id, reason: result.reason || ''});
    }

    return jsonResponse_({ok: false, error: 'Unsupported payload type.'});
  } catch (err) {
    logError_('doPost', err, {payload: payload});
    return jsonResponse_({ok: false, error: err.message || String(err)});
  }
}

function isChatEventPayload_(payload) {
  if (!payload) {
    return false;
  }

  if (payload.type && (payload.type === 'CARD_CLICKED' || payload.type === 'ADDED_TO_SPACE' || payload.type === 'MESSAGE')) {
    return true;
  }

  return !!(payload.user && payload.space && payload.message);
}

function verifyHubRequestSignature_(e, rawBody) {
  var sharedSecret = getHubSharedSecret_();
  if (!sharedSecret) {
    return true;
  }

  var provided = '';
  if (e && e.parameter && e.parameter.sig) {
    provided = e.parameter.sig.toString().trim();
  }
  if (!provided) {
    return false;
  }

  var expected = hashText_((rawBody || '{}') + sharedSecret);
  return provided === expected;
}

function getHubSharedSecret_() {
  return PropertiesService.getScriptProperties().getProperty('HUB_SHARED_SECRET') || '';
}
