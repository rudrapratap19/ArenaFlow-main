import 'package:arenaflow/sports/scoring/cricket_scoring.dart';
import 'dart:async';
import 'package:arenaflow/sports/commands.dart';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/repository.dart';
import 'package:arenaflow/sports/scoring/scoring_controller.dart';
import 'package:flutter_test/flutter_test.dart';

class _Repo extends Fake implements SportsRepository {
  @override
  final Sport sport;
  _Repo(this.sport);
  @override
  String get uid => 'ref';
  @override
  final commands = _Client();
  int version = 1;
  int sent = 0;
  String status = 'inProgress';
  bool assigned = true;
  Completer<Fields>? pending;
  Object? error;
  @override
  Future<Fields> getScoringState(String matchId) async {
    if (pending != null) return pending!.future;
    return {
      'version': version,
      'isScorer': assigned,
      'status': status,
      'home': {'name': 'Private team'},
    };
  }

  @override
  Future<Fields> postScoringEvent(
    String matchId, {
    required int version,
    required Fields action,
  }) async {
    sent++;
    if (error != null) throw error!;
    this.version++;
    return {'version': this.version};
  }
}

class _Client extends Fake implements CommandClient {}

void main() {
  test(
    'Cricket recent actions use readable names and omit internal fields',
    () {
      expect(cricketEventLabel({'kind': 'startMatch'}), 'Match started');
      expect(
        cricketEventLabel({'kind': 'delivery', 'extra': 'none', 'runs': 1}),
        'Ball · 1 run',
      );
      expect(
        cricketEventLabel({
          'kind': 'delivery',
          'extra': 'noBall',
          'runs': 2,
          'wicket': {},
        }),
        'No ball · +2 runs · Wicket',
      );
    },
  );
  for (final sport in Sport.values) {
    test(
      '$sport revocation removes private data and blocks mutations',
      () async {
        final repo = _Repo(sport);
        final grants = StreamController<Fields?>.broadcast(sync: true);
        final c = ScoringController(repo, 'match', assignment: grants.stream);
        await c.load();
        expect(c.home['name'], 'Private team');
        grants.add({'active': false});
        expect(c.state, isNull);
        expect(c.permissionLost, isTrue);
        expect(await c.sendEvent({}), isFalse);
        expect(repo.sent, 0);
        expect(grants.hasListener, isFalse);
        c.dispose();
        await grants.close();
      },
    );
    test('$sport revocation during load discards the response', () async {
      final repo = _Repo(sport)..pending = Completer<Fields>();
      final grants = StreamController<Fields?>.broadcast(sync: true);
      final c = ScoringController(repo, 'match', assignment: grants.stream);
      final loading = c.load();
      grants.add(null);
      repo.pending!.complete({'version': 1, 'isScorer': true});
      await loading;
      expect(c.state, isNull);
      c.dispose();
      await grants.close();
    });
    test(
      '$sport review freezes actions and resume refreshes version',
      () async {
        final repo = _Repo(sport);
        final fixtures = StreamController<Fields?>.broadcast(sync: true);
        final c = ScoringController(repo, 'match', fixture: fixtures.stream);
        await c.load();
        repo.status = 'review';
        repo.version = 2;
        fixtures.add({'version': 2});
        await Future<void>.delayed(Duration.zero);
        expect(await c.sendEvent({}), isFalse);
        expect(c.matchStatus, 'review');
        repo.status = 'inProgress';
        repo.version = 3;
        fixtures.add({'version': 3});
        await Future<void>.delayed(Duration.zero);
        expect(await c.sendEvent({}), isTrue);
        expect(repo.sent, 1);
        expect(c.version, 4);
        c.dispose();
        await fixtures.close();
      },
    );
    test('$sport interrupted requests never silently duplicate', () async {
      final repo = _Repo(sport)..error = TimeoutException('lost');
      final c = ScoringController(repo, 'match');
      await c.load();
      expect(await c.sendEvent({}), isFalse);
      expect(await c.sendEvent({}), isFalse);
      expect(repo.sent, 1);
      expect(c.state, isNull);
      c.dispose();
    });
  }
  test('disposing while loading drops late completion', () async {
    final repo = _Repo(Sport.cricket)..pending = Completer<Fields>();
    final c = ScoringController(repo, 'match');
    final loading = c.load();
    c.dispose();
    repo.pending!.complete({'version': 1, 'isScorer': true});
    await loading;
    expect(c.state, isNull);
  });
  test('stale retry rechecks scorer role', () async {
    final repo = _Repo(Sport.football);
    final c = ScoringController(repo, 'match');
    await c.load();
    repo.error = CommandFailure('stale');
    repo.assigned = false;
    expect(await c.sendEvent({}), isFalse);
    expect(c.permissionLost, isTrue);
    expect(c.state, isNull);
    c.dispose();
  });
}
