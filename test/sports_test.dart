import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/data/models/auth/user_model.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const examples = <String, Fields>{
    "football": {
      "homeGoals": 2,
      "awayGoals": 2,
      "half": 2,
      "minutes": 90,
      "homePenalties": 4,
      "awayPenalties": 3,
    },
    "cricket": {
      "innings": 2,
      "runs": 82,
      "wickets": 4,
      "legalBalls": 29,
      "target": 83,
    },
    "basketball": {
      "period": 3,
      "secondsLeft": 305,
      "homePoints": 53,
      "awayPoints": 50,
      "homeFouls": 2,
      "awayFouls": 3,
    },
    "volleyball": {
      "homeSets": 2,
      "awaySets": 1,
      "homePoints": 26,
      "awayPoints": 24,
      "servingSide": 1,
    },
  };
  for (final s in Sport.values) {
    test('$s settings round trip and boundaries', () {
      final config = s.settings(s.defaults);
      expect(config.toMap(), s.defaults);
      expect(config.accepts(Team(s, 'id', 'Team', config.side)), isTrue);
      expect(config.accepts(Team(s, 'id', 'Team', config.side - 1)), isFalse);
      expect(
        () => s.settings({...s.defaults, 'side': 0}),
        throwsFormatException,
      );
      expect(
        () => s.settings({...s.defaults, 'extra': true}),
        throwsFormatException,
      );
    });
    test('$s player and totals', () {
      for (final role in s.roles) {
        expect(Player(s, 'Alex', role, 1).toMap()['sport'], s.name);
      }
      expect(() => Player(s, 'Alex', 'Invalid', 1), throwsFormatException);
      expect(
        () => Player(s, 'Alex', s.roles.first, 100),
        throwsFormatException,
      );
      expect(
        s.stats({for (final k in s.metrics) k: 1}).length,
        s.metrics.length,
      );
      expect(() => s.stats({'other': 0}), throwsFormatException);
    });
    test('$s score preview', () {
      final sample = examples[s.name]!;
      final score = s.score(sample);
      expect(score.toMap(), sample);
      expect(
        score.summary,
        contains(['on penalties', '4.5 overs', '5:05', 'Sets 2 - 1'][s.index]),
      );
      expect(
        () => s.score({...sample, sample.keys.first: -1}),
        throwsFormatException,
      );
      expect(() => s.score({...sample, 'foreign': 2}), throwsFormatException);
    });
    for (final other in Sport.values.where((o) => o != s)) {
      test('$s rejects $other with same document id', () {
        expect(
          s.settings(s.defaults).accepts(Team(other, 'id', 'Team', 11)),
          isFalse,
        );
        expect(() => s.settings(other.defaults), throwsFormatException);
        expect(() => s.score(examples[other.name]!), throwsFormatException);
      });
    }
  }
  test('partial revocation changes session key', () {
    const data = {
      'displayName': 'Alex',
      'schemaVersion': 2,
      'accountStatus': 'active',
      'role': 'organizer',
    };
    final before = UserModel.fromMap('uid', {
      ...data,
      'approvedSports': ['football', 'cricket'],
    });
    final after = UserModel.fromMap('uid', {
      ...data,
      'approvedSports': ['football'],
    });
    expect(before, isNot(after));
    expect(UserModel.fromMap('uid', data), after);
  });
}
