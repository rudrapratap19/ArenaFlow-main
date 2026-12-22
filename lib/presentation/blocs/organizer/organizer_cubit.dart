import 'dart:async';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../../../data/models/organizer/organizer_application.dart';
import '../../../data/repositories/organizer/organizer_repository.dart';

class OrganizerState {
  final OrganizerApplication? application;
  final bool loading, busy;
  final String? error;
  const OrganizerState({
    this.application,
    this.loading = false,
    this.busy = false,
    this.error,
  });
}

class OrganizerCubit extends Cubit<OrganizerState> {
  final OrganizerRepository repository;
  StreamSubscription<OrganizerApplication?>? _watch;
  OrganizerCubit(this.repository) : super(const OrganizerState(loading: true)) {
    reload();
  }
  void reload() {
    _watch?.cancel();
    emit(const OrganizerState(loading: true));
    _watch = repository.watch().listen(
      (data) => emit(OrganizerState(application: data)),
      onError: (Object _) => emit(
        const OrganizerState(
          error: 'Unable to load your application. Check your connection.',
          loading: true,
        ),
      ),
    );
  }

  Future<void> submit(OrganizerForm form) =>
      _run(() => repository.submit(form));
  Future<void> withdraw(String id) => _run(() => repository.withdraw(id));
  Future<void> _run(Future<void> Function() action) async {
    if (state.busy || state.loading) return;
    emit(OrganizerState(application: state.application, busy: true));
    try {
      await action();
    } catch (_) {
      if (!isClosed) {
        emit(
          OrganizerState(
            application: state.application,
            error:
                'Could not save the request. Check your access and try again.',
          ),
        );
      }
    }
  }

  @override
  Future<void> close() async {
    await _watch?.cancel();
    return super.close();
  }
}
