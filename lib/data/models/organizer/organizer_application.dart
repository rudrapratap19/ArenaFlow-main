import 'package:cloud_firestore/cloud_firestore.dart';

enum ReviewStatus { pending, approved, rejected, withdrawn, revoked }

class OrganizerApplication {
  final String id;
  final String organization;
  final ReviewStatus status;
  final DateTime submitted;
  final String? reason;
  OrganizerApplication.fromMap(Map<String, dynamic> data)
    : id = data['applicationId'] as String,
      organization = data['organizationName'] as String,
      status = ReviewStatus.values.byName(data['status'] as String),
      submitted = (data['submittedAt'] as Timestamp).toDate(),
      reason = data['rejectionReason'] as String?;

  bool get canReapply =>
      status == ReviewStatus.rejected || status == ReviewStatus.withdrawn;
}

class OrganizerForm {
  static const categories = [
    'College or university',
    'School',
    'Sports academy',
    'Sports club',
    'Independent organizer',
    'Community group',
    'Other',
  ];
  static String? validate(String? value, int min, int max) {
    final length = value?.trim().length ?? 0;
    return length < min || length > max
        ? 'Enter $min to $max characters'
        : null;
  }

  final String organization, city, category, experience, reason;
  final bool accepted;
  final Set<String> requestedSports;
  const OrganizerForm({
    required this.organization,
    required this.city,
    required this.category,
    required this.experience,
    required this.reason,
    required this.accepted,
    required this.requestedSports,
  });
  Map<String, dynamic> toMap(String id) {
    if (!accepted ||
        requestedSports.isEmpty ||
        !const {
          'football',
          'cricket',
          'basketball',
          'volleyball',
        }.containsAll(requestedSports) ||
        !categories.contains(category) ||
        validate(organization, 2, 100) != null ||
        validate(city, 2, 80) != null ||
        validate(reason, 20, 500) != null ||
        validate(experience, 0, 500) != null) {
      throw const FormatException('Incomplete organizer request');
    }
    return {
      'applicationId': id,
      'organizationName': organization.trim(),
      'city': city.trim(),
      'organizationType': category,
      'requestedSports': requestedSports.toList(),
      'experience': experience.trim(),
      'reason': reason.trim(),
      'status': 'pending',
      'termsVersion': 1,
      'termsAcceptedAt': FieldValue.serverTimestamp(),
      'submittedAt': FieldValue.serverTimestamp(),
    };
  }
}
