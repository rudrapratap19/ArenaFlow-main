import 'package:cloud_firestore/cloud_firestore.dart';
import 'domain.dart';

Never _invalid() => throw const FormatException('Invalid bracket');
String _id(Object? value) =>
    value is String && RegExp(r'^[A-Za-z0-9_-]{1,128}$').hasMatch(value)
    ? value
    : _invalid();
int _positive(Object? value) => value is int && value > 0 ? value : _invalid();

sealed class DrawSlot {
  const DrawSlot();
  factory DrawSlot.parse(Fields data) => switch (data['kind']) {
    'winner' => WinnerSlot(_id(data['matchId'])),
    'team' => SeedSlot(_id(data['teamId']), _positive(data['seed'])),
    _ => _invalid(),
  };
}

final class SeedSlot extends DrawSlot {
  final String teamId;
  final int seed;
  const SeedSlot(this.teamId, this.seed);
}

final class WinnerSlot extends DrawSlot {
  final String matchId;
  const WinnerSlot(this.matchId);
}

class DrawMatch {
  final String id;
  final int round, position;
  final DrawSlot home, away;
  final ({String matchId, String side})? next;
  bool get ready => home is SeedSlot && away is SeedSlot;
  const DrawMatch._(
    this.id,
    this.round,
    this.position,
    this.home,
    this.away,
    this.next,
  );
}

// Decode the initial draw from backend fixture records only. Private registration
// and roster manifests are never needed on spectator devices.
class Bracket {
  final Sport sport;
  final String tournamentId;
  final int version;
  final List<DrawMatch> matches;
  const Bracket._(this.sport, this.tournamentId, this.version, this.matches);
  factory Bracket.parse(
    Sport sport,
    String tournamentId,
    int version,
    List<Fields> rows,
  ) {
    if (rows.isEmpty || rows.length > 15 || version < 1) _invalid();
    _id(tournamentId);
    final size = 1 << rows.length.bitLength;
    final byId = <String, DrawMatch>{};
    final positions = <(int, int)>{};
    final seeds = <int>{};
    final teams = <String>{};
    final links = <String>{};
    for (final row in rows) {
      if (row['sport'] != sport.name ||
          row['tournamentId'] != tournamentId ||
          row['bracketVersion'] != version ||
          row['rulesVersion'] != 1) {
        _invalid();
      }
      final id = _id(row['id']);
      final round = _positive(row['round']);
      final position = _positive(row['position']);
      if (round > 4 ||
          position > (size >> round) ||
          !positions.add((round, position)) ||
          byId.containsKey(id)) {
        _invalid();
      }
      final next = row['next'];
      if (next != null &&
          (next is! Fields || !const ['home', 'away'].contains(next['side']))) {
        _invalid();
      }
      final home = row['home'], away = row['away'];
      if (home is! Fields || away is! Fields) _invalid();
      final match = DrawMatch._(
        id,
        round,
        position,
        DrawSlot.parse(home),
        DrawSlot.parse(away),
        next == null
            ? null
            : (matchId: _id(next['matchId']), side: next['side'] as String),
      );
      if (row['status'] != (match.ready ? 'ready' : 'waiting')) _invalid();
      byId[id] = match;
    }
    final matches = byId.values.toList()
      ..sort(
        (a, b) => a.round == b.round
            ? a.position.compareTo(b.position)
            : a.round.compareTo(b.round),
      );
    for (final match in matches) {
      for (final (side, slot) in [('home', match.home), ('away', match.away)]) {
        switch (slot) {
          case SeedSlot():
            if (match.round > 2 ||
                (match.round == 2) !=
                    (slot.seed <= size - matches.length - 1) ||
                slot.seed > matches.length + 1 ||
                !seeds.add(slot.seed) ||
                !teams.add(slot.teamId)) {
              _invalid();
            }
          case WinnerSlot():
            final source = byId[slot.matchId];
            if (source == null ||
                source.round + 1 != match.round ||
                (source.position + 1) ~/ 2 != match.position ||
                source.position.isOdd != (side == 'home') ||
                source.next != (matchId: match.id, side: side) ||
                !links.add(slot.matchId)) {
              _invalid();
            }
        }
      }
    }
    if (links.length != matches.length - 1 ||
        matches.last.next != null ||
        teams.length != matches.length + 1) {
      _invalid();
    }
    return Bracket._(sport, tournamentId, version, List.unmodifiable(matches));
  }
}

DateTime? _parseTime(Object? value) {
  if (value == null) return null;
  if (value is Timestamp) return value.toDate().toUtc();
  if (value is DateTime) return value.toUtc();
  if (value is String) return DateTime.tryParse(value)?.toUtc();
  return null;
}

String roundLabel(int round, int totalRounds) => switch (totalRounds - round) {
  0 => 'Final',
  1 => 'Semifinal',
  2 => 'Quarterfinal',
  3 => 'Round of 16',
  _ => 'Round $round',
};

sealed class PublicSlot {
  const PublicSlot();
  factory PublicSlot.parse(Fields data) => switch (data['kind']) {
    'winner' => PublicWinnerSlot(_id(data['matchId'])),
    'team' => PublicSeedSlot(_positive(data['seed'])),
    _ => _invalid(),
  };
}

final class PublicSeedSlot extends PublicSlot {
  final int seed;
  const PublicSeedSlot(this.seed);
}

final class PublicWinnerSlot extends PublicSlot {
  final String matchId;
  const PublicWinnerSlot(this.matchId);
}

class LiveFixture {
  final String id;
  final Sport sport;
  final String tournamentId;
  final int bracketVersion;
  final int rulesVersion;
  final int round;
  final int position;
  final PublicSlot home;
  final PublicSlot away;
  final ({String matchId, String side})? next;
  final String status;
  final int version;
  final DateTime? scheduledTime;
  final DateTime? endsAt;
  final String? venue;
  final String? homeName;
  final String? awayName;
  final int? homeSeed;
  final int? awaySeed;
  final Score? score;
  final String? scoreSummary;
  final String? outcome;
  final String? winnerSide;
  final String? winnerName;
  final int resultRevision;
  final bool hasScorer;
  final String? scorerUid;
  final bool scheduleLocked;
  final int eventSeq;
  final String? periodLabel;
  final Fields? liveMeta;
  final bool scoringReady;

  bool get isFinal => next == null;
  bool get isScheduled => scheduledTime != null && endsAt != null;
  bool get isByeHome => round > 1 && home is PublicSeedSlot;
  bool get isByeAway => round > 1 && away is PublicSeedSlot;

  const LiveFixture._({
    required this.id,
    required this.sport,
    required this.tournamentId,
    required this.bracketVersion,
    required this.rulesVersion,
    required this.round,
    required this.position,
    required this.home,
    required this.away,
    required this.next,
    required this.status,
    required this.version,
    required this.scheduledTime,
    required this.endsAt,
    required this.venue,
    required this.homeName,
    required this.awayName,
    required this.homeSeed,
    required this.awaySeed,
    required this.score,
    required this.scoreSummary,
    required this.outcome,
    required this.winnerSide,
    required this.winnerName,
    required this.resultRevision,
    required this.hasScorer,
    required this.scorerUid,
    required this.scheduleLocked,
    required this.eventSeq,
    required this.periodLabel,
    required this.liveMeta,
    required this.scoringReady,
  });

  factory LiveFixture.parse(Sport sport, Fields row) {
    if (row['sport'] != sport.name ||
        row['rulesVersion'] != 1 ||
        row['schemaVersion'] != 2) {
      _invalid();
    }
    final status = row['status'];
    if (status is! String ||
        !const [
          'waiting',
          'ready',
          'inProgress',
          'finalized',
          'review',
        ].contains(status)) {
      _invalid();
    }
    final next = row['next'];
    if (next != null &&
        (next is! Fields || !const ['home', 'away'].contains(next['side']))) {
      _invalid();
    }
    final home = row['home'], away = row['away'];
    if (home is! Fields || away is! Fields) _invalid();
    final rawScore = row['score'];
    final score = rawScore is Fields ? sport.score(rawScore) : null;
    final winnerSide = row['winnerSide'];
    if (winnerSide != null &&
        winnerSide != 'home' &&
        winnerSide != 'away') {
      _invalid();
    }
    return LiveFixture._(
      id: _id(row['id']),
      sport: sport,
      tournamentId: _id(row['tournamentId']),
      bracketVersion: _positive(row['bracketVersion']),
      rulesVersion: _positive(row['rulesVersion']),
      round: _positive(row['round']),
      position: _positive(row['position']),
      home: PublicSlot.parse(home),
      away: PublicSlot.parse(away),
      next: next == null
          ? null
          : (matchId: _id(next['matchId']), side: next['side'] as String),
      status: status,
      version: _positive(row['version']),
      scheduledTime: _parseTime(row['scheduledTime']),
      endsAt: _parseTime(row['endsAt']),
      venue: row['venue'] as String?,
      homeName: row['homeName'] as String?,
      awayName: row['awayName'] as String?,
      homeSeed: row['homeSeed'] as int?,
      awaySeed: row['awaySeed'] as int?,
      score: score,
      scoreSummary: row['scoreSummary'] as String?,
      outcome: row['outcome'] as String?,
      winnerSide: winnerSide as String?,
      winnerName: row['winnerName'] as String?,
      resultRevision: (row['resultRevision'] as int?) ?? 0,
      hasScorer: row['hasScorer'] == true,
      scorerUid: row['scorerUid'] as String?,
      scheduleLocked: row['scheduleLocked'] == true,
      eventSeq: (row['eventSeq'] as int?) ?? 0,
      periodLabel: row['periodLabel'] as String?,
      liveMeta: row['liveMeta'] is Fields ? row['liveMeta'] as Fields : null,
      scoringReady: row['scoringReady'] == true,
    );
  }

  String slotLabel(
    bool isHome,
    Map<String, LiveFixture> byId,
    int totalRounds,
  ) {
    final name = isHome ? homeName : awayName;
    final seed = isHome ? homeSeed : awaySeed;
    final slot = isHome ? home : away;
    if (name != null) {
      return seed != null ? '#$seed $name' : name;
    }
    return switch (slot) {
      PublicSeedSlot(:final seed) => 'Seed #$seed',
      PublicWinnerSlot(:final matchId) => () {
        final src = byId[matchId];
        if (src == null) return 'TBD';
        return 'Winner of ${roundLabel(src.round, totalRounds)} ${src.position}';
      }(),
    };
  }
}

class LiveBracket {
  final Sport sport;
  final String tournamentId;
  final int version;
  final int totalRounds;
  final List<LiveFixture> fixtures;
  final Map<String, LiveFixture> byId;

  const LiveBracket._(
    this.sport,
    this.tournamentId,
    this.version,
    this.totalRounds,
    this.fixtures,
    this.byId,
  );

  List<LiveFixture> roundFixtures(int round) =>
      fixtures.where((f) => f.round == round).toList();

  List<LiveFixture> get scheduledFixtures =>
      fixtures.where((f) => f.isScheduled).toList()
        ..sort((a, b) => a.scheduledTime!.compareTo(b.scheduledTime!));

  List<LiveFixture> get unscheduledFixtures =>
      fixtures.where((f) => !f.isScheduled).toList();

  List<String> get byeNotes {
    final notes = <String>[];
    for (final f in fixtures) {
      if (f.isByeHome) {
        final label = f.homeName != null
            ? '#${f.homeSeed ?? ''} ${f.homeName}'.trim()
            : 'Seed #${(f.home as PublicSeedSlot).seed}';
        notes.add('$label · Bye to ${roundLabel(f.round, totalRounds)}');
      }
      if (f.isByeAway) {
        final label = f.awayName != null
            ? '#${f.awaySeed ?? ''} ${f.awayName}'.trim()
            : 'Seed #${(f.away as PublicSeedSlot).seed}';
        notes.add('$label · Bye to ${roundLabel(f.round, totalRounds)}');
      }
    }
    return notes;
  }

  factory LiveBracket.parse(
    Sport sport,
    String tournamentId,
    int version,
    List<Fields> rows, {
    int? expectedCount,
  }) {
    if (rows.isEmpty || rows.length > 15 || version < 1) _invalid();
    if (expectedCount != null && rows.length != expectedCount) _invalid();
    _id(tournamentId);
    final size = 1 << rows.length.bitLength;
    final rounds = size.bitLength - 1;
    final byId = <String, LiveFixture>{};
    final positions = <(int, int)>{};
    final links = <String>{};
    for (final row in rows) {
      final f = LiveFixture.parse(sport, row);
      if (f.tournamentId != tournamentId || f.bracketVersion != version) {
        _invalid();
      }
      if (f.round > rounds ||
          f.position > (size >> f.round) ||
          !positions.add((f.round, f.position)) ||
          byId.containsKey(f.id)) {
        _invalid();
      }
      byId[f.id] = f;
    }
    final fixtures = byId.values.toList()
      ..sort(
        (a, b) => a.round == b.round
            ? a.position.compareTo(b.position)
            : a.round.compareTo(b.round),
      );
    for (final f in fixtures) {
      for (final (side, slot) in [('home', f.home), ('away', f.away)]) {
        if (slot is PublicWinnerSlot) {
          final src = byId[slot.matchId];
          if (src == null ||
              src.round + 1 != f.round ||
              src.next != (matchId: f.id, side: side) ||
              !links.add(slot.matchId)) {
            _invalid();
          }
        }
      }
    }
    if (links.length != fixtures.length - 1 || fixtures.last.next != null) {
      _invalid();
    }
    return LiveBracket._(
      sport,
      tournamentId,
      version,
      rounds,
      List.unmodifiable(fixtures),
      Map.unmodifiable(byId),
    );
  }
}
