import 'dart:async';
import 'package:flutter/widgets.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:intl/intl.dart';
import 'domain.dart';

// Supported zones have no seasonal transitions during the scheduling window.
// A wall value uses UTC components to avoid applying the phone's own offset.
const zones = {
  'Asia/Kolkata': 330,
  'UTC': 0,
  'Asia/Dubai': 240,
  'Asia/Singapore': 480,
};
DateTime wall(DateTime instant, String zone) =>
    instant.toUtc().add(Duration(minutes: zones[zone]!));
DateTime instant(DateTime wallTime, String zone) =>
    wallTime.subtract(Duration(minutes: zones[zone]!));
String clock(DateTime value) => DateFormat('d MMM yyyy, HH:mm').format(value);
String when(Fields event, String field) =>
    clock(wall((event[field] as Timestamp).toDate(), event['timeZone']));
String registrationStatus(Fields event) =>
    event['status'] == 'open' &&
        !(event['registrationDeadline'] as Timestamp).toDate().isAfter(
          DateTime.now(),
        )
    ? 'closed'
    : event['status'];
String schedule(Fields event) {
  final status = registrationStatus(event);
  return '${event['venue']} • ${event['timeZone']}\nStarts ${when(event, 'startsAt')}\nRegistration deadline ${when(event, 'registrationDeadline')}\n$status • ${event['confirmedCount']}/${event['capacity']} teams • Free';
}

// Update an open screen at the deadline even when Firestore has no new snapshot.
class DeadlineView extends StatefulWidget {
  final Fields data;
  final WidgetBuilder builder;
  const DeadlineView(this.data, this.builder, {super.key});
  @override
  State<DeadlineView> createState() => _DeadlineState();
}

class _DeadlineState extends State<DeadlineView> {
  Timer? timer;
  void scheduleRefresh() {
    timer?.cancel();
    if (widget.data['status'] != 'open') return;
    final remaining = (widget.data['registrationDeadline'] as Timestamp)
        .toDate()
        .difference(DateTime.now());
    if (remaining > Duration.zero) {
      timer = Timer(remaining + const Duration(milliseconds: 5), () {
        if (mounted) setState(scheduleRefresh);
      });
    }
  }

  @override
  void initState() {
    super.initState();
    scheduleRefresh();
  }

  @override
  void didUpdateWidget(DeadlineView oldWidget) {
    super.didUpdateWidget(oldWidget);
    scheduleRefresh();
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.builder(context);
}
