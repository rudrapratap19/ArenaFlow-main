import '../../models/organizer/organizer_application.dart';
import '../../services/firebase/firebase_service.dart';

class OrganizerRepository {
  final FirebaseService service;
  final String uid;
  OrganizerRepository(this.service, this.uid);
  String get email => service.currentUser?.email ?? '';
  Stream<OrganizerApplication?> watch() => service.firestore
      .collection('organizerApplications')
      .doc(uid)
      .snapshots(includeMetadataChanges: true)
      .where(
        (doc) => !doc.metadata.hasPendingWrites && !doc.metadata.isFromCache,
      )
      .map(
        (doc) => doc.exists ? OrganizerApplication.fromMap(doc.data()!) : null,
      );

  Future<void> submit(OrganizerForm input) async {
    final applications = service.firestore.collection('organizerApplications');
    await applications.doc(uid).set(input.toMap(applications.doc().id));
  }

  Future<void> withdraw(String id) async {
    final ref = service.firestore.collection('organizerApplications').doc(uid);
    await service.firestore.runTransaction((tx) async {
      final request = (await tx.get(ref)).data();
      if (request?['applicationId'] != id || request?['status'] != 'pending') {
        throw StateError('Application changed');
      }
      tx.update(ref, {'status': 'withdrawn'});
    });
  }
}
