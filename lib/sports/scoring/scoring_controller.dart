import 'dart:async';
import '../commands.dart';
import 'package:flutter/foundation.dart';
import '../domain.dart';
import '../repository.dart';

class ScoringController extends ChangeNotifier {
  final SportsRepository repo;
  final String matchId;
  ScoringController(
    this.repo,
    this.matchId, {
    Stream<Fields?>? assignment,
    Stream<Fields?>? fixture,
  }) {
    final client = repo.commands;
    if (client is LocalCommands) {
      assignment ??= repo.myAssignment(matchId);
      fixture ??= repo.publicFixture(matchId);
      _session = client.auth.authStateChanges().listen((user) {
        if (user?.uid != repo.uid) _deny();
      });
    }
    _assignment = assignment?.listen((grant) {
      if (grant?['active'] != true ||
          grant?['uid'] != repo.uid ||
          grant?['matchId'] != matchId ||
          grant?['sport'] != repo.sport.name) {
        _deny();
      }
    }, onError: (Object _) => _deny());
    _fixture = fixture?.listen((row) {
      if (row == null) {
        _deny();
        return;
      }
      if (row['cached'] == true || _disposed || permissionLost) return;
      _observedVersion = row['version'] as int? ?? 0;
      if (state != null && _observedVersion > version) {
        if (loading || busy) {
          _pendingRefresh = true;
        } else {
          unawaited(load());
        }
      }
    }, onError: (Object _) => _deny());
  }

  StreamSubscription<dynamic>? _assignment, _session, _fixture;
  bool _disposed = false;
  bool _pendingRefresh = false;
  int _observedVersion = 0;
  int _generation = 0;
  void _stop() {
    _assignment?.cancel();
    _session?.cancel();
    _fixture?.cancel();
  }

  @override
  void dispose() {
    _disposed = true;
    _generation++;
    _pendingRefresh = false;
    _stop();
    super.dispose();
  }

  void _deny() {
    if (_disposed || permissionLost) return;
    _generation++;
    _pendingRefresh = false;
    _stop();
    permissionLost = true;
    state = null;
    busy = false;
    loading = false;
    message = null;
    error =
        'Scoring access ended. Return to the match to check your assignment.';
    notifyListeners();
  }

  DateTime? lastSync;
  String? get syncStatus {
    final t = lastSync;
    if (t == null) return null;
    final hh = t.hour.toString().padLeft(2, '0');
    final mm = t.minute.toString().padLeft(2, '0');
    return 'Synced $hh:$mm';
  }

  Future<bool> _refresh([int remaining = 2]) async {
    final gen = _generation;
    final next = await repo.getScoringState(matchId);
    if (_disposed || permissionLost || gen != _generation) return false;
    if (next['isScorer'] != true) {
      _deny();
      return false;
    }
    if ((next['version'] as int) < _observedVersion) {
      if (remaining > 0) return _refresh(remaining - 1);
      state = null;
      error = 'The match changed while loading. Refresh to continue.';
      return false;
    }
    lastSync = DateTime.now();
    state = next;
    return true;
  }

  Fields? state;
  bool loading = true;
  bool busy = false;
  bool permissionLost = false;
  String? error;
  String? message;

  int get version => (state?['version'] as int?) ?? 1;
  int get eventSeq => (state?['eventSeq'] as int?) ?? 0;
  Fields get scoringState => (state?['scoringState'] as Fields?) ?? const {};
  Fields get projection => (state?['projection'] as Fields?) ?? const {};
  Fields get config => (state?['config'] as Fields?) ?? const {};
  Fields get home => (state?['home'] as Fields?) ?? const {};
  Fields get away => (state?['away'] as Fields?) ?? const {};
  List<Fields> get recentEvents =>
      ((state?['recentEvents'] as List?) ?? const []).cast<Fields>();
  bool get isReadyToFinalize => projection['readyToFinalize'] == true;
  String get matchStatus => (state?['status'] as String?) ?? 'inProgress';

  Future<void> load() async {
    if (_disposed || permissionLost || busy || _fetching) {
      if (!_disposed && !permissionLost && (busy || _fetching)) {
        _pendingRefresh = true;
      }
      return;
    }
    _fetching = true;
    loading = true;
    error = null;
    _pendingRefresh = false;
    final gen = _generation;
    notifyListeners();
    var followUp = false;
    try {
      final ok = await _refresh();
      followUp = ok && _pendingRefresh;
    } on CommandFailure catch (e) {
      if (gen != _generation) return;
      if (e.denied) {
        _deny();
      } else {
        error = e.message;
        state = null;
      }
    } catch (_) {
      if (gen != _generation) return;
      state = null;
      error = 'Unable to load match state. Check your connection and retry.';
    } finally {
      loading = false;
      _fetching = false;
      _pendingRefresh = false;
      if (!_disposed && !permissionLost && gen == _generation) notifyListeners();
    }
    if (followUp && !_disposed && !permissionLost && gen == _generation) {
      await load();
    }
  }

  bool _fetching = false;

  Future<bool> _execute(
    Future<Fields> Function(int currentVersion) action, {
    String? successText,
  }) async {
    if (_disposed ||
        busy ||
        loading ||
        state == null ||
        permissionLost ||
        matchStatus != 'inProgress') {
      return false;
    }
    busy = true;
    error = null;
    message = null;
    notifyListeners();
    var committed = false;
    try {
      await action(version);
      committed = true;
      if (_disposed || permissionLost || !await _refresh()) return false;
      message = successText;
      return true;
    } on CommandFailure catch (e) {
      if (e.denied) {
        _deny();
        return false;
      }
      error = e.message;
      if (committed) {
        state = null;
      }
      if (e.code == 'stale' || e.code == 'scoring_not_started') {
        try {
          if (await _refresh()) {
            error = 'Match changed. Refreshed to the latest score.';
          }
        } on CommandFailure catch (refreshError) {
          if (refreshError.denied) _deny();
          state = null;
        } catch (_) {
          state = null;
        }
      }
      return false;
    } on FormatException catch (e) {
      if (committed) state = null;
      error = e.message;
      return false;
    } catch (_) {
      state = null;
      error = committed
          ? 'Change saved. Refresh to load the latest score.'
          : 'Unable to confirm the change. Reload the score before retrying.';
      return false;
    } finally {
      busy = false;
      final drain = _pendingRefresh;
      _pendingRefresh = false;
      if (!_disposed && !permissionLost) {
        notifyListeners();
        if (drain && state != null && _observedVersion > version) {
          unawaited(load());
        }
      }
    }
  }

  Future<bool> sendEvent(Fields action, {String? label}) => _execute(
    (v) => repo.postScoringEvent(matchId, version: v, action: action),
    successText: label,
  );

  Future<bool> voidEvent(int seq, String reason) => _execute(
    (v) => repo.voidScoringEvent(matchId, seq: seq, version: v, reason: reason),
    successText: 'Undid event #$seq.',
  );

  Future<bool> amendEvent(int seq, String reason, Fields action) => _execute(
    (v) => repo.amendScoringEvent(
      matchId,
      seq: seq,
      version: v,
      reason: reason,
      action: action,
    ),
    successText: 'Amended event #$seq.',
  );

  Future<bool> addCommentary(int seq, String note) => _execute(
    (v) =>
        repo.postCommentary(matchId, version: v, eventSeq: seq, message: note),
    successText: 'Note saved.',
  );

  Future<bool> review(String reason) => _execute(
    (v) => repo.markReview(matchId, version: v, reason: reason),
    successText: 'Play paused. Only the event organizer can resume this match.',
  );

  Future<bool> finalize() => _execute(
    (v) => repo.finalizeMatch(matchId, version: v),
    successText: 'Match finalized.',
  );
}
