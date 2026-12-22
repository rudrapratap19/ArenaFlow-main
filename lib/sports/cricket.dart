part of 'domain.dart';

final class CricketSettings extends Settings {
  @override
  Sport get sport => Sport.cricket;
  @override
  final int side;
  final int overs;
  final int bowlerOvers;
  final String tieBreak;
  CricketSettings._(this.side, this.overs, this.bowlerOvers, this.tieBreak);
  @override
  Fields toMap() => {
    'side': side,
    'overs': overs,
    'bowlerOvers': bowlerOvers,
    'tieBreak': tieBreak,
  };
}

final class CricketScore extends Score {
  @override
  Sport get sport => Sport.cricket;
  final int innings, runs, wickets, legalBalls, target;
  CricketScore._(
    this.innings,
    this.runs,
    this.wickets,
    this.legalBalls,
    this.target,
  );
  factory CricketScore.parse(Fields data) {
    if (data.length != 5 ||
        const [
          "innings",
          "runs",
          "wickets",
          "legalBalls",
          "target",
        ].any((k) => data[k] is! int || data[k] < 0) ||
        ![1, 2].contains(data['innings']) ||
        data['wickets'] > 10 ||
        data['legalBalls'] > 120) {
      throw const FormatException('Invalid cricket score');
    }
    return CricketScore._(
      data['innings'],
      data['runs'],
      data['wickets'],
      data['legalBalls'],
      data['target'],
    );
  }
  @override
  String get summary =>
      "Innings $innings | $runs/$wickets in ${legalBalls ~/ 6}.${legalBalls % 6} overs${target > 0 ? '\nTarget $target' : ''}";
  @override
  Fields toMap() => {
    'innings': innings,
    'runs': runs,
    'wickets': wickets,
    'legalBalls': legalBalls,
    'target': target,
  };
}
