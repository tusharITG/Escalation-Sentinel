function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};

  if (params.api === 'dashboardData') {
    return serveDashboardData_();
  }

  if (params.api === 'health') {
    return jsonResponse_({ok: true, service: 'Escalation Sentinel', version: ES_CONFIG.VERSION, at: nowIso_()});
  }

  return serveDashboardHtml_();
}

function serveDashboardHtml_() {
  var cfg = getRuntimeConfig_();
  var userEmail = normalizeEmail_(Session.getActiveUser().getEmail());

  if (Object.keys(cfg.leadershipEmailsSet).length && !isLeadershipUser_(userEmail, cfg)) {
    return HtmlService.createHtmlOutput('<h3>Access denied</h3><p>Your account is not authorized for this dashboard.</p>');
  }

  var tpl = HtmlService.createTemplateFromFile('DashboardView');
  tpl.dashboardConfig = {
    version: ES_CONFIG.VERSION,
    darkMode: !!cfg.enable_dashboard_dark_mode,
    tvMode: !!cfg.enable_tv_mode,
    pollMinutes: cfg.poll_interval_min
  };

  return tpl.evaluate().setTitle('Escalation Sentinel Dashboard');
}

function serveDashboardData_() {
  var cfg = getRuntimeConfig_();
  var userEmail = normalizeEmail_(Session.getActiveUser().getEmail());
  if (Object.keys(cfg.leadershipEmailsSet).length && !isLeadershipUser_(userEmail, cfg)) {
    return jsonResponse_({ok: false, error: 'access_denied'});
  }

  return jsonResponse_(getDashboardData_());
}

function getDashboardDataForClient() {
  return getDashboardData_();
}

function getDashboardData_() {
  var cfg = getRuntimeConfig_();
  var ss = getSpreadsheet_();
  var events = loadSheetObjects_(ss, ES_CONFIG.SHEETS.EVENTS_LOG);
  var threadState = loadSheetObjects_(ss, ES_CONFIG.SHEETS.THREAD_STATE);
  var actionAudit = loadSheetObjects_(ss, ES_CONFIG.SHEETS.ACTION_AUDIT);

  var now = new Date();
  var todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  var sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  var fpIncidents = {};
  threadState.forEach(function(r) {
    if ((r.incident_status || '') === ES_CONFIG.INCIDENT_STATUS.FP_MARKED) {
      fpIncidents[r.incident_id] = true;
    }
  });

  var escalationsToday = 0;
  var disputesToday = 0;
  var ignored24h = 0;
  var degraded24h = 0;
  var lowConfidence24h = 0;
  var detectToAlertSeries = [];
  var timeline = [];
  var trendBuckets = {};

  var weekKeys = getRecentWeekKeys_(cfg.week_range_count);
  var weekSet = {};
  var weekCounts = {};
  for (var i = 0; i < weekKeys.length; i += 1) {
    weekSet[weekKeys[i]] = true;
    weekCounts[weekKeys[i]] = 0;
  }

  var managerCounts = {};
  var countedIncidentRisk = {};

  var sortedEvents = events.slice().sort(function(a, b) {
    return new Date(a.timestamp || 0) - new Date(b.timestamp || 0);
  });

  sortedEvents.forEach(function(r) {
    var ts = new Date(r.timestamp || r.updated_at || nowIso_());
    if (isNaN(ts.getTime())) {
      return;
    }

    var finalState = (r.final_state || '').toLowerCase();
    var reason = (r.reason_code || '').toLowerCase();
    var isIgnored = toBool_(r.ignored);
    var incidentId = r.incident_id || (r.mailbox_id + '|' + r.thread_id + '|' + r.final_state);
    var isRiskState = finalState === ES_CONFIG.FINAL_STATE.DISPUTE || finalState === ES_CONFIG.FINAL_STATE.ESCALATION;

    if (ts >= oneDayAgo && isIgnored) {
      ignored24h += 1;
    }
    if (ts >= oneDayAgo && toBool_(r.degraded)) {
      degraded24h += 1;
    }
    if (ts >= oneDayAgo && (r.recipient_confidence || '') === 'low' && reason === ES_CONFIG.EVENT_REASON.ALERTED) {
      lowConfidence24h += 1;
    }

    if (reason === ES_CONFIG.EVENT_REASON.ALERTED && ts >= todayStart && !isIgnored && !fpIncidents[incidentId]) {
      if (finalState === ES_CONFIG.FINAL_STATE.ESCALATION) {
        escalationsToday += 1;
      }
      if (finalState === ES_CONFIG.FINAL_STATE.DISPUTE) {
        disputesToday += 1;
      }
    }

    var latency = Number(r.detect_to_alert_ms || 0);
    if (reason === ES_CONFIG.EVENT_REASON.ALERTED && latency > 0) {
      detectToAlertSeries.push(latency);
    }

    if (ts >= sevenDaysAgo && reason === ES_CONFIG.EVENT_REASON.ALERTED && !isIgnored) {
      var dayKey = Utilities.formatDate(ts, Session.getScriptTimeZone(), 'yyyy-MM-dd');
      if (!trendBuckets[dayKey]) {
        trendBuckets[dayKey] = {date: dayKey, disputes: 0, escalations: 0};
      }
      if (finalState === ES_CONFIG.FINAL_STATE.DISPUTE) {
        trendBuckets[dayKey].disputes += 1;
      } else if (finalState === ES_CONFIG.FINAL_STATE.ESCALATION) {
        trendBuckets[dayKey].escalations += 1;
      }
    }

    if (reason && ts >= sevenDaysAgo) {
      timeline.push({
        timestamp: ts.toISOString(),
        state: finalState,
        reason: reason,
        subject: r.subject || '',
        sender: r.sender_email || '',
        manager_name: r.manager_name || 'Unassigned',
        recipient_confidence: r.recipient_confidence || 'none',
        degraded: toBool_(r.degraded),
        ignored: isIgnored
      });
    }

    if (reason === ES_CONFIG.EVENT_REASON.ALERTED && isRiskState && !isIgnored && !fpIncidents[incidentId] && !countedIncidentRisk[incidentId]) {
      countedIncidentRisk[incidentId] = true;
      var managerName = r.manager_name || 'Unassigned';
      var managerEmail = r.manager_email || 'unassigned@local';
      var managerKey = managerEmail + '|' + managerName;

      if (!managerCounts[managerKey]) {
        managerCounts[managerKey] = {
          manager_email: managerEmail,
          manager_name: managerName,
          count: 0
        };
      }
      managerCounts[managerKey].count += 1;

      var weekKey = r.week_key || getIsoWeekKey_(ts);
      if (weekSet[weekKey]) {
        weekCounts[weekKey] += 1;
      }
    }
  });

  timeline.sort(function(a, b) { return new Date(b.timestamp) - new Date(a.timestamp); });
  timeline = timeline.slice(0, 40);

  var revenueRiskOpen = threadState.filter(function(r) {
    var s = (r.last_state || '').toLowerCase();
    var incidentStatus = r.incident_status || '';
    return (s === ES_CONFIG.FINAL_STATE.DISPUTE || s === ES_CONFIG.FINAL_STATE.ESCALATION) && incidentStatus !== ES_CONFIG.INCIDENT_STATUS.FP_MARKED;
  }).length;

  var activeIncidents = threadState
    .filter(function(r) {
      var s = (r.last_state || '').toLowerCase();
      return (s === ES_CONFIG.FINAL_STATE.DISPUTE || s === ES_CONFIG.FINAL_STATE.ESCALATION) && r.incident_status !== ES_CONFIG.INCIDENT_STATUS.FP_MARKED;
    })
    .map(function(r) {
      return {
        incident_id: r.incident_id,
        mailbox_id: r.mailbox_id,
        thread_id: r.thread_id,
        subject: r.subject,
        sender: r.last_sender,
        sender_domain: r.sender_domain || '',
        manager_name: r.manager_name || 'Unassigned',
        manager_email: r.manager_email || 'unassigned@local',
        recipient_confidence: r.recipient_confidence || 'none',
        state: r.last_state,
        status: r.incident_status,
        alerted_at: r.last_alerted_at,
        action: r.last_action,
        action_by: r.last_action_by,
        matched_rules: r.matched_rules || '',
        redacted_snippet: findEventField_(r.incident_id, events, 'redacted_snippet'),
        rule_score: findEventField_(r.incident_id, events, 'rule_score'),
        api_label: findEventField_(r.incident_id, events, 'api_label'),
        api_confidence: findEventField_(r.incident_id, events, 'api_confidence'),
        email_escalated_at: r.email_escalated_at || ''
      };
    })
    .sort(function(a, b) { return new Date(b.alerted_at || 0) - new Date(a.alerted_at || 0); })
    .slice(0, 100);

  var fpCount7d = actionAudit.filter(function(a) {
    var ts = new Date(a.timestamp || nowIso_());
    return a.action_id === ES_CONFIG.ACTION_IDS.MARK_FP && toBool_(a.accepted) && ts >= sevenDaysAgo;
  }).length;

  var trend = Object.keys(trendBuckets).sort().map(function(k) { return trendBuckets[k]; });
  var riskPerManager = Object.keys(managerCounts).map(function(key) { return managerCounts[key]; })
    .sort(function(a, b) { return b.count - a.count; });
  var riskPerWeek = weekKeys.map(function(k) { return {week_key: k, count: weekCounts[k] || 0}; });

  var topManager = riskPerManager.length ? riskPerManager[0] : {manager_name: 'Unassigned', manager_email: 'unassigned@local', count: 0};
  var unassigned = riskPerManager.filter(function(row) { return row.manager_email === 'unassigned@local'; })[0] || {count: 0};

  // Incident groups by client domain
  var incidentGroupsRaw = [];
  try {
    incidentGroupsRaw = loadSheetObjects_(ss, ES_CONFIG.SHEETS.INCIDENT_GROUPS);
  } catch (igErr) { /* sheet may not exist yet */ }
  var incidentGroups = incidentGroupsRaw
    .filter(function(g) { return Number(g.incident_count || 0) > 0; })
    .sort(function(a, b) { return Number(b.incident_count || 0) - Number(a.incident_count || 0); })
    .slice(0, 50);

  // Unique manager names for filter dropdown
  var uniqueManagers = [];
  var managerSeen = {};
  riskPerManager.forEach(function(m) {
    if (m.manager_name && !managerSeen[m.manager_name]) {
      uniqueManagers.push(m.manager_name);
      managerSeen[m.manager_name] = true;
    }
  });

  // Spoke health from heartbeats
  var spokeHealth = [];
  try {
    var heartbeatsRaw = loadSheetObjects_(ss, ES_CONFIG.SHEETS.HEARTBEATS);
    var staleThresholdMs = cfg.poll_interval_min * 60 * 1000 * cfg.heartbeat_stale_multiplier;
    var nowMs = new Date().getTime();
    heartbeatsRaw.forEach(function(hb) {
      var lastBeat = new Date(hb.last_heartbeat_at || 0);
      var ageMs = isNaN(lastBeat.getTime()) ? Infinity : nowMs - lastBeat.getTime();
      var health = ageMs > staleThresholdMs ? 'stale' : 'healthy';
      if (hb.last_run_status && hb.last_run_status !== 'ok' && health !== 'stale') health = 'warning';
      spokeHealth.push({
        mailbox_id: hb.mailbox_id || '',
        health: health,
        last_heartbeat_at: hb.last_heartbeat_at || '',
        last_run_status: hb.last_run_status || '',
        events_delivered: Number(hb.events_delivered || 0),
        age_min: Math.round(ageMs / 60000)
      });
    });
  } catch (hbErr) { /* non-fatal */ }

  return {
    ok: true,
    generated_at: nowIso_(),
    kpis: {
      escalations_today: escalationsToday,
      disputes_today: disputesToday,
      revenue_risk_open: revenueRiskOpen,
      median_detect_to_chat_ms: median_(detectToAlertSeries),
      ignored_24h: ignored24h,
      degraded_24h: degraded24h,
      low_confidence_24h: lowConfidence24h,
      fp_7d: fpCount7d,
      top_manager_name_8w: topManager.manager_name,
      top_manager_risk_8w: topManager.count,
      unassigned_risk_8w: unassigned.count || 0
    },
    trend: trend,
    timeline: timeline,
    active_incidents: activeIncidents,
    risk_per_manager: riskPerManager,
    risk_per_week: riskPerWeek,
    incident_groups: incidentGroups,
    unique_managers: uniqueManagers,
    spoke_health: spokeHealth,
    config: {
      version: ES_CONFIG.VERSION,
      tv_mode: !!cfg.enable_tv_mode,
      week_range_count: cfg.week_range_count
    }
  };
}

function findEventField_(incidentId, events, field) {
  if (!incidentId) return '';
  for (var i = events.length - 1; i >= 0; i--) {
    if (events[i].incident_id === incidentId && events[i][field]) {
      return events[i][field];
    }
  }
  return '';
}

function loadSheetObjects_(ss, sheetName) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) {
    return [];
  }

  var values = sheet.getDataRange().getValues();
  var headers = values[0];
  var rows = [];

  for (var i = 1; i < values.length; i += 1) {
    var row = {};
    for (var j = 0; j < headers.length; j += 1) {
      row[headers[j]] = values[i][j];
    }
    rows.push(row);
  }

  return rows;
}

function toBool_(value) {
  return String(value).toLowerCase() === 'true';
}

function median_(values) {
  if (!values || !values.length) {
    return 0;
  }

  var arr = values.slice().sort(function(a, b) { return a - b; });
  var mid = Math.floor(arr.length / 2);
  if (arr.length % 2 === 0) {
    return Math.round((arr[mid - 1] + arr[mid]) / 2);
  }
  return Math.round(arr[mid]);
}
