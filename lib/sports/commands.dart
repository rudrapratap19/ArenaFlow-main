import 'dart:convert';
import 'dart:math';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:firebase_app_check/firebase_app_check.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'domain.dart';

const localCommands = kDebugMode && bool.fromEnvironment('USE_EMULATORS');
const apiBaseUrl = String.fromEnvironment('API_BASE_URL');
const hostedCommandsEnabled = apiBaseUrl != '';
const commandsEnabled = localCommands || hostedCommandsEnabled;

abstract interface class CommandClient {
  Future<Fields> send(
    String path,
    Fields body, {
    bool patch = false,
    bool put = false,
    bool emptyBody = false,
  });
  Future<Fields> get(String path);
  Future<Fields?> lookupOperation(Sport sport, String key);
}

class CommandFailure extends FormatException {
  final String code;
  CommandFailure(Object? value)
    : code = value?.toString() ?? 'unknown',
      super(commandMessage(value));
  bool get denied => const {
    'forbidden',
    'unverified',
    'unauthenticated',
    'scorer_required',
    'session_changed',
  }.contains(code);
}

class LocalCommands implements CommandClient {
  final FirebaseAuth auth;
  final String uid;
  LocalCommands(this.auth, this.uid);
  void _checkSession() {
    if (auth.currentUser?.uid != uid) {
      throw CommandFailure('session_changed');
    }
  }

  Uri _buildUri(String path) {
    if (localCommands) {
      final host = defaultTargetPlatform == TargetPlatform.android && !kIsWeb
          ? '10.0.2.2'
          : '127.0.0.1';
      final target = Uri.parse('/$path');
      return Uri.http(
        '$host:8787',
        target.path,
        target.hasQuery ? target.queryParameters : null,
      );
    }
    final base = apiBaseUrl.endsWith('/')
        ? apiBaseUrl.substring(0, apiBaseUrl.length - 1)
        : apiBaseUrl;
    final parsed = Uri.parse('$base/$path');
    if (parsed.scheme != 'https') {
      throw const FormatException('Hosted API requires HTTPS.');
    }
    return parsed;
  }

  void _requireEndpoint() {
    if (localCommands) {
      if (auth.app.options.projectId != 'demo-arenaflow') {
        throw const FormatException(
          'Live scoring requires the local demo server.',
        );
      }
      return;
    }
    if (!hostedCommandsEnabled || auth.app.options.projectId == 'demo-arenaflow') {
      throw const FormatException(
        'Live commands require a configured hosted API.',
      );
    }
  }

  Future<Map<String, String>> _authHeaders(String idToken) async {
    final headers = <String, String>{'Authorization': 'Bearer $idToken'};
    if (!localCommands) {
      final appCheckToken = await FirebaseAppCheck.instance
          .getToken()
          .timeout(const Duration(seconds: 10));
      if (appCheckToken != null && appCheckToken.isNotEmpty) {
        headers['X-Firebase-AppCheck'] = appCheckToken;
      }
    }
    return headers;
  }

  final _pending = <String, String>{};
  final _random = Random.secure();
  @override
  Future<Fields> get(String path) async {
    _requireEndpoint();
    final user = auth.currentUser;
    if (user == null || user.uid != uid) {
      throw CommandFailure('session_changed');
    }
    final token = await user.getIdToken().timeout(const Duration(seconds: 10));
    if (token == null || token.isEmpty) throw CommandFailure('unauthenticated');
    final uri = _buildUri(path);
    final headers = await _authHeaders(token);
    final response = await http
        .get(uri, headers: headers)
        .timeout(const Duration(seconds: 15));
    _checkSession();
    final data = jsonDecode(response.body) as Fields;
    if (response.statusCode != 200) {
      throw CommandFailure(data['error']);
    }
    return data;
  }

  @override
  Future<Fields?> lookupOperation(Sport sport, String key) async {
    final saved = await get('${sport.root}/operations/$key');
    if (saved['state'] == 'unknown') return null;
    if (saved['state'] != 'committed' || saved['result'] is! Fields) {
      throw CommandFailure('invalid_receipt');
    }
    return saved;
  }

  @override
  Future<Fields> send(
    String path,
    Fields body, {
    bool patch = false,
    bool put = false,
    bool emptyBody = false,
  }) async {
    _requireEndpoint();
    final user = auth.currentUser;
    if (user == null || user.uid != uid) {
      throw CommandFailure('session_changed');
    }
    final token = await user.getIdToken().timeout(const Duration(seconds: 10));
    if (token == null || token.isEmpty) throw CommandFailure('unauthenticated');
    final uri = _buildUri(path);
    final authHeaders = await _authHeaders(token);
    final payload = emptyBody ? '' : jsonEncode(body);
    final store = await SharedPreferences.getInstance();
    final signature =
        'operation.$uid.${sha256.convert(utf8.encode('$put $patch $emptyBody $path $payload'))}';
    final key = _pending.putIfAbsent(
      signature,
      () =>
          store.getString(signature) ??
          List.generate(
            16,
            (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0'),
          ).join(),
    );
    final recovering = store.containsKey(signature);
    if (!recovering && !await store.setString(signature, key)) {
      throw const FormatException('Could not save retry key.');
    }
    final headers = <String, String>{
      ...authHeaders,
      'Idempotency-Key': key,
      if (!emptyBody) 'Content-Type': 'application/json',
    };
    final canLookup =
        !path.endsWith("/correctionPreview") &&
        recovering &&
        (path.contains('/registrations') ||
            path.endsWith('/draw') ||
            path.endsWith('/publishBracket') ||
            path.contains('/matches/'));
    if (canLookup) {
      try {
        final saved = await lookupOperation(
          Sport.values.byName(path.split('/')[1]),
          key,
        );
        if (saved != null) {
          await store.remove(signature);
          _pending.remove(signature);
          _checkSession();
          return saved['result'] as Fields;
        }
      } on CommandFailure catch (e) {
        if (e.denied) {
          await store.remove(signature);
          _pending.remove(signature);
        }
        rethrow;
      }
    }
    _checkSession();
    final response =
        await (put
                ? http.put(uri, headers: headers, body: payload)
                : patch
                ? http.patch(uri, headers: headers, body: payload)
                : http.post(
                    uri,
                    headers: headers,
                    body: emptyBody ? null : payload,
                  ))
            .timeout(const Duration(seconds: 20));
    _checkSession();
    final data = jsonDecode(response.body) as Fields;
    if (response.statusCode < 500 &&
        response.statusCode != 408 &&
        response.statusCode != 429) {
      await store.remove(signature);
      _pending.remove(signature);
    }
    if (response.statusCode != 200) {
      throw CommandFailure(data['error']);
    }
    return data;
  }
}

String commandMessage(Object? code) => switch (code) {
  'unauthenticated' ||
  'session_changed' => 'Your session changed. Sign in again.',
  'bracket_not_published' => 'Publish the bracket before starting play.',
  'fixture_not_published' =>
    'This fixture is unavailable. Contact the organizer.',
  'event_history_inconsistent' ||
  'projection_inconsistent' ||
  'private_play_history' => 'Match records need organizer review.',
  'stale_preview' =>
    'The match or next fixture changed. Refresh and preview again.',
  'correction_too_large' =>
    'This change affects too many records. Contact the organizer.',
  'key_reused' => 'This action has changed. Refresh before submitting again.',
  'deadline' => 'Registration has ended.',
  'full' => 'All places have been taken.',
  'duplicate' => 'You already have a team in this tournament.',
  'inconsistent' => 'Tournament records need organizer review.',
  'goalkeeper' => 'Start exactly one goalkeeper.',
  'invalid_selection' => 'Check your squad and assignments.',
  'jersey_taken' => 'This jersey number is already assigned.',
  'team_full' => 'Your team has reached the 30-player limit.',
  'inactive_player' => 'This player is no longer active.',
  'stale' => 'This record changed. Reopen it to load the latest version.',
  'forbidden' ||
  'unverified' => 'You no longer have permission for this action.',
  'scorer_required' => 'Only the assigned scorer can perform this action.',
  'invalid_scorer' => 'That user account cannot be assigned as a scorer.',
  'invalid_deadline' =>
    'Registration must close in the future before play starts.',
  'bowling_capacity' => 'Increase the bowling limit or reduce the overs.',
  'transition' ||
  'frozen' => 'This tournament can no longer be changed that way.',
  'draw_unavailable' =>
    'Close registration with at least two confirmed teams first.',
  'invalid_draw' || 'invalid_registrations' =>
    'Registrations are incomplete for generating a draw.',
  'already_published' => 'This bracket has already been published.',
  'schedule_conflict' =>
    'That time overlaps another match on the same playing area or for one of the teams.',
  'dependency_conflict' =>
    'Schedule matches after their predecessor finishes and before their successor starts.',
  'schedule_locked' => 'Schedule cannot change after play begins.',
  'invalid_schedule' => 'Choose a valid playing area and end time after start.',
  'not_ready' => 'Both opponents must be known before starting.',
  'not_scheduled' => 'Schedule this match before starting.',
  'scoring_unavailable' =>
    'Official scoring is not yet available for this sport.',
  'invalid_outcome' ||
  'unresolved_tie' => 'Match result is incomplete or tied.',
  'downstream_started' =>
    'Cannot change this result after the next match has started.',
  'scoring_not_started' =>
    'Start this match before scoring. If play was interrupted, refresh its status.',
  'lineup_required' => 'Confirm the starting lineup before scoring.',
  'player_not_eligible' => 'That player is not eligible for this action.',
  'period_closed' => 'This action is not allowed in the current match phase.',
  'invalid_action' => 'Check the selected team, player and match details.',
  'invalid_correction' =>
    'Cannot undo this event because a later event depends on it.',
  'match_not_complete' =>
    'Finish the match before finalizing the official result.',
  'commentary_invalid' =>
    'Choose an active event and enter a note of 2–240 characters.',
  'roster_inconsistent' => 'Roster data needs review before editing.',
  'maintenance_paused' =>
    'Changes are temporarily paused for maintenance. Please try again shortly.',
  'tournament_paused' =>
    'This tournament is temporarily paused for organizer review.',
  'invalid_fields' ||
  'invalid_settings' => 'Check your fields and sport settings.',
  _ => 'Could not confirm this change. Check your connection and retry.',
};
