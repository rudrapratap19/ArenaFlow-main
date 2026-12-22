library;

part 'football.dart';
part 'cricket.dart';
part 'basketball.dart';
part 'volleyball.dart';

typedef Fields = Map<String, dynamic>;

enum Sport {
  football(
    'Football',
    ["Goalkeeper", "Defender", "Midfielder", "Forward"],
    {
      "side": [5, 7, 9, 11],
      "squad": [12, 16, 20],
      "halfMinutes": [15, 20, 30, 45],
      "tieBreak": ["Penalties", "Extra time then penalties"],
    },
    ["goals", "assists", "yellowCards", "redCards"],
  ),
  cricket(
    'Cricket',
    ["Batter", "Bowler", "All-rounder", "Wicketkeeper"],
    {
      "side": [11, 8, 6],
      "overs": [5, 10, 20],
      "bowlerOvers": [1, 2, 4],
      "tieBreak": ["Super Over"],
    },
    ["runs", "balls", "wickets", "extras"],
  ),
  basketball(
    'Basketball',
    ["Guard", "Forward", "Center"],
    {
      "side": [5],
      "quarterMinutes": [10, 8, 12],
      "overtimeMinutes": [5, 3],
      "foulLimit": [5, 6],
      "timeouts": [3, 5],
    },
    ["points", "rebounds", "assists", "fouls"],
  ),
  volleyball(
    'Volleyball',
    ["Setter", "Outside hitter", "Opposite", "Middle blocker", "Libero"],
    {
      "side": [6],
      "bestOf": [3, 5],
      "setTarget": [25, 21],
      "decider": [15, 11],
      "margin": [2, 1],
    },
    ["aces", "kills", "blocks", "errors"],
  );

  const Sport(this.label, this.roles, this.options, this.metrics);
  final String label;
  final List<String> roles, metrics;
  final Map<String, List<Object>> options;
  String get root => 'sports/$name';
  Fields get defaults => {
    for (final e in options.entries) e.key: e.value.first,
  };
  Settings settings(Fields data) {
    if (data.length != options.length ||
        options.entries.any(
          (e) =>
              !e.value.contains(data[e.key]) ||
              data[e.key].runtimeType != e.value.first.runtimeType,
        )) {
      throw const FormatException('Unsupported format');
    }
    return switch (this) {
      football => FootballSettings._(
        data['side'],
        data['squad'],
        data['halfMinutes'],
        data['tieBreak'],
      ),
      cricket => CricketSettings._(
        data['side'],
        data['overs'],
        data['bowlerOvers'],
        data['tieBreak'],
      ),
      basketball => BasketballSettings._(
        data['side'],
        data['quarterMinutes'],
        data['overtimeMinutes'],
        data['foulLimit'],
        data['timeouts'],
      ),
      volleyball => VolleyballSettings._(
        data['side'],
        data['bestOf'],
        data['setTarget'],
        data['decider'],
        data['margin'],
      ),
    };
  }

  Score score(Fields data) => switch (this) {
    football => FootballScore.parse(data),
    cricket => CricketScore.parse(data),
    basketball => BasketballScore.parse(data),
    volleyball => VolleyballScore.parse(data),
  };
  Map<String, int> stats(Fields data) {
    if (data.length != metrics.length ||
        metrics.any((k) => data[k] is! int || data[k] < 0)) {
      throw const FormatException('Invalid totals');
    }
    return Map.unmodifiable(data.cast<String, int>());
  }
}

sealed class Settings {
  Sport get sport;
  int get side;
  Fields toMap();
  bool accepts(Team team) =>
      team.sport == sport && team.count >= side && team.count <= 30;
}

class Team {
  final Sport sport;
  final String id, name;
  final int count;
  const Team(this.sport, this.id, this.name, this.count);
}

class Player {
  final Sport sport;
  final String name, role;
  final int jersey;
  Player(this.sport, this.name, this.role, this.jersey) {
    if (name.trim().length < 2 ||
        name.length > 80 ||
        !sport.roles.contains(role) ||
        jersey < 1 ||
        jersey > 99) {
      throw const FormatException('Invalid player');
    }
  }
  Fields toMap() => {
    'sport': sport.name,
    'schemaVersion': 2,
    'displayName': name.trim(),
    'jerseyNumber': jersey,
    'role': role,
    'status': 'active',
  };
}

sealed class Score {
  Sport get sport;
  String get summary;
  Fields toMap();
}

class MatchResult {
  final Score score;
  final String winnerId, outcome;
  final int version;
  MatchResult(this.score, this.winnerId, this.outcome, this.version) {
    if (version < 1 || winnerId.trim().isEmpty || outcome.trim().isEmpty) {
      throw const FormatException('Incomplete result');
    }
  }
  Fields toMap() => {
    'sport': score.sport.name,
    'score': score.toMap(),
    'winnerId': winnerId,
    'outcome': outcome,
    'version': version,
  };
}
