function runAllFeatureTests() {
  var suites = [
    {name: 'Config+Utils', fn: testFeature_ConfigAndUtils},
    {name: 'Rules Engine', fn: testFeature_RulesEngine},
    {name: 'API Helpers', fn: testFeature_ApiHelpers},
    {name: 'Incident Engine', fn: testFeature_IncidentEngine},
    {name: 'Spoke Pipeline', fn: testFeature_SpokePipeline},
    {name: 'Chat Actions', fn: testFeature_ChatActions},
    {name: 'Dashboard', fn: testFeature_Dashboard},
    {name: 'Hub Endpoint', fn: testFeature_HubEndpoint},
    {name: 'Admin+Validation', fn: testFeature_AdminValidation},
    {name: 'Ignore-Mail Parsing', fn: testFeature_IgnoreMailParsing}
  ];

  var report = {
    ok: true,
    started_at: nowIso_(),
    finished_at: '',
    totals: {
      suites: suites.length,
      passed_suites: 0,
      failed_suites: 0,
      tests: 0,
      passed_tests: 0,
      failed_tests: 0
    },
    suites: []
  };

  for (var i = 0; i < suites.length; i += 1) {
    var suiteOut;
    try {
      suiteOut = suites[i].fn();
    } catch (err) {
      suiteOut = {
        suite: suites[i].name,
        ok: false,
        totals: {tests: 1, passed: 0, failed: 1},
        tests: [{name: 'suite_bootstrap', ok: false, error: err.message || String(err)}]
      };
    }

    report.suites.push(suiteOut);
    report.totals.tests += suiteOut.totals.tests;
    report.totals.passed_tests += suiteOut.totals.passed;
    report.totals.failed_tests += suiteOut.totals.failed;

    if (suiteOut.ok) {
      report.totals.passed_suites += 1;
    } else {
      report.totals.failed_suites += 1;
      report.ok = false;
    }
  }

  report.finished_at = nowIso_();
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function testFeature_ConfigAndUtils() {
  return runSuite_('Config+Utils', [
    {
      name: 'normalize and parse helpers',
      fn: function() {
        assertEq_(normalizeKey_('  API Key Header '), 'api_key_header', 'normalizeKey_');
        var set = csvToSet_('A@EXAMPLE.COM,  b@example.com,');
        assertTrue_(!!set['a@example.com'], 'csvToSet_ lowercases values');
        assertTrue_(!!set['b@example.com'], 'csvToSet_ includes second value');
        assertEq_(joinCsvValues_('a,b', 'c'), 'a,b,c', 'joinCsvValues_');
        assertEq_(numberOrDefault_('x', 7), 7, 'numberOrDefault_ fallback');
      }
    },
    {
      name: 'coerce config values',
      fn: function() {
        assertEq_(coerceConfigValue_('max_threads_per_run', '25'), 25, 'numeric config coercion');
        assertEq_(coerceConfigValue_('dry_run', 'true'), true, 'boolean true coercion');
        assertEq_(coerceConfigValue_('dry_run', 'false'), false, 'boolean false coercion');
      }
    },
    {
      name: 'email parsing and dedup',
      fn: function() {
        assertEq_(extractEmail_('Client User <CLIENT@ExampleBrand.com>'), 'client@examplebrand.com', 'extractEmail_ bracket format');
        var emails = extractEmailsFromHeader_('A <a@example.com>, b@example.com; A <a@example.com>');
        assertDeepEq_(emails, ['a@example.com', 'b@example.com'], 'extractEmailsFromHeader_ unique output');
      }
    },
    {
      name: 'domain and ignore matching',
      fn: function() {
        assertTrue_(isDomainMatch_('x.client.com', 'client.com'), 'subdomain should match');
        assertFalse_(isDomainMatch_('client.co', 'client.com'), 'different domain should not match');

        var cfg = {
          ignoreEmailsSet: {'noreply@example.com': true},
          ignoreDomainsSet: {'client.com': true}
        };
        var byEmail = isIgnoredSender_('noreply@example.com', cfg);
        var byDomain = isIgnoredSender_('person@sub.client.com', cfg);
        assertTrue_(byEmail.ignored && byEmail.type === 'email', 'email ignore match');
        assertTrue_(byDomain.ignored && byDomain.type === 'domain', 'domain ignore match');
      }
    },
    {
      name: 'redaction and body normalization',
      fn: function() {
        var redacted = redactText_('Contact me at boss@example.com order 123456789 now', 80);
        assertTrue_(redacted.indexOf('[email]') >= 0, 'email should be redacted');
        assertTrue_(redacted.indexOf('[number]') >= 0, 'number should be redacted');

        var normalized = normalizeBodyText_('Hello\n> prior quote\nOn Tue wrote:\nold content');
        assertEq_(normalized, 'Hello', 'normalizeBodyText_ removes quoted content');
      }
    },
    {
      name: 'state and week helpers',
      fn: function() {
        var cfg = {
          rule_dispute_threshold: 0.5,
          rule_escalation_threshold: 0.8,
          api_dispute_threshold: 0.7,
          api_escalation_threshold: 0.9
        };
        assertEq_(stateForRuleScore_(0.85, cfg), ES_CONFIG.FINAL_STATE.ESCALATION, 'rule threshold escalation');
        assertEq_(stateForApiResponse_({success: true, label: 'dispute', confidence: 0.8}, cfg), ES_CONFIG.FINAL_STATE.DISPUTE, 'api threshold dispute');
        assertEq_(maxState_(ES_CONFIG.FINAL_STATE.DISPUTE, ES_CONFIG.FINAL_STATE.ESCALATION), ES_CONFIG.FINAL_STATE.ESCALATION, 'maxState_ ranking');

        var weekKey = getIsoWeekKey_(new Date('2026-01-06T10:00:00Z'));
        assertTrue_(/^\d{4}-W\d{2}$/.test(weekKey), 'iso week key format');
        var keys = getRecentWeekKeys_(4);
        assertEq_(keys.length, 4, 'recent week key count');
      }
    },
    {
      name: 'misc utility helpers',
      fn: function() {
        assertEq_(buildDedupKey_('m1', 't1', 'escalation'), 'm1|t1|escalation', 'dedup key format');
        assertEq_(toCsvCell_(['a', 'b']), 'a, b', 'toCsvCell_ join');
        assertEq_(nonEmpty_('', 'fallback'), 'fallback', 'nonEmpty_ fallback behavior');
        assertEq_(toJson_({a: 1}), '{"a":1}', 'toJson_');
      }
    }
  ]);
}

function testFeature_RulesEngine() {
  return runSuite_('Rules Engine', [
    {
      name: 'default rules are present',
      fn: function() {
        var rows = getDefaultRuleRows_();
        assertTrue_(rows.length > 20, 'default rule rows should be populated');
      }
    },
    {
      name: 'hardlist match triggers immediate marker',
      fn: function() {
        var rules = [
          {rule_id: 'hard_lawyer', pattern: 'lawyer', weight: 1, type: 'phrase', severity: 'hard'}
        ];
        var out = evaluateRules_('Need a lawyer now', 'details', rules);
        assertEq_(out.hardlist_match, 'hard_lawyer', 'hardlist id should be captured');
        assertEq_(out.score, 1, 'score should be capped at 1');
      }
    },
    {
      name: 'dampeners floor score at zero',
      fn: function() {
        var rules = [
          {rule_id: 'dampen', pattern: 'resolved', weight: -0.4, type: 'phrase', severity: 'dampen'}
        ];
        var out = evaluateRules_('resolved', '', rules);
        assertEq_(out.score, 0, 'score should floor at 0');
      }
    },
    {
      name: 'regex rule matching handles invalid regex safely',
      fn: function() {
        var good = matchesRule_('fix in the next 4 hour', {type: 'regex', pattern: 'fix in the next [0-9]+ hour'});
        var bad = matchesRule_('anything', {type: 'regex', pattern: '[unclosed'});
        assertTrue_(good, 'valid regex should match');
        assertFalse_(bad, 'invalid regex should not throw and should return false');
      }
    },
    {
      name: 'score over 1.0 logs warning and caps',
      fn: function() {
        var warned = false;
        var origWarn = console.warn;
        console.warn = function() { warned = true; };
        try {
          var rules = [
            {rule_id: 'r1', pattern: 'urgent', weight: 0.7, type: 'phrase', severity: 'soft'},
            {rule_id: 'r2', pattern: 'critical', weight: 0.6, type: 'phrase', severity: 'soft'}
          ];
          var out = evaluateRules_('urgent critical issue', '', rules);
          assertEq_(out.score, 1, 'score should be capped at 1');
          assertTrue_(warned, 'should warn when raw score exceeds 1.0');
        } finally {
          console.warn = origWarn;
        }
      }
    }
  ]);
}

function testFeature_ApiHelpers() {
  return runSuite_('API Helpers', [
    {
      name: 'endpoint resolution and gemini detection',
      fn: function() {
        var cfgA = {api_endpoint: 'https://example.com/{model}', api_model: 'gpt-lite'};
        assertEq_(resolveClassifierEndpoint_(cfgA), 'https://example.com/gpt-lite', 'model template replacement');

        var cfgB = {api_endpoint: '', api_model: 'gemini-2.0-flash'};
        var endpoint = resolveClassifierEndpoint_(cfgB);
        assertTrue_(endpoint.indexOf('generativelanguage.googleapis.com') >= 0, 'gemini endpoint fallback');
        assertTrue_(looksLikeGeminiModel_('Gemini-2.0-Flash'), 'gemini model check');
        assertTrue_(isGeminiEndpoint_(endpoint), 'gemini endpoint check');
      }
    },
    {
      name: 'api key query parameter appending',
      fn: function() {
        var endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
        var withKey = appendGeminiApiKey_(endpoint, 'abc 123');
        assertTrue_(withKey.indexOf('key=abc%20123') >= 0, 'gemini key query parameter added');
        var unchanged = appendGeminiApiKey_('https://example.com/api', 'k');
        assertEq_(unchanged, 'https://example.com/api', 'non-gemini endpoint stays unchanged');
      }
    },
    {
      name: 'classifier payload normalization',
      fn: function() {
        var normalized = normalizeClassifierPayload_({label: 'ESCALATION', confidence: '0.94'});
        assertEq_(normalized.label, ES_CONFIG.FINAL_STATE.ESCALATION, 'label normalization');
        assertApprox_(normalized.confidence, 0.94, 0.0001, 'confidence normalization');

        var gemini = normalizeClassifierPayload_({
          candidates: [{content: {parts: [{text: '```json\n{"label":"dispute","confidence":0.81}\n```'}]}}
        ]});
        assertEq_(gemini.label, ES_CONFIG.FINAL_STATE.DISPUTE, 'gemini wrapped json label parse');
        assertApprox_(gemini.confidence, 0.81, 0.0001, 'gemini wrapped json confidence parse');
      }
    },
    {
      name: 'retryable and reset-window inference',
      fn: function() {
        assertTrue_(isRetryableApiError_(500, {}, ''), '5xx should be retryable');
        assertFalse_(isRetryableApiError_(429, {}, 'RESOURCE_EXHAUSTED requestsPerDay limit: 0'), 'daily quota should not be retryable');
        assertTrue_(isRetryableApiError_(429, {}, 'please retry in 32 seconds'), 'transient 429 should be retryable');

        assertEq_(extractRetryDelayMsFromErrorText_('retry in 90 seconds'), 90000, 'retry-in seconds parser');
        assertEq_(extractRetryDelayMsFromErrorText_('Retry-After: 120'), 120000, 'retry-after parser');

        var rateLimited = estimateApiResetAt_({
          success: false,
          status: 'http_429',
          raw_text: 'Please retry in 45 seconds',
          raw: {}
        });
        assertTrue_(!!rateLimited, 'rate-limited reset timestamp should be inferred');

        var daily = estimateApiResetAt_({
          success: false,
          status: 'http_429',
          raw_text: 'quota exceeded requestsPerDay limit: 0',
          raw: {}
        });
        assertTrue_(!!daily, 'daily limit reset timestamp should be inferred');
      }
    },
    {
      name: 'callClassifierWithRetry wrapper behavior',
      fn: function() {
        var successOut = withPatchedGlobals_({
          resolveClassifierEndpoint_: function() { return 'https://example.com'; },
          callClassifierOnce_: function() {
            return {success: true, retryable: false, status: 'ok', label: 'dispute', confidence: 0.8, raw: {}, raw_text: ''};
          }
        }, function() {
          return callClassifierWithRetry_({subject: 'x'}, {api_retry_window_min: 1, api_key: '', api_endpoint: 'https://example.com', api_model: ''});
        });

        assertTrue_(successOut.success, 'success response should pass through');
        assertEq_(successOut.attempts, 1, 'attempt count should be 1 for immediate success');
      }
    },
    {
      name: 'isJsonContentType_ validates content type header',
      fn: function() {
        var jsonResp = {getHeaders: function() { return {'Content-Type': 'application/json'}; }};
        assertTrue_(isJsonContentType_(jsonResp), 'application/json should be valid');

        var charsetResp = {getHeaders: function() { return {'Content-Type': 'application/json; charset=utf-8'}; }};
        assertTrue_(isJsonContentType_(charsetResp), 'application/json with charset should be valid');

        var htmlResp = {getHeaders: function() { return {'Content-Type': 'text/html'}; }};
        assertFalse_(isJsonContentType_(htmlResp), 'text/html should not be valid');

        var emptyResp = {getHeaders: function() { return {}; }};
        assertFalse_(isJsonContentType_(emptyResp), 'missing content-type should not be valid');

        var brokenResp = {getHeaders: function() { throw new Error('no headers'); }};
        assertFalse_(isJsonContentType_(brokenResp), 'broken response should not be valid');
      }
    },
    {
      name: 'callClassifierOnce_ rejects HTML 200 response',
      fn: function() {
        var result = withPatchedGlobals_({
          resolveClassifierEndpoint_: function() { return 'https://example.com'; },
          UrlFetchApp: {
            fetch: function() {
              return {
                getResponseCode: function() { return 200; },
                getContentText: function() { return '<html><body>Error</body></html>'; },
                getHeaders: function() { return {'Content-Type': 'text/html'}; }
              };
            }
          }
        }, function() {
          return callClassifierOnce_({subject: 'test', latest_body: 'body'}, {api_key: 'k', api_key_header: 'Authorization'}, {});
        });

        assertFalse_(result.success, 'HTML response should not be treated as success');
        assertEq_(result.status, 'invalid_content_type', 'status should indicate invalid content type');
      }
    },
    {
      name: 'callClassifierWithRetry_ catch block includes raw and attempts fields',
      fn: function() {
        var callCount = 0;
        var result = withPatchedGlobals_({
          resolveClassifierEndpoint_: function() { return 'https://example.com'; },
          isGeminiEndpoint_: function() { return false; },
          looksLikeGeminiModel_: function() { return false; },
          getApiRetryWindowCapMs_: function() { return 500; },
          callClassifierOnce_: function() {
            callCount += 1;
            throw new Error('network_timeout');
          },
          estimateApiResetAt_: function() { return ''; }
        }, function() {
          return callClassifierWithRetry_({subject: 'x'}, {api_retry_window_min: 0.01, api_key: 'k', api_endpoint: 'https://example.com', api_model: ''});
        });

        assertFalse_(result.success, 'should fail after exception');
        assertTrue_(result.attempts >= 1, 'should have at least 1 attempt');
        assertTrue_(result.raw === null, 'raw should be null from exception path');
        assertEq_(result.raw_text, '', 'raw_text should be empty string from exception path');
      }
    },
    {
      name: 'inferLabelConfidenceFromText_ requires confidence > 0 for non-none labels',
      fn: function() {
        var noConf = inferLabelConfidenceFromText_('the label is escalation');
        assertEq_(noConf.label, ES_CONFIG.FINAL_STATE.NONE, 'escalation without confidence should fallback to none');

        var withConf = inferLabelConfidenceFromText_('escalation confidence 0.85');
        assertEq_(withConf.label, ES_CONFIG.FINAL_STATE.ESCALATION, 'escalation with confidence should be accepted');
        assertApprox_(withConf.confidence, 0.85, 0.01, 'confidence should be parsed');
      }
    },
    {
      name: 'buildGeminiClassifierPrompt_ includes email boundary markers',
      fn: function() {
        var prompt = buildGeminiClassifierPrompt_('Test Subject', 'Test Body', {mailbox_id: 'ops@co.com', sender_email: 's@c.com', thread_id: 't1'});
        assertTrue_(prompt.indexOf('--- BEGIN EMAIL ---') >= 0, 'should contain BEGIN EMAIL boundary');
        assertTrue_(prompt.indexOf('--- END EMAIL ---') >= 0, 'should contain END EMAIL boundary');
      }
    }
  ]);
}

function testFeature_IncidentEngine() {
  return runSuite_('Incident Engine', [
    {
      name: 'normalizeSpokeEvent defaults',
      fn: function() {
        var normalized = normalizeSpokeEvent_({sender_email: 'USER@Client.com', latest_body: 'hello'}, {mailboxId: 'ops@company.com', projectEnv: 'test'});
        assertEq_(normalized.mailbox_id, 'ops@company.com', 'mailbox default');
        assertEq_(normalized.sender_email, 'user@client.com', 'sender normalized');
        assertEq_(normalized.env, 'test', 'env default');
        assertEq_(normalized.final_state, ES_CONFIG.FINAL_STATE.NONE, 'final state default');
      }
    },
    {
      name: 'recipient match decision logic',
      fn: function() {
        var cfg = {monitoredAddressesSet: {'ops@company.com': true}};
        var high = getRecipientMatchDecision_({sender_external: true, to_emails: ['ops@company.com'], cc_emails: []}, cfg);
        var low = getRecipientMatchDecision_({sender_external: true, to_emails: [], cc_emails: []}, cfg);
        var none = getRecipientMatchDecision_({sender_external: false, to_emails: ['ops@company.com'], cc_emails: []}, cfg);
        assertEq_(high.confidence, 'high', 'recipient confidence high');
        assertEq_(low.confidence, 'low', 'recipient confidence low fallback');
        assertEq_(none.confidence, 'none', 'recipient confidence none for internal sender');
      }
    },
    {
      name: 'manager mapping and suppression checks',
      fn: function() {
        var manager = withPatchedGlobals_({
          getCachedManagerMap_: function() {
            return [
              {client_domain: 'brand.com', manager_email: 'a@company.com', manager_name: 'A'},
              {client_domain: 'sub.brand.com', manager_email: 'b@company.com', manager_name: 'B'}
            ];
          }
        }, function() {
          return resolveManagerByDomain_('vip.sub.brand.com');
        });
        assertEq_(manager.manager_email, 'b@company.com', 'longest domain match should win');

        var dedup = shouldSuppressAlert_({
          last_state: ES_CONFIG.FINAL_STATE.DISPUTE,
          last_alerted_at: nowIso_(),
          suppressed_fp: false
        }, ES_CONFIG.FINAL_STATE.DISPUTE, {dedup_ttl_days: 30});
        assertTrue_(dedup.suppressed, 'same state inside dedup window should suppress');
      }
    },
    {
      name: 'processSpokeEvent hardlist path',
      fn: function() {
        var calls = {upserts: [], events: [], metrics: [], chats: 0};
        var result = withPatchedGlobals_({
          withScriptLock_: function(fn) { return fn(); },
          getRuntimeConfig_: function() {
            return {
              dry_run: false,
              safe_band_max: 0.39,
              ambig_band_max: 0.74,
              rule_dispute_threshold: 0.65,
              rule_escalation_threshold: 0.8,
              api_dispute_threshold: 0.8,
              api_escalation_threshold: 0.9,
              dedup_ttl_days: 30,
              ignoreEmailsSet: {},
              ignoreDomainsSet: {},
              internalDomainsSet: {'company.com': true},
              monitoredAddressesSet: {'ops@company.com': true}
            };
          },
          getScriptConfig_: function() {
            return {mailboxId: 'ops@company.com', projectEnv: 'test'};
          },
          getCachedRules_: function() { return []; },
          evaluateRules_: function() {
            return {score: 1, matched_rules: ['hard_lawyer'], hardlist_match: 'hard_lawyer'};
          },
          resolveManagerByDomain_: function() {
            return {manager_email: 'owner@company.com', manager_name: 'Owner'};
          },
          getThreadState_: function() { return null; },
          shouldSuppressAlert_: function() { return {suppressed: false, reason: ''}; },
          postIncidentToChat_: function() {
            calls.chats += 1;
            return 'spaces/AAA/messages/1';
          },
          upsertThreadState_: function(state) {
            calls.upserts.push(state);
          },
          logEvent_: function(event) {
            calls.events.push(event);
          },
          logMetric_: function(name, value) {
            calls.metrics.push({name: name, value: value});
          },
          logError_: function(errSource) {
            throw new Error('unexpected logError call: ' + errSource);
          },
          callClassifierWithRetry_: function() {
            throw new Error('API should not be called on hardlist path');
          }
        }, function() {
          return processSpokeEvent_({
            sender_email: 'client@brand.com',
            sender_domain: 'brand.com',
            to_emails: ['ops@company.com'],
            cc_emails: [],
            subject: 'Need a lawyer now',
            latest_body: 'lawyer escalation',
            thread_id: 't-hard-1',
            message_id: 'm-hard-1',
            message_date: nowIso_()
          });
        });

        assertEq_(result.status, 'alerted', 'hardlist path should alert');
        assertEq_(calls.chats, 1, 'chat should be sent once');
        assertEq_(calls.upserts.length, 1, 'thread state should be upserted');
        assertEq_(calls.events[0].final_state, ES_CONFIG.FINAL_STATE.ESCALATION, 'final state escalation on hardlist');
        assertEq_(calls.events[0].reason_code, ES_CONFIG.EVENT_REASON.HARDLIST_MATCH, 'reason_code should be hardlist_match');
        assertTrue_(calls.events[0].detect_to_alert_ms !== '', 'detect_to_alert_ms should be populated');
        assertTrue_(Number(calls.events[0].detect_to_alert_ms) >= 0, 'detect_to_alert_ms should be numeric');
      }
    },
    {
      name: 'processSpokeEvent ignored sender path',
      fn: function() {
        var eventLogs = 0;
        var out = withPatchedGlobals_({
          getRuntimeConfig_: function() {
            return {
              dry_run: false,
              safe_band_max: 0.39,
              ambig_band_max: 0.74,
              dedup_ttl_days: 30,
              internalDomainsSet: {'company.com': true},
              monitoredAddressesSet: {'ops@company.com': true}
            };
          },
          getScriptConfig_: function() {
            return {mailboxId: 'ops@company.com', projectEnv: 'test'};
          },
          isIgnoredSender_: function() {
            return {ignored: true, type: 'domain', value: 'brand.com'};
          },
          logEvent_: function() { eventLogs += 1; },
          logMetric_: function() {},
          logError_: function() { throw new Error('unexpected logError call'); }
        }, function() {
          return processSpokeEvent_({
            sender_email: 'client@brand.com',
            sender_domain: 'brand.com',
            to_emails: ['ops@company.com'],
            cc_emails: [],
            subject: 'normal subject',
            latest_body: 'body',
            thread_id: 't-ignored-1',
            message_id: 'm-ignored-1',
            message_date: nowIso_()
          });
        });

        assertEq_(out.status, 'ignored', 'ignored sender should short-circuit');
        assertEq_(eventLogs, 1, 'ignored event should still be logged');
      }
    },
    {
      name: 'processSpokeEvent acquires lock for thread state critical section',
      fn: function() {
        var lockAcquired = false;
        var result = withPatchedGlobals_({
          withScriptLock_: function(fn) { lockAcquired = true; return fn(); },
          getRuntimeConfig_: function() {
            return {
              dry_run: true,
              safe_band_max: 0.39,
              ambig_band_max: 0.74,
              rule_dispute_threshold: 0.65,
              rule_escalation_threshold: 0.8,
              api_dispute_threshold: 0.8,
              api_escalation_threshold: 0.9,
              dedup_ttl_days: 30,
              ignoreEmailsSet: {},
              ignoreDomainsSet: {},
              internalDomainsSet: {'company.com': true},
              monitoredAddressesSet: {'ops@company.com': true}
            };
          },
          getScriptConfig_: function() {
            return {mailboxId: 'ops@company.com', projectEnv: 'test'};
          },
          getCachedRules_: function() { return []; },
          evaluateRules_: function() {
            return {score: 1, matched_rules: ['hard_test'], hardlist_match: 'hard_test'};
          },
          resolveManagerByDomain_: function() {
            return {manager_email: 'mgr@company.com', manager_name: 'Mgr'};
          },
          getThreadState_: function() { return null; },
          shouldSuppressAlert_: function() { return {suppressed: false, reason: ''}; },
          upsertThreadState_: function() {},
          logEvent_: function() {},
          logMetric_: function() {},
          logError_: function() {}
        }, function() {
          return processSpokeEvent_({
            sender_email: 'client@brand.com',
            sender_domain: 'brand.com',
            to_emails: ['ops@company.com'],
            cc_emails: [],
            subject: 'hardlist test',
            latest_body: 'body',
            thread_id: 't-lock-1',
            message_id: 'm-lock-1',
            message_date: nowIso_()
          });
        });

        assertTrue_(lockAcquired, 'withScriptLock_ should be called for thread state critical section');
        assertEq_(result.status, 'alerted', 'should still complete the alert path');
      }
    },
    {
      name: 'processSpokeEvent saves DELIVERY_FAILED sentinel on chat failure',
      fn: function() {
        var savedState = null;
        var result = withPatchedGlobals_({
          withScriptLock_: function(fn) { return fn(); },
          getRuntimeConfig_: function() {
            return {
              dry_run: false,
              safe_band_max: 0.39,
              ambig_band_max: 0.74,
              rule_dispute_threshold: 0.65,
              rule_escalation_threshold: 0.8,
              api_dispute_threshold: 0.8,
              api_escalation_threshold: 0.9,
              dedup_ttl_days: 30,
              ignoreEmailsSet: {},
              ignoreDomainsSet: {},
              internalDomainsSet: {'company.com': true},
              monitoredAddressesSet: {'ops@company.com': true}
            };
          },
          getScriptConfig_: function() {
            return {mailboxId: 'ops@company.com', projectEnv: 'test'};
          },
          getCachedRules_: function() { return []; },
          evaluateRules_: function() {
            return {score: 1, matched_rules: ['hard_test'], hardlist_match: 'hard_test'};
          },
          resolveManagerByDomain_: function() {
            return {manager_email: 'mgr@company.com', manager_name: 'Mgr'};
          },
          getThreadState_: function() { return null; },
          shouldSuppressAlert_: function() { return {suppressed: false, reason: ''}; },
          postIncidentToChat_: function() { throw new Error('Chat API unavailable'); },
          upsertThreadState_: function(state) { savedState = state; },
          logEvent_: function() {},
          logMetric_: function() {},
          logError_: function() {}
        }, function() {
          return processSpokeEvent_({
            sender_email: 'client@brand.com',
            sender_domain: 'brand.com',
            to_emails: ['ops@company.com'],
            cc_emails: [],
            subject: 'hardlist chat fail',
            latest_body: 'body',
            thread_id: 't-chatfail-1',
            message_id: 'm-chatfail-1',
            message_date: nowIso_()
          });
        });

        assertEq_(result.status, 'alerted', 'should still alert even with chat failure');
        assertTrue_(result.event.degraded === true, 'event should be marked degraded');
        assertEq_(savedState.chat_message_name, 'DELIVERY_FAILED', 'thread state should have DELIVERY_FAILED sentinel');
      }
    },
    {
      name: 'cache validation rejects strings and objects-with-length',
      fn: function() {
        assertTrue_(Array.isArray([1, 2, 3]), 'real array passes Array.isArray');
        assertFalse_(Array.isArray('a string with length'), 'string should not pass Array.isArray');
        assertFalse_(Array.isArray({length: 5}), 'object-with-length should not pass Array.isArray');
        assertFalse_(Array.isArray(null), 'null should not pass Array.isArray');
        assertFalse_(Array.isArray(undefined), 'undefined should not pass Array.isArray');

        var rulesLoaded = false;
        withPatchedGlobals_({
          CacheService: {
            getScriptCache: function() {
              return {
                get: function() { return '"not an array"'; },
                put: function() {}
              };
            }
          },
          loadRules_: function() { rulesLoaded = true; return [{rule_id: 'test'}]; }
        }, function() {
          var result = getCachedRules_();
          assertTrue_(rulesLoaded, 'should reload rules when cache has string instead of array');
          assertEq_(result.length, 1, 'should return fresh rules');
        });
      }
    }
  ]);
}

function testFeature_SpokePipeline() {
  return runSuite_('Spoke Pipeline', [
    {
      name: 'query parameter upsert',
      fn: function() {
        assertEq_(upsertQueryParam_('https://x.com/path', 'sig', '123'), 'https://x.com/path?sig=123', 'add query param');
        assertEq_(upsertQueryParam_('https://x.com/path?a=1&sig=old', 'sig', 'new'), 'https://x.com/path?a=1&sig=new', 'replace query param');
      }
    },
    {
      name: 'latest inbound external message selection',
      fn: function() {
        var msgA = fakeMessage_('a', 'Internal <agent@company.com>');
        var msgB = fakeMessage_('b', 'Client <client@brand.com>');
        var thread = {getMessages: function() { return [msgA, msgB]; }};
        var cfg = {internalDomainsSet: {'company.com': true}, monitoredAddressesSet: {'ops@company.com': true}};
        var picked = getLatestInboundMessage_(thread, cfg);
        assertEq_(picked.getId(), 'b', 'latest external message should be picked');
      }
    },
    {
      name: 'build spoke event payload',
      fn: function() {
        var thread = {
          getId: function() { return 'thread-123'; },
          getFirstMessageSubject: function() { return 'Fallback subject'; }
        };
        var msg = {
          getId: function() { return 'msg-123'; },
          getDate: function() { return new Date('2026-03-03T08:00:00Z'); },
          getFrom: function() { return 'Client <client@brand.com>'; },
          getTo: function() { return 'Ops <ops@company.com>'; },
          getCc: function() { return 'Manager <manager@company.com>'; },
          getSubject: function() { return 'Urgent help needed'; },
          getPlainBody: function() { return 'Checkout not working and we are losing money'; },
          getBody: function() { return ''; },
          getSnippet: function() { return 'snippet'; }
        };
        var event = buildSpokeEvent_(thread, msg, 'ops@company.com', {redaction_max_len: 120});
        assertEq_(event.thread_id, 'thread-123', 'thread id');
        assertEq_(event.sender_domain, 'brand.com', 'sender domain');
        assertEq_(event.to_emails[0], 'ops@company.com', 'to email parse');
        assertEq_(event.cc_emails[0], 'manager@company.com', 'cc email parse');
      }
    },
    {
      name: 'delivery mode routing',
      fn: function() {
        var routed = withPatchedGlobals_({
          processSpokeEvent_: function(event) { return {path: 'direct', id: event.event_id}; },
          sendSpokeEventToHub_: function(endpoint, event) { return {path: 'hub', endpoint: endpoint, id: event.event_id}; }
        }, function() {
          var direct = deliverSpokeEvent_('direct', '', {event_id: 'e1'});
          var hub = deliverSpokeEvent_('hub', 'https://hub.test', {event_id: 'e2'});
          return {direct: direct, hub: hub};
        });

        assertEq_(routed.direct.path, 'direct', 'direct mode routing');
        assertEq_(routed.hub.path, 'hub', 'hub mode routing');
      }
    }
  ]);
}

function testFeature_ChatActions() {
  return runSuite_('Chat Actions', [
    {
      name: 'chat payload builders',
      fn: function() {
        assertEq_(normalizeChatSpaceName_('spaces/AAA'), 'spaces/AAA', 'space already normalized');
        assertEq_(normalizeChatSpaceName_('AAA'), 'spaces/AAA', 'space normalization');

        var message = buildIncidentChatMessage_({
          incident_id: 'inc_1',
          mailbox_id: 'ops@company.com',
          thread_id: 't1',
          final_state: ES_CONFIG.FINAL_STATE.ESCALATION,
          subject: 'Subject',
          sender_email: 'client@brand.com',
          rule_score: 0.8,
          api_label: 'escalation',
          api_confidence: 0.95,
          matched_rules: ['hard_lawyer'],
          manager_name: 'Manager',
          manager_email: 'manager@company.com',
          recipient_confidence: 'high',
          degraded: false,
          redacted_snippet: 'snippet'
        });

        assertTrue_(!!message.cardsV2 && message.cardsV2.length === 1, 'card payload should exist');
        var buttons = message.cardsV2[0].card.sections[1].widgets[0].buttonList.buttons;
        assertEq_(buttons.length, 3, 'three action buttons should be rendered');
      }
    },
    {
      name: 'chat event parsing helpers',
      fn: function() {
        var actionId = inferActionId_({commonEventObject: {invokedFunction: 'ack'}});
        assertEq_(actionId, 'ack', 'action id infer from commonEventObject');

        var params = extractActionParams_({action: {parameters: [{key: 'incident_id', value: 'inc_1'}]}});
        assertEq_(params.incident_id, 'inc_1', 'extract action params');

        var actor = getChatActorEmail_({user: {email: 'LEAD@COMPANY.COM'}});
        assertEq_(actor, 'lead@company.com', 'chat actor email normalization');

        var normalized = normalizeAppsScriptChatEvent_({commonEventObject: {invokedFunction: 'undo', parameters: [{key: 'incident_id', value: 'x'}]}}, 'CARD_CLICKED');
        assertEq_(normalized.common.invokedFunction, 'undo', 'normalize event invokedFunction');
        assertEq_(normalized.common.parameters[0].value, 'x', 'normalize event parameters');
      }
    },
    {
      name: 'ack and mark-fp state transitions',
      fn: function() {
        var upserts = [];
        var audits = [];
        var state = {
          mailbox_id: 'ops@company.com',
          thread_id: 't1',
          subject: 'S',
          last_sender: 'client@brand.com',
          last_state: ES_CONFIG.FINAL_STATE.DISPUTE,
          incident_status: ES_CONFIG.INCIDENT_STATUS.OPEN,
          last_alerted_at: nowIso_(),
          last_event_id: 'e1',
          last_dedup_key: 'k1',
          chat_message_name: 'spaces/AAA/messages/1',
          incident_id: 'inc_1',
          manager_email: 'manager@company.com',
          manager_name: 'Manager',
          recipient_confidence: 'high'
        };

        var out = withPatchedGlobals_({
          upsertThreadState_: function(row) { upserts.push(row); },
          logActionAudit_: function(row) { audits.push(row); }
        }, function() {
          var ackOut = applyAcknowledgeAction_(state, 'lead@company.com', {undo_ttl_min: 10}, 'msg1');
          var fpOut = applyMarkFpAction_(state, 'lead@company.com', {undo_ttl_min: 10}, 'msg1');
          return {ackOut: ackOut, fpOut: fpOut};
        });

        assertTrue_(out.ackOut.accepted, 'ack should be accepted');
        assertTrue_(out.fpOut.accepted, 'mark fp should be accepted');
        assertEq_(upserts.length, 2, 'both actions should upsert thread state');
        assertEq_(audits.length, 2, 'both actions should write audit logs');
      }
    },
    {
      name: 'undo action success path',
      fn: function() {
        var upserts = [];
        var audits = [];
        var state = {
          mailbox_id: 'ops@company.com',
          thread_id: 't1',
          subject: 'S',
          last_sender: 'client@brand.com',
          last_state: ES_CONFIG.FINAL_STATE.DISPUTE,
          incident_status: ES_CONFIG.INCIDENT_STATUS.FP_MARKED,
          last_alerted_at: nowIso_(),
          last_event_id: 'e1',
          last_dedup_key: 'k1',
          chat_message_name: 'spaces/AAA/messages/1',
          incident_id: 'inc_1',
          manager_email: 'manager@company.com',
          manager_name: 'Manager',
          recipient_confidence: 'high'
        };

        var out = withPatchedGlobals_({
          getLatestActionAuditForIncident_: function() {
            return {
              accepted: true,
              action_id: ES_CONFIG.ACTION_IDS.MARK_FP,
              previous_state: ES_CONFIG.INCIDENT_STATUS.OPEN,
              undo_expiry: new Date(new Date().getTime() + 5 * 60 * 1000).toISOString()
            };
          },
          upsertThreadState_: function(row) { upserts.push(row); },
          logActionAudit_: function(row) { audits.push(row); }
        }, function() {
          return applyUndoAction_(state, 'lead@company.com', {undo_ttl_min: 10}, 'msg1');
        });

        assertTrue_(out.accepted, 'undo should be accepted inside ttl');
        assertEq_(upserts[0].incident_status, ES_CONFIG.INCIDENT_STATUS.OPEN, 'undo should restore previous status');
        assertEq_(audits.length, 1, 'undo should write audit');
      }
    },
    {
      name: 'unauthorized chat action is denied',
      fn: function() {
        var audits = [];
        withPatchedGlobals_({
          getRuntimeConfig_: function() {
            return {leadershipEmailsSet: {'lead@company.com': true}};
          },
          getChatActorEmail_: function() { return 'random@company.com'; },
          inferActionId_: function() { return ES_CONFIG.ACTION_IDS.ACKNOWLEDGE; },
          logActionAudit_: function(entry) { audits.push(entry); }
        }, function() {
          handleChatAction_({});
        });

        assertEq_(audits.length, 1, 'unauthorized action should be audited');
        assertEq_(audits[0].reason_code, 'unauthorized', 'unauthorized reason code');
      }
    }
  ]);
}

function testFeature_Dashboard() {
  return runSuite_('Dashboard', [
    {
      name: 'basic helper checks',
      fn: function() {
        assertTrue_(toBool_(true), 'toBool true');
        assertFalse_(toBool_('false'), 'toBool false');
        assertEq_(median_([1, 2, 3]), 2, 'median odd count');
        assertEq_(median_([2, 4, 6, 8]), 5, 'median even count');
      }
    },
    {
      name: 'dashboard aggregation output',
      fn: function() {
        var now = new Date();
        var currentWeek = getIsoWeekKey_(now);
        var ts = now.toISOString();

        var events = [
          {
            timestamp: ts,
            final_state: ES_CONFIG.FINAL_STATE.ESCALATION,
            reason_code: ES_CONFIG.EVENT_REASON.ALERTED,
            ignored: false,
            incident_id: 'inc_1',
            mailbox_id: 'ops@company.com',
            thread_id: 't1',
            degraded: false,
            detect_to_alert_ms: 1200,
            manager_name: 'Manager One',
            manager_email: 'm1@company.com',
            week_key: currentWeek,
            recipient_confidence: 'high',
            subject: 'Escalation',
            sender_email: 'client@brand.com'
          },
          {
            timestamp: ts,
            final_state: ES_CONFIG.FINAL_STATE.DISPUTE,
            reason_code: ES_CONFIG.EVENT_REASON.ALERTED,
            ignored: false,
            incident_id: 'inc_2',
            mailbox_id: 'ops@company.com',
            thread_id: 't2',
            degraded: true,
            detect_to_alert_ms: 2400,
            manager_name: 'Manager Two',
            manager_email: 'm2@company.com',
            week_key: currentWeek,
            recipient_confidence: 'low',
            subject: 'Dispute',
            sender_email: 'client2@brand.com'
          }
        ];

        var threadState = [
          {
            incident_id: 'inc_1',
            last_state: ES_CONFIG.FINAL_STATE.ESCALATION,
            incident_status: ES_CONFIG.INCIDENT_STATUS.OPEN,
            mailbox_id: 'ops@company.com',
            thread_id: 't1',
            subject: 'Escalation',
            last_sender: 'client@brand.com',
            manager_name: 'Manager One',
            manager_email: 'm1@company.com',
            recipient_confidence: 'high',
            last_alerted_at: ts,
            last_action: '',
            last_action_by: ''
          },
          {
            incident_id: 'inc_2',
            last_state: ES_CONFIG.FINAL_STATE.DISPUTE,
            incident_status: ES_CONFIG.INCIDENT_STATUS.FP_MARKED,
            mailbox_id: 'ops@company.com',
            thread_id: 't2',
            subject: 'Dispute',
            last_sender: 'client2@brand.com',
            manager_name: 'Manager Two',
            manager_email: 'm2@company.com',
            recipient_confidence: 'low',
            last_alerted_at: ts,
            last_action: ES_CONFIG.ACTION_IDS.MARK_FP,
            last_action_by: 'lead@company.com'
          }
        ];

        var actionAudit = [
          {timestamp: ts, action_id: ES_CONFIG.ACTION_IDS.MARK_FP, accepted: true}
        ];

        var data = withPatchedGlobals_({
          getRuntimeConfig_: function() {
            return {enable_tv_mode: true, week_range_count: 8};
          },
          getSpreadsheet_: function() { return {}; },
          getRecentWeekKeys_: function() { return [currentWeek]; },
          loadSheetObjects_: function(ss, sheetName) {
            if (sheetName === ES_CONFIG.SHEETS.EVENTS_LOG) {
              return events;
            }
            if (sheetName === ES_CONFIG.SHEETS.THREAD_STATE) {
              return threadState;
            }
            if (sheetName === ES_CONFIG.SHEETS.ACTION_AUDIT) {
              return actionAudit;
            }
            return [];
          }
        }, function() {
          return getDashboardData_();
        });

        assertTrue_(data.ok, 'dashboard response ok');
        assertEq_(data.kpis.escalations_today, 1, 'escalations today');
        assertEq_(data.kpis.disputes_today, 0, 'fp-marked dispute excluded from today KPI');
        assertEq_(data.kpis.revenue_risk_open, 1, 'only non-fp active incident counts as open risk');
        assertEq_(data.kpis.degraded_24h, 1, 'degraded events counted');
        assertEq_(data.kpis.low_confidence_24h, 1, 'low confidence alerts counted');
      }
    },
    {
      name: 'toBool_ edge cases',
      fn: function() {
        assertTrue_(toBool_('true'), 'string true');
        assertTrue_(toBool_('TRUE'), 'uppercase TRUE');
        assertTrue_(toBool_('True'), 'mixed case True');
        assertFalse_(toBool_('false'), 'string false');
        assertFalse_(toBool_(''), 'empty string');
        assertFalse_(toBool_(null), 'null');
        assertFalse_(toBool_(undefined), 'undefined');
        assertFalse_(toBool_(0), 'zero');
        assertFalse_(toBool_(1), 'number 1 is not string true');
      }
    },
    {
      name: 'median_ edge cases',
      fn: function() {
        assertEq_(median_([]), 0, 'empty array');
        assertEq_(median_(null), 0, 'null');
        assertEq_(median_([42]), 42, 'single element');
        assertEq_(median_([10, 20]), 15, 'two elements');
        assertEq_(median_([5, 1, 3]), 3, 'unsorted odd');
      }
    },
    {
      name: 'loadSheetObjects_ with empty sheet',
      fn: function() {
        var mockSs = {
          getSheetByName: function() { return null; }
        };
        var result = loadSheetObjects_(mockSs, 'nonexistent');
        assertDeepEq_(result, [], 'missing sheet returns empty array');

        var emptySheet = {
          getSheetByName: function() {
            return { getLastRow: function() { return 1; } };
          }
        };
        var result2 = loadSheetObjects_(emptySheet, 'headers_only');
        assertDeepEq_(result2, [], 'sheet with only headers returns empty array');
      }
    },
    {
      name: 'loadSheetObjects_ maps headers to keys',
      fn: function() {
        var mockSs = {
          getSheetByName: function() {
            return {
              getLastRow: function() { return 3; },
              getDataRange: function() {
                return {
                  getValues: function() {
                    return [
                      ['name', 'email', 'count'],
                      ['Alice', 'a@x.com', 5],
                      ['Bob', 'b@x.com', 3]
                    ];
                  }
                };
              }
            };
          }
        };
        var result = loadSheetObjects_(mockSs, 'test_sheet');
        assertEq_(result.length, 2, 'two data rows');
        assertEq_(result[0].name, 'Alice', 'first row name');
        assertEq_(result[1].email, 'b@x.com', 'second row email');
      }
    }
  ]);
}

function testFeature_HubEndpoint() {
  return runSuite_('Hub Endpoint', [
    {
      name: 'chat event payload detection',
      fn: function() {
        assertTrue_(isChatEventPayload_({type: 'CARD_CLICKED'}), 'chat type detection');
        assertTrue_(isChatEventPayload_({user: {}, space: {}, message: {}}), 'chat structure detection');
        assertFalse_(isChatEventPayload_({event_type: 'spoke_email_event'}), 'spoke payload is not chat payload');
      }
    },
    {
      name: 'hub signature verification',
      fn: function() {
        var raw = '{"event_type":"spoke_email_event"}';
        var secret = 'topsecret';
        var sig = hashText_(raw + secret);

        var ok = withPatchedGlobals_({
          getHubSharedSecret_: function() { return secret; }
        }, function() {
          return verifyHubRequestSignature_({parameter: {sig: sig}}, raw);
        });

        var bad = withPatchedGlobals_({
          getHubSharedSecret_: function() { return secret; }
        }, function() {
          return verifyHubRequestSignature_({parameter: {sig: 'bad'}}, raw);
        });

        assertTrue_(ok, 'valid signature accepted');
        assertFalse_(bad, 'invalid signature rejected');
      }
    },
    {
      name: 'doPost signature rejection and dispatch',
      fn: function() {
        var invalid = withPatchedGlobals_({
          verifyHubRequestSignature_: function() { return false; }
        }, function() {
          return doPost({postData: {contents: '{"event_type":"spoke_email_event"}'}, parameter: {}});
        });
        var invalidJson = safeJsonParse_(invalid.getContent(), {});
        assertEq_(invalidJson.error, 'invalid_signature', 'invalid signature should short-circuit doPost');

        var valid = withPatchedGlobals_({
          verifyHubRequestSignature_: function() { return true; },
          processSpokeEvent_: function(payload) {
            return {status: 'alerted', reason: '', event: {event_id: payload.event_id || 'evt_test'}};
          }
        }, function() {
          return doPost({postData: {contents: '{"event_type":"spoke_email_event","event_id":"evt_test"}'}, parameter: {}});
        });
        var validJson = safeJsonParse_(valid.getContent(), {});
        assertTrue_(validJson.ok, 'valid event should be accepted');
        assertEq_(validJson.status, 'alerted', 'valid event should return status');
      }
    }
  ]);
}

function testFeature_AdminValidation() {
  return runSuite_('Admin+Validation', [
    {
      name: 'validateSetup catches missing config',
      fn: function() {
        var out = withPatchedGlobals_({
          getScriptConfig_: function() {
            return {spreadsheetId: '', hubEndpoint: '', mailboxId: '', projectEnv: 'test'};
          },
          getRuntimeConfig_: function() {
            return {
              spoke_delivery_mode: 'hub',
              chat_space_name: '',
              chat_webhook_url: '',
              api_endpoint: '',
              api_model: '',
              leadership_emails: '',
              internal_domains: '',
              monitored_addresses: '',
              ignoreEmailsSet: {},
              ignoreDomainsSet: {},
              internalDomainsSet: {},
              monitoredAddressesSet: {},
              poll_interval_min: 5,
              lookback_min: 15,
              max_threads_per_run: 25,
              max_events_per_run: 10,
              spoke_max_run_ms: 240000,
              safe_band_max: 0.39,
              ambig_band_max: 0.74,
              rule_dispute_threshold: 0.65,
              rule_escalation_threshold: 0.8,
              api_dispute_threshold: 0.8,
              api_escalation_threshold: 0.9,
              week_range_count: 8
            };
          },
          getSpreadsheet_: function() {
            throw new Error('sheet unavailable');
          }
        }, function() {
          return validateSetup();
        });

        assertFalse_(out.ok, 'validation should fail when required config is missing');
        assertTrue_(out.issues.length >= 4, 'multiple setup issues should be reported');
      }
    },
    {
      name: 'api limit probe wrapper',
      fn: function() {
        var out = withPatchedGlobals_({
          runApiProbe: function() {
            return {
              endpoint: 'https://example.com',
              api_model: 'gemini-2.0-flash',
              key_present: true,
              api_result: {status: 'http_429', success: false, raw_text: 'retry in 30 seconds', raw: {}}
            };
          },
          getApiLimitWindowReport_: function(apiResult) {
            return {status: apiResult.status, limit_type: 'rate_limit', reset_at: '2026-03-03T12:00:00.000Z'};
          }
        }, function() {
          return runApiLimitWindowProbe();
        });

        assertEq_(out.limit_window.limit_type, 'rate_limit', 'limit probe should include parsed window details');
        assertEq_(out.api_result.status, 'http_429', 'api result should be preserved');
      }
    }
  ]);
}

function testFeature_IgnoreMailParsing() {
  return runSuite_('Ignore-Mail Parsing', [
    {
      name: 'csvToSet_ splits on newlines',
      fn: function() {
        var set = csvToSet_('a@x.com\nb@x.com');
        assertEq_(Object.keys(set).length, 2, 'newline-separated should produce 2 entries');
        assertTrue_(!!set['a@x.com'], 'first email present');
        assertTrue_(!!set['b@x.com'], 'second email present');
      }
    },
    {
      name: 'csvToSet_ splits on semicolons',
      fn: function() {
        var set = csvToSet_('a@x.com;b@x.com');
        assertEq_(Object.keys(set).length, 2, 'semicolon-separated should produce 2 entries');
        assertTrue_(!!set['a@x.com'], 'first email present');
        assertTrue_(!!set['b@x.com'], 'second email present');
      }
    },
    {
      name: 'csvToSet_ splits on mixed delimiters',
      fn: function() {
        var set = csvToSet_('a@x.com,b@x.com\nc@x.com;d@x.com');
        assertEq_(Object.keys(set).length, 4, 'mixed delimiters should produce 4 entries');
        assertTrue_(!!set['a@x.com'] && !!set['b@x.com'] && !!set['c@x.com'] && !!set['d@x.com'], 'all four emails present');
      }
    },
    {
      name: 'csvToSet_ handles CRLF',
      fn: function() {
        var set = csvToSet_('a@x.com\r\nb@x.com');
        assertEq_(Object.keys(set).length, 2, 'CRLF-separated should produce 2 entries');
        assertTrue_(!!set['a@x.com'], 'first email present');
        assertTrue_(!!set['b@x.com'], 'second email present');
      }
    },
    {
      name: 'csvToSet_ filters empty values from consecutive delimiters',
      fn: function() {
        var set = csvToSet_('a@x.com,,\n\n;b@x.com');
        assertEq_(Object.keys(set).length, 2, 'consecutive delimiters should not create empty entries');
        assertTrue_(!!set['a@x.com'], 'first email present');
        assertTrue_(!!set['b@x.com'], 'second email present');
      }
    },
    {
      name: 'csvToSet_ normalizes case and trims whitespace',
      fn: function() {
        var set = csvToSet_('  A@X.COM \n  B@X.COM  ');
        assertEq_(Object.keys(set).length, 2, 'should have 2 trimmed lowercase entries');
        assertTrue_(!!set['a@x.com'], 'first email lowercase');
        assertTrue_(!!set['b@x.com'], 'second email lowercase');
      }
    },
    {
      name: 'csvToSet_ returns empty set for falsy input',
      fn: function() {
        assertEq_(Object.keys(csvToSet_('')).length, 0, 'empty string');
        assertEq_(Object.keys(csvToSet_(null)).length, 0, 'null');
        assertEq_(Object.keys(csvToSet_(undefined)).length, 0, 'undefined');
      }
    },
    {
      name: 'end-to-end: isIgnoredSender_ with newline-separated ignore list',
      fn: function() {
        var cfg = {
          ignoreEmailsSet: csvToSet_('bot@x.com\ntest@y.com'),
          ignoreDomainsSet: {}
        };
        var result1 = isIgnoredSender_('bot@x.com', cfg);
        assertTrue_(result1.ignored, 'bot@x.com should be ignored');
        assertEq_(result1.type, 'email', 'match type should be email');

        var result2 = isIgnoredSender_('test@y.com', cfg);
        assertTrue_(result2.ignored, 'test@y.com should be ignored');

        var result3 = isIgnoredSender_('real@z.com', cfg);
        assertFalse_(result3.ignored, 'real@z.com should not be ignored');
      }
    },
    {
      name: 'end-to-end: isIgnoredSender_ with newline-separated domain ignore list',
      fn: function() {
        var cfg = {
          ignoreEmailsSet: {},
          ignoreDomainsSet: csvToSet_('spam.com\njunk.org')
        };
        var result1 = isIgnoredSender_('anyone@spam.com', cfg);
        assertTrue_(result1.ignored, 'spam.com domain should be ignored');
        assertEq_(result1.type, 'domain', 'match type should be domain');

        var result2 = isIgnoredSender_('user@sub.junk.org', cfg);
        assertTrue_(result2.ignored, 'subdomain of junk.org should be ignored');

        var result3 = isIgnoredSender_('legit@good.com', cfg);
        assertFalse_(result3.ignored, 'good.com should not be ignored');
      }
    },
    {
      name: 'validateConfigSet_ does not throw on valid config',
      fn: function() {
        var set = csvToSet_('a@x.com,b@y.com');
        validateConfigSet_('a@x.com,b@y.com', set, 'ignore_emails');
        assertTrue_(true, 'no error thrown');
      }
    },
    {
      name: 'validateConfigSet_ warns on non-empty raw with empty set',
      fn: function() {
        var warned = false;
        var origWarn = console.warn;
        console.warn = function() { warned = true; };
        try {
          validateConfigSet_('some-bad-input', {}, 'ignore_emails');
          assertTrue_(warned, 'should have logged a warning for empty set from non-empty input');
        } finally {
          console.warn = origWarn;
        }
      }
    },
    {
      name: 'validateConfigSet_ warns on malformed entries',
      fn: function() {
        var warnings = [];
        var origWarn = console.warn;
        console.warn = function(msg) { warnings.push(msg); };
        try {
          validateConfigSet_('badvalue', {badvalue: true}, 'ignore_emails');
          assertTrue_(warnings.length > 0, 'should warn on entry without @ or .');
        } finally {
          console.warn = origWarn;
        }
      }
    },
    {
      name: 'validateConfigSet_ skips warning for empty raw input',
      fn: function() {
        var warned = false;
        var origWarn = console.warn;
        console.warn = function() { warned = true; };
        try {
          validateConfigSet_('', {}, 'ignore_emails');
          assertFalse_(warned, 'should not warn when raw input is empty');
        } finally {
          console.warn = origWarn;
        }
      }
    }
  ]);
}

function runSuite_(suiteName, tests) {
  var result = {
    suite: suiteName,
    ok: true,
    totals: {
      tests: tests.length,
      passed: 0,
      failed: 0
    },
    tests: []
  };

  for (var i = 0; i < tests.length; i += 1) {
    try {
      tests[i].fn();
      result.tests.push({name: tests[i].name, ok: true});
      result.totals.passed += 1;
    } catch (err) {
      result.ok = false;
      result.tests.push({
        name: tests[i].name,
        ok: false,
        error: err.message || String(err)
      });
      result.totals.failed += 1;
    }
  }

  return result;
}

function withPatchedGlobals_(patches, fn) {
  var g = getGlobalScope_();
  var keys = Object.keys(patches || {});
  var original = {};
  var hadOwn = {};

  for (var i = 0; i < keys.length; i += 1) {
    var key = keys[i];
    hadOwn[key] = Object.prototype.hasOwnProperty.call(g, key);
    original[key] = g[key];
    g[key] = patches[key];
  }

  try {
    return fn();
  } finally {
    for (var j = 0; j < keys.length; j += 1) {
      var restoreKey = keys[j];
      if (hadOwn[restoreKey]) {
        g[restoreKey] = original[restoreKey];
      } else {
        g[restoreKey] = original[restoreKey];
      }
    }
  }
}

function getGlobalScope_() {
  return Function('return this')();
}

function assertTrue_(condition, message) {
  if (!condition) {
    throw new Error(message || 'Expected condition to be true.');
  }
}

function assertFalse_(condition, message) {
  if (condition) {
    throw new Error(message || 'Expected condition to be false.');
  }
}

function assertEq_(actual, expected, message) {
  if (actual !== expected) {
    throw new Error((message || 'Values are not equal') + ' | expected=' + expected + ' actual=' + actual);
  }
}

function assertDeepEq_(actual, expected, message) {
  var actualJson = JSON.stringify(actual);
  var expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error((message || 'Values are not deeply equal') + ' | expected=' + expectedJson + ' actual=' + actualJson);
  }
}

function assertApprox_(actual, expected, tolerance, message) {
  var tol = Number(tolerance || 0);
  if (Math.abs(Number(actual) - Number(expected)) > tol) {
    throw new Error((message || 'Values are not approximately equal') + ' | expected=' + expected + ' actual=' + actual + ' tolerance=' + tol);
  }
}

function fakeMessage_(id, from) {
  return {
    getId: function() { return id; },
    getFrom: function() { return from; }
  };
}
